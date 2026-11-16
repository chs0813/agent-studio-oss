import Foundation
import Testing

struct AgentEntrypointSourceSafetyTests {
    @Test
    func testAgentEntrypointDoesNotUnlinkCallerSuppliedPaths() throws {
        let testFile = URL(fileURLWithPath: #filePath)
        let packageRoot =
            testFile
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
        let mainPath =
            packageRoot
            .appendingPathComponent("Sources")
            .appendingPathComponent("OrcaComputerUseMacOS")
            .appendingPathComponent("main.swift")
        let source = try String(contentsOf: mainPath, encoding: .utf8)

        // Why: --agent accepts caller-supplied paths; deleting them in the
        // helper can remove user files if argument validation is bypassed.
        #expect(!source.contains("unlink(tokenPath)"))
        #expect(!source.contains("unlink(socketPath)"))
    }

    @Test
    func testSyntheticModifiersHaveGuaranteedReleaseAndModifiedClicksUseFlags() throws {
        let source = try agentEntrypointSource()

        #expect(source.contains("var pressedModifiers: [KeyModifier] = []"))
        #expect(
            source.contains(
                """
                defer {
                            for modifier in pressedModifiers.reversed() {
                                flags.remove(modifier.flag)
                                try? keyEvent(modifier.keyCode, down: false, flags: flags, pid: pid)
                """
            ))
        #expect(source.contains("event.flags = flags\n        event.postToPid(pid)"))
    }

    private func agentEntrypointSource() throws -> String {
        let testFile = URL(fileURLWithPath: #filePath)
        let packageRoot =
            testFile
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
        let mainPath =
            packageRoot
            .appendingPathComponent("Sources")
            .appendingPathComponent("OrcaComputerUseMacOS")
            .appendingPathComponent("main.swift")
        return try String(contentsOf: mainPath, encoding: .utf8)
    }
}
