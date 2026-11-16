import Darwin
import Dispatch
import Foundation
import Testing

@testable import OrcaComputerUseMacOSCore

struct AuthenticatedConnectionHangupMonitorTests {
    @Test
    func testRejectsInvalidDescriptorDuringSetup() {
        #expect(throws: (any Error).self) {
            try AuthenticatedConnectionHangupMonitor(
                fileDescriptor: -1,
                onHangup: {}
            )
        }
    }

    @Test
    func testRegistrationFailureClosesEventQueueOnce() {
        let closes = DescriptorCloseRecorder()

        #expect(throws: (any Error).self) {
            try AuthenticatedConnectionHangupMonitor(
                fileDescriptor: 42,
                registerEvents: { _, _, _ in .EBADF },
                closeDescriptor: { descriptor in
                    closes.recordAndClose(descriptor)
                },
                onHangup: {}
            )
        }
        #expect(closes.count == 1)
    }

    @Test
    func testReportsPeerCloseWhileRequestHandlingIsBlocked() throws {
        let descriptors = try makeSocketPair()
        let hangup = DispatchSemaphore(value: 0)
        let processingStarted = DispatchSemaphore(value: 0)
        let releaseProcessing = DispatchSemaphore(value: 0)
        let processingFinished = DispatchSemaphore(value: 0)
        let monitor = try AuthenticatedConnectionHangupMonitor(
            fileDescriptor: descriptors.local,
            onHangup: {
                hangup.signal()
            }
        )
        monitor.start()

        DispatchQueue.global().async {
            processingStarted.signal()
            releaseProcessing.wait()
            processingFinished.signal()
        }
        #expect(processingStarted.wait(timeout: .now() + 1) == .success)
        close(descriptors.peer)

        #expect(hangup.wait(timeout: .now() + 1) == .success)
        #expect(processingFinished.wait(timeout: .now() + 0.05) == .timedOut)

        releaseProcessing.signal()
        #expect(processingFinished.wait(timeout: .now() + 1) == .success)
        monitor.cancel()
        close(descriptors.local)
    }

    @Test
    func testReadableDataDoesNotLookLikeHangup() throws {
        let descriptors = try makeSocketPair()
        let hangup = DispatchSemaphore(value: 0)
        let callbacks = CallbackRecorder()
        let events = CallbackRecorder()
        let monitor = try AuthenticatedConnectionHangupMonitor(
            fileDescriptor: descriptors.local,
            onEvent: {
                events.record()
            },
            onHangup: {
                callbacks.record()
                hangup.signal()
            }
        )
        monitor.start()
        var byte: UInt8 = 7

        #expect(write(descriptors.peer, &byte, 1) == 1)
        usleep(50_000)
        #expect(callbacks.count == 0)
        #expect(events.count == 0)
        close(descriptors.peer)
        #expect(hangup.wait(timeout: .now() + 1) == .success)
        #expect(events.count == 1)

        monitor.cancel()
        close(descriptors.local)
    }

    @Test
    func testCancelPreventsLaterHangupCallback() throws {
        let descriptors = try makeSocketPair()
        let hangup = DispatchSemaphore(value: 0)
        let monitor = try AuthenticatedConnectionHangupMonitor(
            fileDescriptor: descriptors.local,
            onHangup: {
                hangup.signal()
            }
        )
        monitor.start()

        monitor.cancel()
        close(descriptors.peer)

        #expect(hangup.wait(timeout: .now() + 0.1) == .timedOut)
        close(descriptors.local)
    }

    @Test
    func testCancelReleasesMonitorWhileSocketStaysOpen() throws {
        let descriptors = try makeSocketPair()
        var monitor: AuthenticatedConnectionHangupMonitor? = try AuthenticatedConnectionHangupMonitor(
            fileDescriptor: descriptors.local,
            onHangup: {}
        )
        weak var retainedMonitor = monitor

        monitor?.cancel()
        monitor = nil

        let deadline = Date().addingTimeInterval(1)
        while retainedMonitor != nil, Date() < deadline {
            usleep(10_000)
        }
        #expect(retainedMonitor == nil)
        close(descriptors.peer)
        close(descriptors.local)
    }

    @Test
    func testStartReportsHangupQueuedAfterSuccessfulSetup() throws {
        let descriptors = try makeSocketPair()
        let hangup = DispatchSemaphore(value: 0)
        let monitor = try AuthenticatedConnectionHangupMonitor(
            fileDescriptor: descriptors.local,
            onHangup: {
                hangup.signal()
            }
        )

        close(descriptors.peer)
        monitor.start()

        #expect(hangup.wait(timeout: .now() + 1) == .success)
        monitor.cancel()
        close(descriptors.local)
    }
}

private final class CallbackRecorder: @unchecked Sendable {
    private let lock = NSLock()
    private var recordedCount = 0

    var count: Int {
        lock.lock()
        defer { lock.unlock() }
        return recordedCount
    }

    func record() {
        lock.lock()
        recordedCount += 1
        lock.unlock()
    }
}

private final class DescriptorCloseRecorder: @unchecked Sendable {
    private let lock = NSLock()
    private var closeCount = 0

    var count: Int {
        lock.lock()
        defer { lock.unlock() }
        return closeCount
    }

    func recordAndClose(_ descriptor: Int32) {
        lock.lock()
        closeCount += 1
        let shouldClose = closeCount == 1
        lock.unlock()
        if shouldClose {
            close(descriptor)
        }
    }
}

private func makeSocketPair() throws -> (local: Int32, peer: Int32) {
    var descriptors: [Int32] = [0, 0]
    guard socketpair(AF_UNIX, SOCK_STREAM, 0, &descriptors) == 0 else {
        throw POSIXError(.EIO)
    }
    return (descriptors[0], descriptors[1])
}
