import OrcaComputerUseMacOSCore
import Testing

struct AgentSessionOwnershipTests {
    @Test
    func testUnclaimedDisconnectDoesNotTerminateAgent() {
        var ownership = AgentSessionOwnership()

        #expect(ownership.disconnect(connection(12)) == false)
    }

    @Test
    func testUnauthenticatedConnectionCannotClaimOrRetainAgent() {
        var ownership = AgentSessionOwnership()

        #expect(ownership.registerConnection(connection(12), authenticated: false) == .rejected)
        #expect(ownership.disconnect(connection(12)) == false)
    }

    @Test
    func testLastAuthenticatedDisconnectTerminatesAgent() {
        var ownership = AgentSessionOwnership()

        #expect(ownership.registerConnection(connection(12), authenticated: true) == .claimed)
        #expect(ownership.disconnect(connection(12)) == true)
    }

    @Test
    func testAgentWaitsForEveryAuthenticatedConnectionToClose() {
        var ownership = AgentSessionOwnership()

        #expect(ownership.registerConnection(connection(12), authenticated: true) == .claimed)
        #expect(ownership.registerConnection(connection(13), authenticated: true) == .retained)
        #expect(ownership.disconnect(connection(12)) == false)
        #expect(ownership.disconnect(connection(13)) == true)
    }

    @Test
    func testDuplicateRegistrationDoesNotRetainAgent() {
        var ownership = AgentSessionOwnership()

        #expect(ownership.registerConnection(connection(12), authenticated: true) == .claimed)
        #expect(ownership.registerConnection(connection(12), authenticated: true) == .rejected)
        #expect(ownership.disconnect(connection(12)) == true)
    }

    @Test
    func testClosedSessionRejectsNewConnections() {
        var ownership = AgentSessionOwnership()

        #expect(ownership.registerConnection(connection(12), authenticated: true) == .claimed)
        #expect(ownership.disconnect(connection(12)) == true)
        #expect(ownership.registerConnection(connection(13), authenticated: true) == .rejected)
        #expect(ownership.disconnect(connection(13)) == false)
    }

    @Test
    func testStaleDisconnectCannotRemoveReusedFileDescriptorOwner() {
        var ownership = AgentSessionOwnership()
        let staleConnection = connection(12)
        let otherConnection = connection(13)
        let reusedDescriptorConnection = connection(14)

        #expect(ownership.registerConnection(staleConnection, authenticated: true) == .claimed)
        #expect(ownership.registerConnection(otherConnection, authenticated: true) == .retained)
        #expect(ownership.disconnect(staleConnection) == false)
        #expect(ownership.registerConnection(reusedDescriptorConnection, authenticated: true) == .retained)

        #expect(ownership.disconnect(staleConnection) == false)
        #expect(ownership.disconnect(otherConnection) == false)
        #expect(ownership.disconnect(reusedDescriptorConnection) == true)
    }

    @Test
    func testTokenlessSessionStillRequiresAuthorizedPeer() {
        #expect(
            !isAuthenticatedAgentSession(
                expectedToken: nil,
                requestToken: nil,
                authorizedPeer: false
            ))
        #expect(
            isAuthenticatedAgentSession(
                expectedToken: nil,
                requestToken: nil,
                authorizedPeer: true
            ))
    }

    @Test
    func testTokenSessionRequiresAuthorizedPeerAndMatchingToken() {
        #expect(
            !isAuthenticatedAgentSession(
                expectedToken: "expected",
                requestToken: "expected",
                authorizedPeer: false
            ))
        #expect(
            !isAuthenticatedAgentSession(
                expectedToken: "expected",
                requestToken: "wrong",
                authorizedPeer: true
            ))
        #expect(
            isAuthenticatedAgentSession(
                expectedToken: "expected",
                requestToken: "expected",
                authorizedPeer: true
            ))
    }
}

private func connection(_ rawValue: UInt64) -> AgentSessionConnectionID {
    AgentSessionConnectionID(rawValue: rawValue)
}
