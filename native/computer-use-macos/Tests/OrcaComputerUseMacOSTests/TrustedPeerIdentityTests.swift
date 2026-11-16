import Foundation
import Testing

struct TrustedPeerIdentityTests {
    @Test
    func testSidecarPeerTrustIncludesProductAppId() throws {
        let packageRoot = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
        let repoRoot = packageRoot.deletingLastPathComponent().deletingLastPathComponent()
        let identityData = try Data(contentsOf: repoRoot.appendingPathComponent("product-identity.json"))
        let identity = try JSONSerialization.jsonObject(with: identityData) as? [String: Any]
        let appId = try #require(identity?["appId"] as? String)
        let source = try String(
            contentsOf: packageRoot.appendingPathComponent("Sources/OrcaComputerUseMacOS/main.swift"),
            encoding: .utf8)

        // Why: the rebranded app's bundle id must be a trusted sidecar parent; when it was
        // missing, every computer-use call from the installed build was rejected as an
        // unauthorized peer.
        #expect(source.contains("bundleId == \"\(appId)\""))
        #expect(source.contains("bundleId.hasPrefix(\"\(appId).dev.\")"))
    }
}
