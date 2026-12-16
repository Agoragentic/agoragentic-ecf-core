using System.Text.Json;
using System.Text.RegularExpressions;
using Agoragentic.EcfCore.DotNet;
using Agoragentic.EcfCore.DotNet.Policy;
using Agoragentic.EcfCore.Validation;

Require(DotNetSafetyPolicy.ShouldBlock("bin/Debug/net8.0/app.dll"), "bin output must be blocked");
Require(DotNetSafetyPolicy.ShouldBlock("app.pfx"), "certificate files must be blocked");
Require(DotNetSafetyPolicy.RequiresReview("appsettings.Production.json"), "production appsettings must require review");
Require(DotNetSafetyPolicy.RedactSensitiveJson("""{"ApiKey":"secret"}""").Contains("[redacted]", StringComparison.Ordinal), "API keys must redact");

var fixture = Directory.CreateTempSubdirectory("ecf-compilation-");
var peerFixture = Directory.CreateTempSubdirectory("ecf-compilation-peer-");
var input = Path.Combine(fixture.FullName, "Fixture.cs");
var peerInput = Path.Combine(peerFixture.FullName, "Fixture.cs");
var second = Path.Combine(fixture.FullName, "Another.cs");
var peerSecond = Path.Combine(peerFixture.FullName, "Another.cs");
try
{
    var compiler = new DotNetContextCompiler();
    await File.WriteAllTextAsync(input, "public class Fixture {}");
    await File.WriteAllTextAsync(second, "public class Another {}");
    // Same relative content, opposite creation order in another directory.
    await File.WriteAllTextAsync(peerSecond, "public class Another {}");
    await File.WriteAllTextAsync(peerInput, "public class Fixture {}");
    var set = await compiler.CompileAsync(fixture.FullName, emitAgentOs: true);
    string Id(object? artifact) =>
        JsonSerializer.SerializeToElement(artifact).GetProperty("compilation_id").GetString() ?? "";
    var identity = Id(set.DeploymentPreview);
    Require(Regex.IsMatch(identity, "^cmp_[0-9a-f]{64}$"), "preview must expose a compilation ID");
    Require(Id(set.Manifest) == identity && Id(set.AgentOsHarness) == identity && Id(set.AgentOsImport) == identity,
        "manifest, preview, harness and import must refer to one compilation");
    Require(EcfArtifactValidator.Validate(set).Ok, "matching compilation IDs must validate");
    var repeated = await compiler.CompileAsync(fixture.FullName, emitAgentOs: true);
    Require(Id(repeated.DeploymentPreview) == identity, "the same inputs must produce the same compilation ID");
    var peer = await compiler.CompileAsync(peerFixture.FullName, emitAgentOs: true);
    Require(Id(peer.DeploymentPreview) == identity, "root-independent inputs must share the .NET compilation ID");
    var mismatched = set with { Manifest = set.Manifest! with { CompilationId = "cmp_" + new string('0', 64) } };
    Require(!EcfArtifactValidator.Validate(mismatched).Ok, "a mismatched manifest ID must be rejected");
    foreach (var badId in new[] { "", "cmp_bad", "cmp_" + new string('A', 64), identity + "\n", "xxx_" + identity[4..] })
    {
        var malformed = set with
        {
            Manifest = set.Manifest! with { CompilationId = badId },
            DeploymentPreview = set.DeploymentPreview! with { CompilationId = badId },
            AgentOsHarness = set.AgentOsHarness! with { CompilationId = badId },
            AgentOsImport = set.AgentOsImport! with { CompilationId = badId },
        };
        Require(!EcfArtifactValidator.Validate(malformed).Ok, "equal but invalid compilation IDs must be rejected");
        var previewOnly = malformed with { Manifest = null, AgentOsHarness = null, AgentOsImport = null };
        Require(!EcfArtifactValidator.Validate(previewOnly).Ok, "a single preview must have a valid compilation ID");
    }
}
finally
{
    File.Delete(input);
    File.Delete(peerInput);
    File.Delete(second);
    File.Delete(peerSecond);
    fixture.Delete();
    peerFixture.Delete();
}

Console.WriteLine("ECF Core .NET source checks passed.");

static void Require(bool condition, string message)
{
    if (!condition)
    {
        throw new InvalidOperationException(message);
    }
}

