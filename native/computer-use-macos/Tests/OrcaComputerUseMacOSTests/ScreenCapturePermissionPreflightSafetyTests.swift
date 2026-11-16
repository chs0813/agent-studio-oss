import Foundation
import Testing

struct ScreenCapturePermissionPreflightSafetyTests {
    @Test
    func testPermissionPreflightCannotRequestOrCaptureTheScreen() throws {
        let source = try computerUseSource()
        let start = try #require(source.range(of: "private func screenCaptureTrusted()"))
        let end = try #require(
            source.range(of: "private func requestScreenCaptureAccess()", range: start.upperBound..<source.endIndex))
        let preflightSource = source[start.lowerBound..<end.lowerBound]

        #expect(preflightSource.contains("CGPreflightScreenCaptureAccess()"))
        #expect(preflightSource.contains("timeoutMs: 2_000"))
        #expect(!preflightSource.contains("CGRequestScreenCaptureAccess()"))
        #expect(!preflightSource.contains("CGWindowListCreateImage"))
        #expect(!preflightSource.contains("SCScreenshotManager"))
    }

    private func computerUseSource() throws -> String {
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
