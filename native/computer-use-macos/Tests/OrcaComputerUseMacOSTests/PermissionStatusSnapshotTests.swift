import Dispatch
import Foundation
import Testing

@testable import OrcaComputerUseMacOSCore

struct PermissionStatusSnapshotTests {
    @Test
    func testCapturesBothPermissionResults() {
        let snapshot = PermissionStatusSnapshotProbe.capture(
            accessibilityProbe: { true },
            screenshotsProbe: { false }
        )

        #expect(snapshot == PermissionStatusSnapshot(accessibilityGranted: true, screenshotsGranted: false))
    }

    @Test
    func testRunsPermissionProbesConcurrently() {
        let accessibilityStarted = DispatchSemaphore(value: 0)
        let screenshotsStarted = DispatchSemaphore(value: 0)
        let releaseProbes = DispatchSemaphore(value: 0)
        let finished = DispatchSemaphore(value: 0)

        DispatchQueue.global().async {
            _ = PermissionStatusSnapshotProbe.capture(
                accessibilityProbe: {
                    accessibilityStarted.signal()
                    releaseProbes.wait()
                    return true
                },
                screenshotsProbe: {
                    screenshotsStarted.signal()
                    releaseProbes.wait()
                    return true
                }
            )
            finished.signal()
        }

        #expect(accessibilityStarted.wait(timeout: .now() + 1) == .success)
        #expect(screenshotsStarted.wait(timeout: .now() + 1) == .success)
        releaseProbes.signal()
        releaseProbes.signal()
        #expect(finished.wait(timeout: .now() + 1) == .success)
    }

    @Test
    func testCoalescesRefreshesWhileProbeIsRunning() {
        let callbackQueue = DispatchQueue(label: "permission-status-test-callback")
        let probeStarted = DispatchSemaphore(value: 0)
        let releaseProbe = DispatchSemaphore(value: 0)
        let handled = DispatchSemaphore(value: 0)
        let probeCount = LockedCounter()
        let coordinator = PermissionStatusRefreshCoordinator(
            callbackQueue: callbackQueue,
            probe: {
                probeCount.increment()
                probeStarted.signal()
                releaseProbe.wait()
                return PermissionStatusSnapshot(
                    accessibilityGranted: true,
                    screenshotsGranted: true
                )
            },
            handler: { _ in handled.signal() }
        )

        coordinator.refresh()
        #expect(probeStarted.wait(timeout: .now() + 1) == .success)
        coordinator.refresh()
        coordinator.refresh()
        releaseProbe.signal()

        #expect(handled.wait(timeout: .now() + 1) == .success)
        #expect(probeCount.value == 1)
    }

    @Test
    func testAllowsRefreshAfterPreviousSnapshotWasHandled() {
        let callbackQueue = DispatchQueue(label: "permission-status-test-callback")
        let firstHandled = DispatchSemaphore(value: 0)
        let secondHandled = DispatchSemaphore(value: 0)
        let probeCount = LockedCounter()
        let coordinator = PermissionStatusRefreshCoordinator(
            callbackQueue: callbackQueue,
            probe: {
                let count = probeCount.increment()
                return PermissionStatusSnapshot(
                    accessibilityGranted: count == 2,
                    screenshotsGranted: false
                )
            },
            handler: { snapshot in
                if snapshot.accessibilityGranted {
                    secondHandled.signal()
                } else {
                    firstHandled.signal()
                }
            }
        )

        coordinator.refresh()
        #expect(firstHandled.wait(timeout: .now() + 1) == .success)
        coordinator.refresh()

        #expect(secondHandled.wait(timeout: .now() + 1) == .success)
        #expect(probeCount.value == 2)
    }
}

private final class LockedCounter: @unchecked Sendable {
    private let lock = NSLock()
    private var count = 0

    var value: Int {
        lock.lock()
        defer { lock.unlock() }
        return count
    }

    @discardableResult
    func increment() -> Int {
        lock.lock()
        defer { lock.unlock() }
        count += 1
        return count
    }
}
