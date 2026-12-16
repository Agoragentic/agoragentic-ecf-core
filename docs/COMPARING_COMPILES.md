# Comparing local compiles

ECF Core can show what changed between two local compiles without implying a
remote merge, deployment, or runtime activity. This example uses a disposable
synthetic project and does not read another repository.

## Synthetic example

Run these commands from a checkout with the `ecf-core` CLI available. Keep the
fixture outside the project being reviewed; the path below is only an example.

```powershell
$fixture = Join-Path $env:TEMP 'ecf-core-comparison-fixture'
Remove-Item -LiteralPath $fixture -Recurse -Force -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force -Path (Join-Path $fixture 'docs') | Out-Null
Set-Content -LiteralPath (Join-Path $fixture 'README.md') -Value 'first'
Set-Content -LiteralPath (Join-Path $fixture 'docs/move.md') -Value 'moving'
Set-Content -LiteralPath (Join-Path $fixture 'docs/remove.md') -Value 'obsolete'

ecf-core compile $fixture --agent-os
ecf-core compile $fixture --agent-os

Set-Content -LiteralPath (Join-Path $fixture 'README.md') -Value 'second'
Move-Item -LiteralPath (Join-Path $fixture 'docs/move.md') -Destination (Join-Path $fixture 'docs/moved.md')
Remove-Item -LiteralPath (Join-Path $fixture 'docs/remove.md')
Set-Content -LiteralPath (Join-Path $fixture 'docs/new.md') -Value 'new'

ecf-core compile $fixture --agent-os
ecf-core agent-os-preview (Join-Path $fixture '.ecf-core') --json
```

The first compile has no baseline, so its `source_changes.status` is
`unknown`. The unchanged second compile keeps the same `compilation_id` and
reports `unchanged`. The third compile receives a new `compilation_id` and
reports:

```json
{
  "added": ["docs/moved.md", "docs/new.md"],
  "removed": ["docs/move.md", "docs/remove.md"],
  "modified": ["README.md"]
}
```

The preview command reads the same comparison from the compiled artifacts. A
reviewer can also inspect the manifest directly:

```powershell
$manifest = Get-Content (Join-Path $fixture '.ecf-core/manifest.json') | ConvertFrom-Json
$manifest.compilation_id
$manifest.source_changes | ConvertTo-Json -Depth 5
```

## Citation and stale-artifact checks

For an Agent OS preview, every context-packet citation must resolve to the same
source path and hash in the source manifest and context packet. The local
preview validator checks those bindings and rejects mixed-generation artifacts.
Changing or removing an indexed source also makes a later preview stale until
the project is compiled again. These checks are local evidence only; they do
not authorize an agent launch, deployment, provider call, payment, or remote
merge.

Remove the disposable fixture after inspection:

```powershell
Remove-Item -LiteralPath $fixture -Recurse -Force
```
