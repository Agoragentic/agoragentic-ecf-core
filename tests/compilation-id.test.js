'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { buildDeploymentPreview, buildAgentOsHarness, buildAgentOsImport, compileProject, validateCompiledArtifacts, inspectAgentOsPreview } = require('../src');
const { CustomKeywordAdapter } = require('../examples/custom-adapter/custom-keyword-adapter');

test('compiled preview tracks source changes, stable rebuilds and mixed generations', async t => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'compile-evidence-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const outDir = path.join(root, '.ecf-core');
    const compile = () => compileProject({ projectRoot: root, outDir, emitAgentOs: true });
    const file = name => path.join(root, name);
    fs.mkdirSync(file('docs'));
    fs.writeFileSync(file('README.md'), 'first');
    fs.writeFileSync(file('docs/move.md'), 'moving');
    fs.writeFileSync(file('docs/remove.md'), 'obsolete');
    const original = await compile();
    assert.match(original.manifest.compilation_id, /^cmp_[0-9a-f]{64}$/);
    assert.equal(original.deploymentPreview.compilation_id, original.manifest.compilation_id);
    assert.equal(original.agentOsHarness.compilation_id, original.manifest.compilation_id);
    assert.equal(original.agentOsImport.compilation_id, original.manifest.compilation_id);
    const manifestlessPreview = buildDeploymentPreview({
        contextPacket: original.contextPacket,
        sourceMap: original.sourceMap,
        config: original.config,
    });
    assert.equal(manifestlessPreview.compilation_id, original.manifest.compilation_id);
    assert.match(manifestlessPreview.compilation_id, /^cmp_[0-9a-f]{64}$/);
    assert.equal(buildAgentOsHarness({ deploymentPreview: manifestlessPreview }).compilation_id, manifestlessPreview.compilation_id);
    assert.equal(buildAgentOsImport({ deploymentPreview: manifestlessPreview }).compilation_id, manifestlessPreview.compilation_id);
    assert.throws(() => buildDeploymentPreview({
        contextPacket: original.contextPacket,
        sourceMap: original.sourceMap,
        config: original.config,
        compilation_id: 'cmp_' + '0'.repeat(64),
    }), /does not match the derived source evidence/);
    for (const artifact of [manifestlessPreview, buildAgentOsHarness({ deploymentPreview: manifestlessPreview }), buildAgentOsImport({ deploymentPreview: manifestlessPreview })]) {
        assert.match(JSON.parse(JSON.stringify(artifact)).compilation_id, /^cmp_[0-9a-f]{64}$/);
    }
    assert.equal(original.manifest.source_changes.status, 'unknown');
    const same = await compile();
    assert.equal(same.manifest.compilation_id, original.manifest.compilation_id);
    assert.equal(same.manifest.source_changes.status, 'unchanged');
    fs.writeFileSync(file('README.md'), 'second');
    fs.renameSync(file('docs/move.md'), file('docs/moved.md'));
    fs.unlinkSync(file('docs/remove.md'));
    fs.writeFileSync(file('docs/new.md'), 'new');
    const changed = await compile();
    const preview = inspectAgentOsPreview(outDir);
    assert.equal(preview.ok, true, JSON.stringify(preview.errors));
    assert.equal(preview.compilation_id, changed.manifest.compilation_id);
    assert.notEqual(preview.compilation_id, original.manifest.compilation_id);
    assert.deepEqual(preview.source_changes.added, ['docs/moved.md', 'docs/new.md']);
    assert.deepEqual(preview.source_changes.removed, ['docs/move.md', 'docs/remove.md']);
    assert.deepEqual(preview.source_changes.modified, ['README.md']);
    for (const item of changed.contextPacket.citations) {
        const entry = changed.sourceManifest.entries.find(v => v.id === item.source_id);
        assert.equal(entry.path, item.path);
        assert.equal(entry.hash, changed.contextPacket.sources.find(v => v.id === item.source_id).hash);
    }
    const item = path.join(outDir, 'agent-os-import.json');
    fs.writeFileSync(item, JSON.stringify(original.agentOsImport));
    assert.equal(validateCompiledArtifacts(outDir).ok, false);
    assert.equal(inspectAgentOsPreview(outDir).ok, false);
    fs.unlinkSync(item);
    assert.equal(validateCompiledArtifacts(outDir).ok, false);
    fs.writeFileSync(item, JSON.stringify(changed.agentOsImport));
    fs.unlinkSync(path.join(outDir, 'manifest.json'));
    assert.equal(inspectAgentOsPreview(outDir).ok, false);
});

