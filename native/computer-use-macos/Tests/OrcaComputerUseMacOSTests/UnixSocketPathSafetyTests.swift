import Darwin
import Testing

@testable import OrcaComputerUseMacOSCore

struct UnixSocketPathSafetyTests {
    @Test
    func testOnlyUnixSocketModesAreAccepted() {
        #expect(UnixSocketPathSafety.isSocketMode(mode_t(S_IFSOCK | 0o600)))
        #expect(!UnixSocketPathSafety.isSocketMode(mode_t(S_IFREG | 0o600)))
        #expect(!UnixSocketPathSafety.isSocketMode(mode_t(S_IFDIR | 0o700)))
        #expect(!UnixSocketPathSafety.isSocketMode(mode_t(S_IFLNK | 0o777)))
    }

    @Test
    func testRejectsOnlyNonSocketPathsAfterAddressInUseBindFailure() {
        #expect(
            UnixSocketPathSafety.shouldRejectExistingPathAfterBindFailure(
                bindErrno: EADDRINUSE,
                existingMode: mode_t(S_IFREG | 0o600)
            ))
        #expect(
            !UnixSocketPathSafety.shouldRejectExistingPathAfterBindFailure(
                bindErrno: EADDRINUSE,
                existingMode: mode_t(S_IFSOCK | 0o600)
            ))
        #expect(
            !UnixSocketPathSafety.shouldRejectExistingPathAfterBindFailure(
                bindErrno: EACCES,
                existingMode: mode_t(S_IFREG | 0o600)
            ))
        #expect(
            !UnixSocketPathSafety.shouldRejectExistingPathAfterBindFailure(
                bindErrno: EADDRINUSE,
                existingMode: nil
            ))
    }
}
