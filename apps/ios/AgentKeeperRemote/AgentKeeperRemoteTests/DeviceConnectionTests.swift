import XCTest
@testable import AgentKeeperRemote

final class DeviceConnectionTests: XCTestCase {
    private final class Problems: @unchecked Sendable {
        private let lock = NSLock()
        private var list: [APIError?] = []
        func add(_ problem: APIError?) { lock.withLock { list.append(problem) } }
        var last: APIError? { lock.withLock { list.last ?? nil } }
    }

    private var fake: FakeRuntime!
    private var key: DeviceKey!
    private let problems = Problems()

    override func setUp() async throws {
        fake = try await FakeRuntime()
        key = try DeviceKey.create()
    }

    override func tearDown() async throws { DeviceKey.delete(tag: key.tag) }

    private func client(fingerprint: String? = nil, urls: [String]? = nil, keyTag: String? = nil) -> APIClient {
        let access = DeviceAccess(scopes: [.read, .control], maximum: .ask)
        return APIClient(runtime: SavedRuntime(
            id: "one", name: "one", identity: FakeRuntime.identity, urls: urls ?? [fake.url], fingerprint: fingerprint ?? fake.fingerprint,
            credential: .device(.init(id: "device-1", keyTag: keyTag ?? key.tag, systemTrust: false, access: access))
        )) { [problems] in problems.add($0) }
    }

    private func failure(_ work: () async throws -> Void) async -> APIError? {
        do { try await work(); return nil } catch { return error as? APIError }
    }

    func testSignsTheCertificateItWasServed() async throws {
        fake.answer("queue.list") { _ in [Any]() }
        let queued = try await client().listQueued(sessionId: "s")
        XCTAssertTrue(queued.isEmpty)
        let nonce = try XCTUnwrap(fake.params("device.hello")?["nonce"] as? String)
        let binding = DeviceProtocol.Binding(fingerprint: fake.fingerprint, serverNonce: DeviceProtocol.base64URL(Data(repeating: 7, count: 32)), clientNonce: nonce)
        let signature = try XCTUnwrap(fake.params("device.authenticate")?["signature"] as? String)
        XCTAssertTrue(try SignatureCheck.verify(signature, DeviceProtocol.authText(binding, deviceID: "device-1"), try key.publicKey()))
        XCTAssertEqual(fake.params("queue.list")?["sessionId"] as? String, "s")
    }

    func testAnotherCertificateIsToldNothing() async throws {
        let client = client(fingerprint: String(repeating: "00", count: 32))
        guard case .certificateMismatch = await failure({ _ = try await client.listSessions() }) else { return XCTFail() }
        XCTAssertEqual(fake.received, [])
        guard case .certificateMismatch = problems.last else { return XCTFail() }
        // It stays blocked until the user asks again.
        guard case .certificateMismatch = await failure({ _ = try await client.listSessions() }) else { return XCTFail() }
    }

    func testAnAddressThatDoesNotAnswerIsSkipped() async throws {
        fake.answer("queue.list") { _ in [Any]() }
        _ = try await client(urls: ["https://127.0.0.1:1", fake.url]).listQueued(sessionId: "s")
        XCTAssertTrue(fake.received.contains("queue.list"))
    }

    func testRefusedKeyMeansRevoked() async throws {
        fake.answer("device.authenticate") { _ in throw FakeRuntime.Refusal(code: -32001) }
        let client = client()
        guard case .deviceRevoked = await failure({ _ = try await client.listSessions() }) else { return XCTFail() }
        guard case .deviceRevoked = problems.last else { return XCTFail() }
    }

    func testRevokedWhileConnected() async throws {
        let client = client()
        let stream = try await client.sessionStream(id: "s")
        fake.close(code: 4403)
        for await _ in stream {}
        for _ in 0..<50 where problems.last == nil { try await Task.sleep(nanoseconds: 50_000_000) }
        guard case .deviceRevoked = problems.last else { return XCTFail() }
        guard case .deviceRevoked = await failure({ _ = try await client.listSessions() }) else { return XCTFail() }
    }

    func testOtherProtocolVersion() async throws {
        fake.answer("device.hello") { _ in throw FakeRuntime.Refusal(code: -32004) }
        let client = client()
        guard case .incompatibleProtocol = await failure({ _ = try await client.listSessions() }) else { return XCTFail() }
        XCTAssertFalse(fake.received.contains("device.authenticate"))
        guard case .incompatibleProtocol = problems.last else { return XCTFail() }
    }

    func testMissingKey() async throws {
        let client = client(keyTag: "never-created")
        guard case .deviceKeyMissing = await failure({ _ = try await client.listSessions() }) else { return XCTFail() }
        XCTAssertEqual(fake.received, [])
    }

    func testReconnectsWithAFreshSubscription() async throws {
        let client = client()
        let first = try await client.sessionStream(id: "s")
        var items = first.makeAsyncIterator()
        guard case .connected = await items.next() else { return XCTFail() }
        fake.send("session.event", ["sessionId": "s", "message": ["type": "assistant", "message": ["content": "hi"]], "activityLabel": "Thinking"])
        guard case .event = await items.next() else { return XCTFail() }
        fake.close(code: 1001)
        while await items.next() != nil {}
        let second = try await client.sessionStream(id: "s")
        guard case .connected = await second.first(where: { _ in true }) else { return XCTFail() }
        XCTAssertEqual(fake.received.filter { $0 == "device.authenticate" }.count, 2)
        XCTAssertEqual(fake.params("events.subscribe")?["sessions"] as? [String], ["s"])
        XCTAssertNil(problems.last)
    }

    func testOneConnectionForEveryone() async throws {
        fake.answer("queue.list") { _ in [Any]() }
        let client = client()
        try await withThrowingTaskGroup(of: Void.self) { group in
            for _ in 0..<5 { group.addTask { _ = try await client.listQueued(sessionId: "s") } }
            try await group.waitForAll()
        }
        XCTAssertEqual(fake.received.filter { $0 == "device.hello" }.count, 1)
        XCTAssertEqual(fake.received.filter { $0 == "queue.list" }.count, 5)
    }

    func testALostChangeIsNeverSentAgain() async throws {
        struct Silent: Error {}
        fake.answer("sessions.input") { _ in throw Silent() }
        let client = client()
        async let outcome = failure { try await client.sendInput(sessionId: "s", text: "hi") }
        for _ in 0..<100 where !fake.received.contains("sessions.input") { try await Task.sleep(nanoseconds: 50_000_000) }
        fake.close(code: 1001)
        guard case .unknownOutcome = await outcome else { return XCTFail() }
        XCTAssertEqual(fake.received.filter { $0 == "sessions.input" }.count, 1)
    }

    func testRefusalsKeepTheirReason() async throws {
        fake.answer("sessions.input") { _ in throw FakeRuntime.Refusal(code: -32000, status: 403, message: "Not allowed") }
        fake.answer("queue.update") { _ in throw FakeRuntime.Refusal(code: -32000, status: 409, message: "Already sent") }
        let client = client()
        guard case .rejected("Not allowed") = await failure({ try await client.sendInput(sessionId: "s", text: "hi") }) else { return XCTFail() }
        guard case .conflict("Already sent") = await failure({ try await client.updateQueued(id: "q", text: "x") }) else { return XCTFail() }
        XCTAssertNil(problems.last)
    }
}
