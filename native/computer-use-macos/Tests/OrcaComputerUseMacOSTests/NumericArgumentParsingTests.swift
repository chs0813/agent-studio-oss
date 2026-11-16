import Testing

@testable import OrcaComputerUseMacOSCore

struct NumericArgumentParsingTests {
    @Test
    func testConvertsIntegralValues() {
        #expect(boundedInteger(5.0, as: Int.self) == 5)
        #expect(boundedInteger(0.0, as: Int.self) == 0)
        #expect(boundedInteger(-3.0, as: Int.self) == -3)
    }

    @Test
    func testTruncatesTowardZeroLikeIntInit() {
        #expect(boundedInteger(5.9, as: Int.self) == 5)
        #expect(boundedInteger(-5.9, as: Int.self) == -5)
    }

    // The crash this guards against: Int(1e300) traps because the value is
    // finite but outside Int's range. A malformed request must not take the
    // agent down.
    @Test
    func testReturnsNilForOutOfRangeValues() {
        #expect(boundedInteger(1e300, as: Int.self) == nil)
        #expect(boundedInteger(-1e300, as: Int.self) == nil)
    }

    @Test
    func testReturnsNilForNonFiniteValues() {
        #expect(boundedInteger(.nan, as: Int.self) == nil)
        #expect(boundedInteger(.infinity, as: Int.self) == nil)
        #expect(boundedInteger(-.infinity, as: Int.self) == nil)
    }

    @Test
    func testHonorsUnsignedDestinationBounds() {
        #expect(boundedInteger(4.0, as: UInt32.self) == 4)
        #expect(boundedInteger(-1.0, as: UInt32.self) == nil)
        #expect(boundedInteger(1e300, as: UInt32.self) == nil)
    }

    @Test
    func testHonorsSignedFixedWidthDestinationBounds() {
        #expect(boundedInteger(Double(Int32.max), as: Int32.self) == Int32.max)
        #expect(boundedInteger(Double(Int32.max) + 1, as: Int32.self) == nil)
        #expect(boundedInteger(Double(Int32.min) - 1, as: Int32.self) == nil)
    }
}
