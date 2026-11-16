import Testing

@testable import OrcaComputerUseMacOSCore

struct SyntheticMouseClickDeliveryTests {
    @Test
    func testSingleClickPlanPairsDownAndUpAfterMove() {
        #expect(
            SyntheticMouseClickDelivery.steps(clickCount: 1) == [
                .move, .buttonDown(pressIndex: 1), .buttonUp(pressIndex: 1),
            ])
    }

    @Test
    func testMultiClickPlanNumbersEachPressForClickState() {
        #expect(
            SyntheticMouseClickDelivery.steps(clickCount: 2) == [
                .move,
                .buttonDown(pressIndex: 1), .buttonUp(pressIndex: 1),
                .buttonDown(pressIndex: 2), .buttonUp(pressIndex: 2),
            ])
    }

    @Test
    func testNonPositiveClickCountStillDeliversOnePress() {
        for count in [0, -3] {
            #expect(
                SyntheticMouseClickDelivery.steps(clickCount: count) == [
                    .move, .buttonDown(pressIndex: 1), .buttonUp(pressIndex: 1),
                ])
        }
    }

    @Test
    func testExcessiveClickCountIsCappedAtTripleClick() {
        #expect(
            SyntheticMouseClickDelivery.steps(clickCount: Int.max) == [
                .move,
                .buttonDown(pressIndex: 1), .buttonUp(pressIndex: 1),
                .buttonDown(pressIndex: 2), .buttonUp(pressIndex: 2),
                .buttonDown(pressIndex: 3), .buttonUp(pressIndex: 3),
            ])
    }

    @Test
    func testClickStateMatchesPressIndexAndSkipsMove() {
        #expect(SyntheticMouseClickDelivery.clickState(for: .move) == 0)
        #expect(SyntheticMouseClickDelivery.clickState(for: .buttonDown(pressIndex: 1)) == 1)
        #expect(SyntheticMouseClickDelivery.clickState(for: .buttonUp(pressIndex: 2)) == 2)
    }

    @Test
    func testInterEventPauseIsNonZero() {
        // Unpaced posts race the window server and the mouseUp is dropped,
        // turning the click into a hover-only no-op (STA-3433).
        #expect(SyntheticMouseClickDelivery.interEventPauseMicroseconds > 0)
    }

    @Test
    func testAmbiguousWindowFrameFallbackDoesNotSelectRecipient() {
        let candidates = [(windowID: 101, frame: 7), (windowID: 202, frame: 7)]

        #expect(
            SyntheticMouseClickDelivery.uniqueWindowCandidate(
                from: candidates,
                matching: { $0.frame == 7 }
            ) == nil)
        #expect(
            SyntheticMouseClickDelivery.uniqueWindowCandidate(
                from: candidates,
                matching: { $0.frame == 8 }
            ) == nil)
        #expect(
            SyntheticMouseClickDelivery.uniqueWindowCandidate(
                from: candidates,
                matching: { $0.windowID == 101 }
            )?.windowID == 101)
    }

    @Test
    func testRecipientChangeBeforeMouseDownPostsNoClickAndReportsBothWindows() {
        let target = SyntheticMouseClickDelivery.Recipient(ownerPID: 41, windowID: 101)
        let intruder = SyntheticMouseClickDelivery.Recipient(ownerPID: 52, windowID: 202)
        var posted: [SyntheticMouseClickDelivery.Step] = []

        let error = #expect(throws: SyntheticMouseClickDelivery.FenceFailure.self) {
            try SyntheticMouseClickDelivery.deliver(
                clickCount: 1,
                target: target,
                currentObservation: { .focused(intruder) },
                makeEvent: { $0 },
                post: { posted.append($0) },
                pause: { _ in }
            )
        }
        #expect(error == .recipientChanged(expected: target, actual: intruder, deliveredPresses: 0))
        #expect(posted == [.move])
    }

    @Test
    func testFinalMouseUpMayDismissTheTargetWithoutFailingTheClick() throws {
        let target = SyntheticMouseClickDelivery.Recipient(ownerPID: 41, windowID: 101)
        var observations: [SyntheticMouseClickDelivery.RecipientObservation] = [.focused(target), .dismissed]
        var posted: [SyntheticMouseClickDelivery.Step] = []

        try SyntheticMouseClickDelivery.deliver(
            clickCount: 1,
            target: target,
            currentObservation: { observations.removeFirst() },
            makeEvent: { $0 },
            post: { posted.append($0) },
            pause: { _ in }
        )

        #expect(posted == [.move, .buttonDown(pressIndex: 1), .buttonUp(pressIndex: 1)])
    }

    @Test
    func testFinalUnavailableObservationRemainsFailClosed() {
        let target = SyntheticMouseClickDelivery.Recipient(ownerPID: 41, windowID: 101)
        var observations: [SyntheticMouseClickDelivery.RecipientObservation] = [.focused(target), .unavailable]
        var posted: [SyntheticMouseClickDelivery.Step] = []

        let error = #expect(throws: SyntheticMouseClickDelivery.FenceFailure.self) {
            try SyntheticMouseClickDelivery.deliver(
                clickCount: 1,
                target: target,
                currentObservation: { observations.removeFirst() },
                makeEvent: { $0 },
                post: { posted.append($0) },
                pause: { _ in }
            )
        }
        #expect(error == .recipientChanged(expected: target, actual: nil, deliveredPresses: 1))
        #expect(posted == [.move, .buttonDown(pressIndex: 1), .buttonUp(pressIndex: 1)])
    }

    @Test
    func testFinalMouseUpRejectsADifferentFocusedRecipient() {
        let target = SyntheticMouseClickDelivery.Recipient(ownerPID: 41, windowID: 101)
        let intruder = SyntheticMouseClickDelivery.Recipient(ownerPID: 52, windowID: 202)
        var recipients: [SyntheticMouseClickDelivery.Recipient?] = [target, intruder]
        var posted: [SyntheticMouseClickDelivery.Step] = []

        let error = #expect(throws: SyntheticMouseClickDelivery.FenceFailure.self) {
            try SyntheticMouseClickDelivery.deliver(
                clickCount: 1,
                target: target,
                currentObservation: {
                    recipients.removeFirst().map(SyntheticMouseClickDelivery.RecipientObservation.focused) ?? .dismissed
                },
                makeEvent: { $0 },
                post: { posted.append($0) },
                pause: { _ in }
            )
        }
        #expect(error == .recipientChanged(expected: target, actual: intruder, deliveredPresses: 1))
        #expect(posted == [.move, .buttonDown(pressIndex: 1), .buttonUp(pressIndex: 1)])
    }

    @Test
    func testMouseUpPostsBeforeRecipientCheckForTheNextPress() throws {
        let target = SyntheticMouseClickDelivery.Recipient(ownerPID: 41, windowID: 101)
        var trace: [String] = []

        try SyntheticMouseClickDelivery.deliver(
            clickCount: 2,
            target: target,
            currentObservation: {
                trace.append("recipient")
                return .focused(target)
            },
            makeEvent: { $0 },
            post: {
                switch $0 {
                case .move:
                    trace.append("move")
                case .buttonDown:
                    trace.append("down")
                case .buttonUp:
                    trace.append("up")
                }
            },
            pause: { _ in }
        )

        #expect(
            trace == [
                "move", "recipient", "down", "up", "recipient", "recipient", "down", "up", "recipient",
            ])
    }

    @Test
    func testRecipientChangeBeforeLaterPressReportsCompletedPresses() {
        let target = SyntheticMouseClickDelivery.Recipient(ownerPID: 41, windowID: 101)
        let intruder = SyntheticMouseClickDelivery.Recipient(ownerPID: 52, windowID: 202)
        var recipients = [target, target, intruder]
        var posted: [SyntheticMouseClickDelivery.Step] = []

        let error = #expect(throws: SyntheticMouseClickDelivery.FenceFailure.self) {
            try SyntheticMouseClickDelivery.deliver(
                clickCount: 2,
                target: target,
                currentObservation: {
                    .focused(recipients.removeFirst())
                },
                makeEvent: { $0 },
                post: { posted.append($0) },
                pause: { _ in }
            )
        }
        #expect(error == .recipientChanged(expected: target, actual: intruder, deliveredPresses: 1))
        #expect(
            posted == [
                .move,
                .buttonDown(pressIndex: 1),
                .buttonUp(pressIndex: 1),
            ])
    }

    @Test
    func testRecipientChangeAfterIntermediateMouseUpStopsBeforeNextPress() {
        let target = SyntheticMouseClickDelivery.Recipient(ownerPID: 41, windowID: 101)
        let intruder = SyntheticMouseClickDelivery.Recipient(ownerPID: 52, windowID: 202)
        var recipients: [SyntheticMouseClickDelivery.Recipient?] = [target, intruder]
        var posted: [SyntheticMouseClickDelivery.Step] = []

        let error = #expect(throws: SyntheticMouseClickDelivery.FenceFailure.self) {
            try SyntheticMouseClickDelivery.deliver(
                clickCount: 2,
                target: target,
                currentObservation: {
                    recipients.removeFirst().map(SyntheticMouseClickDelivery.RecipientObservation.focused) ?? .dismissed
                },
                makeEvent: { $0 },
                post: { posted.append($0) },
                pause: { _ in }
            )
        }
        #expect(error == .recipientChanged(expected: target, actual: intruder, deliveredPresses: 1))
        #expect(
            posted == [
                .move,
                .buttonDown(pressIndex: 1),
                .buttonUp(pressIndex: 1),
            ])
    }

    @Test
    func testIntermediateMouseUpDismissalStopsBeforeNextPress() {
        let target = SyntheticMouseClickDelivery.Recipient(ownerPID: 41, windowID: 101)
        var recipients: [SyntheticMouseClickDelivery.Recipient?] = [target, nil]
        var posted: [SyntheticMouseClickDelivery.Step] = []

        let error = #expect(throws: SyntheticMouseClickDelivery.FenceFailure.self) {
            try SyntheticMouseClickDelivery.deliver(
                clickCount: 2,
                target: target,
                currentObservation: {
                    recipients.removeFirst().map(SyntheticMouseClickDelivery.RecipientObservation.focused) ?? .dismissed
                },
                makeEvent: { $0 },
                post: { posted.append($0) },
                pause: { _ in }
            )
        }
        #expect(error == .recipientChanged(expected: target, actual: nil, deliveredPresses: 1))
        #expect(
            posted == [
                .move,
                .buttonDown(pressIndex: 1),
                .buttonUp(pressIndex: 1),
            ])
    }

    @Test
    func testMultiClickRevalidatesBeforeEveryPressAndBetweenReleases() throws {
        let target = SyntheticMouseClickDelivery.Recipient(ownerPID: 41, windowID: 101)
        var validationCount = 0
        var posted: [SyntheticMouseClickDelivery.Step] = []

        try SyntheticMouseClickDelivery.deliver(
            clickCount: 2,
            target: target,
            currentObservation: {
                validationCount += 1
                return .focused(target)
            },
            makeEvent: { $0 },
            post: { posted.append($0) },
            pause: { _ in }
        )

        #expect(validationCount == 4)
        #expect(posted == SyntheticMouseClickDelivery.steps(clickCount: 2))
    }

    @Test
    func testButtonPairIsPreparedBeforeMouseDownPosts() {
        enum PreparationFailure: Error { case mouseUp }
        let target = SyntheticMouseClickDelivery.Recipient(ownerPID: 41, windowID: 101)
        var posted: [SyntheticMouseClickDelivery.Step] = []

        #expect(throws: (any Error).self) {
            try SyntheticMouseClickDelivery.deliver(
                clickCount: 1,
                target: target,
                currentObservation: { .focused(target) },
                makeEvent: { step in
                    if case .buttonUp = step { throw PreparationFailure.mouseUp }
                    return step
                },
                post: { posted.append($0) },
                pause: { _ in }
            )
        }
        #expect(posted == [.move])
    }
}
