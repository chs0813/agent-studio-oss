import Foundation
import OrcaComputerUseMacOSCore
import Testing

struct ComputerSnapshotCachePolicyTests {
    @Test
    func testDoesNotExpireFreshSnapshotsAtTheAgeBoundary() {
        let createdAt = Date(timeIntervalSince1970: 100)
        let now = createdAt.addingTimeInterval(ComputerSnapshotCachePolicy.maxAge)

        #expect(!ComputerSnapshotCachePolicy.isExpired(createdAt: createdAt, now: now))
    }

    @Test
    func testExpiresSnapshotsOlderThanTheAgeLimit() {
        let createdAt = Date(timeIntervalSince1970: 100)
        let now = createdAt.addingTimeInterval(ComputerSnapshotCachePolicy.maxAge + 0.001)

        #expect(ComputerSnapshotCachePolicy.isExpired(createdAt: createdAt, now: now))
    }

    @Test
    func testPrunesWhenCacheExceedsEntryLimit() {
        #expect(
            ComputerSnapshotCachePolicy.shouldPrune(
                entryCount: ComputerSnapshotCachePolicy.maxEntries + 1,
                createdAt: Date(),
                now: Date()
            ))
    }
}