test('preview rejects duplicate source ids and unbound project roots', async t => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'compile-binding-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const outDir = path.join(root, '.ecf-core');
    fs.writeFileSync(path.join(root, 'README.md'), 'binding');
    await compileProject({ projectRoot: root, outDir, emitAgentOs: true });
    const manifestPath = path.join(outDir, 'source-manifest.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    const entry = manifest.entries.find(item => item.included_in_context_packet);
    manifest.entries.push({ ...entry, id: entry.id });
    fs.writeFileSync(manifestPath, JSON.stringify(manifest));
    assert.equal(validateCompiledArtifacts(outDir).ok, false);
    const clean = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    clean.entries.pop();
    fs.writeFileSync(manifestPath, JSON.stringify(clean));
    const compilationPath = path.join(outDir, 'manifest.json');
    const compilation = JSON.parse(fs.readFileSync(compilationPath, 'utf8'));
    compilation.project_root = path.dirname(root);
    fs.writeFileSync(compilationPath, JSON.stringify(compilation));
    assert.equal(validateCompiledArtifacts(outDir).ok, false);
});

test('repeated Markdown headings receive stable distinct section IDs', async t => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'compile-repeated-headings-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    fs.writeFileSync(path.join(root, 'README.md'), '## Examples\nfirst\n\n## Examples\nsecond\n');
    const result = await compileProject({ projectRoot: root, emitAgentOs: true });
    const paths = result.sourceManifest.entries.filter(entry => entry.type === 'markdown_section').map(entry => entry.path);
    assert.deepEqual(paths, ['README.md#examples', 'README.md#examples-1']);
    assert.equal(validateCompiledArtifacts(path.join(root, '.ecf-core')).ok, true);
});

test('heading suffixes remain unique when a literal suffixed heading is interleaved', async t => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'compile-heading-permutations-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    for (const [index, headings] of [
        ['## Examples', '## Examples', '## Examples-1'],
        ['## Examples', '## Examples-1', '## Examples'],
    ].entries()) {
        const project = path.join(root, `case-${index}`);
        fs.mkdirSync(project);
        fs.writeFileSync(path.join(project, 'README.md'), headings.map((heading, n) => `${heading}\nentry ${n}`).join('\n\n'));
        const result = await compileProject({ projectRoot: project, emitAgentOs: true });
        const paths = result.sourceManifest.entries.filter(entry => entry.type === 'markdown_section').map(entry => entry.path);
        assert.equal(new Set(paths).size, paths.length);
        assert.equal(paths.filter(pathname => pathname === 'README.md#examples-1').length, 1);
        assert.equal(validateCompiledArtifacts(path.join(project, '.ecf-core')).ok, true);
    }
});

test('virtual custom-adapter records validate without filesystem lookup', async t => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'compile-virtual-adapter-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    fs.writeFileSync(path.join(root, 'README.md'), 'adapter fixture');
    const result = await compileProject({
        projectRoot: root,
        emitAgentOs: true,
        adapters: [new CustomKeywordAdapter(['virtual context'])],
    });
    assert.equal(result.sourceManifest.entries.find(entry => entry.type === 'custom_keyword').provenance.virtual, true);
    assert.equal(validateCompiledArtifacts(path.join(root, '.ecf-core')).ok, true);
});

test('freshness hashes the same UTF-8 text representation as compilation', async t => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'compile-invalid-utf8-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    fs.writeFileSync(path.join(root, 'README.md'), Buffer.from([0x23, 0x20, 0x65, 0x2d, 0x80, 0x0a]));
    await compileProject({ projectRoot: root, emitAgentOs: true });
    const validation = validateCompiledArtifacts(path.join(root, '.ecf-core'));
    assert.equal(validation.ok, true, JSON.stringify(validation.errors));
});

test('external compilation output remains bound and validates', async t => {
    const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'compile-external-output-'));
    const root = path.join(parent, 'project'), outDir = path.join(parent, 'artifacts');
    fs.mkdirSync(root); t.after(() => fs.rmSync(parent, { recursive: true, force: true }));
    fs.writeFileSync(path.join(root, 'README.md'), 'external output');
    await compileProject({ projectRoot: root, outDir, emitAgentOs: true });
    const validation = validateCompiledArtifacts(outDir);
    assert.equal(validation.ok, true, JSON.stringify(validation.errors));
});

test('compile excludes generated Harness context imports but keeps other .agoragentic files', async t => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'compile-harness-import-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const outDir = path.join(root, '.ecf-core');
    fs.mkdirSync(path.join(root, '.agoragentic', 'context-imports'), { recursive: true });
    fs.writeFileSync(path.join(root, 'README.md'), 'source');
    fs.writeFileSync(path.join(root, '.agoragentic', 'notes.md'), 'keep this local input');
    fs.writeFileSync(path.join(root, '.agoragentic', 'context-imports', 'ecf-core.json'), '{"generated":true}');

    const result = await compileProject({ projectRoot: root, outDir, emitAgentOs: true });
    const paths = result.sourceManifest.entries.map(entry => entry.path);
    assert.ok(paths.includes('.agoragentic/notes.md'));
    assert.ok(!paths.some(entry => entry.startsWith('.agoragentic/context-imports/')));
    assert.ok(result.sourceManifest.generated_artifacts_excluded.some(
        entry => entry.path === '.agoragentic/context-imports',
    ));
});
