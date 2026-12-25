import XCTest
@testable import AgentKeeperRemote

@MainActor
final class RuntimeStoreTests: XCTestCase {
    private final class MemoryStore: SecretStore {
        var items: [String: Data] = [:]
        var isFull = false
        func read(_ name: String) -> Data? { items[name] }
        func write(_ value: Data?, _ name: String) -> Bool {
            if isFull, value != nil { return false }
            items[name] = value
            return true
        }
    }

    private let secrets = MemoryStore()
    private let suite = "RuntimeStoreTests"
    private var defaults: UserDefaults!
    private var fake: FakeRuntime!

    override func setUp() async throws {
        defaults = UserDefaults(suiteName: suite)
        defaults.removePersistentDomain(forName: suite)
        fake = try await FakeRuntime()
    }

    override func tearDown() async throws { defaults.removePersistentDomain(forName: suite) }

    private func makeStore() -> RuntimeStore { RuntimeStore(secrets: secrets, defaults: defaults) }

    private func saveOldPairing(_ url: String = "https://10.0.0.2:8765") {
        defaults.set(url, forKey: "baseURL")
        secrets.items["secretKey"] = Data("ak_old".utf8)
        secrets.items["certificateFingerprint"] = Data("pin".utf8)
    }

    private func failure(_ work: () async throws -> Void) async -> APIError? {
        do { try await work(); return nil } catch { return error as? APIError }
    }

    func testAnExistingTokenPhoneKeepsItsConnection() {
        saveOldPairing()
        let runtime = makeStore().current
        XCTAssertEqual(runtime?.id, RuntimeStore.originalID)
        XCTAssertEqual(runtime?.credential, .token("ak_old"))
        XCTAssertEqual(runtime?.urls, ["https://10.0.0.2:8765"])
        XCTAssertEqual(runtime?.fingerprint, "pin")
        XCTAssertEqual(runtime?.access, .token)
        XCTAssertNil(secrets.items["secretKey"])
        XCTAssertNil(defaults.string(forKey: "baseURL"))
        XCTAssertEqual(makeStore().current, runtime)
    }

    func testMigrationThatCannotBeSavedLosesNothing() {
        saveOldPairing()
        secrets.isFull = true
        XCTAssertEqual(makeStore().current?.credential, .token("ak_old"))
        XCTAssertEqual(secrets.items["secretKey"], Data("ak_old".utf8))
        secrets.isFull = false
        XCTAssertEqual(makeStore().current?.credential, .token("ak_old"))
    }

    func testNothingSaved() { XCTAssertNil(makeStore().current) }

    func testPairing() async throws {
        let store = makeStore()
        try await store.pair(try PairingLink.parse(fake.link()), deviceName: "Phone")
        let runtime = try XCTUnwrap(store.current)
        let device = try XCTUnwrap(runtime.device)
        defer { DeviceKey.delete(tag: device.keyTag) }
        XCTAssertEqual(runtime.name, FakeRuntime.identity)
        XCTAssertEqual(device.access, DeviceAccess(scopes: [.read, .control], maximum: .ask))
        XCTAssertNotNil(DeviceKey.load(tag: device.keyTag))

        let sent = try XCTUnwrap(fake.params("device.pair"))
        XCTAssertEqual(sent["name"] as? String, "Phone")
        XCTAssertFalse("\(sent)".contains(String(repeating: "s", count: 43)), "the secret itself is never sent")
        let publicKey = try XCTUnwrap(sent["publicKey"] as? String)
        let nonce = try XCTUnwrap(fake.params("device.hello")?["nonce"] as? String)
        let text = DeviceProtocol.pairText(.init(
            fingerprint: fake.fingerprint, serverNonce: DeviceProtocol.base64URL(Data(repeating: 7, count: 32)), clientNonce: nonce
        ), codeID: "abc", publicKey: publicKey)
        XCTAssertTrue(try SignatureCheck.verify(try XCTUnwrap(sent["signature"] as? String), text, publicKey))
        XCTAssertEqual(sent["proof"] as? String, DeviceProtocol.proof(secret: String(repeating: "s", count: 43), text: text))
        XCTAssertEqual(makeStore().current, runtime)
    }

    func testPairingAgainReplacesATokenAndKeepsItsID() async throws {
        saveOldPairing(fake.url)
        let store = makeStore()
        try await store.pair(try PairingLink.parse(fake.link()), deviceName: "Phone")
        XCTAssertEqual(store.runtimes.count, 1)
        XCTAssertEqual(store.current?.id, RuntimeStore.originalID)
        XCTAssertEqual(store.current?.name, FakeRuntime.identity)
        let first = try XCTUnwrap(store.current?.device)

        store.rename(RuntimeStore.originalID, to: "Work laptop")
        try await store.pair(try PairingLink.parse(fake.link()), deviceName: "Phone")
        XCTAssertEqual(store.runtimes.count, 1)
        XCTAssertEqual(store.current?.name, "Work laptop")
        let second = try XCTUnwrap(store.current?.device)
        defer { DeviceKey.delete(tag: second.keyTag) }
        XCTAssertNotEqual(first.keyTag, second.keyTag)
        for _ in 0..<100 where DeviceKey.load(tag: first.keyTag) != nil { try await Task.sleep(nanoseconds: 50_000_000) }
        XCTAssertNil(DeviceKey.load(tag: first.keyTag))
        XCTAssertTrue(fake.received.contains("device.unpair"))
    }

    func testAnswerThatDiffersFromTheLinkIsGivenUp() async throws {
        for welcome in [
            FakeRuntime.welcome(scopes: ["read", "control", "admin"]), FakeRuntime.welcome(access: "full"), FakeRuntime.welcome(identity: "root@example"),
        ] {
            let store = makeStore()
            fake.answer("device.pair") { _ in welcome }
            let link = try PairingLink.parse(fake.link())
            guard case .grantMismatch = await failure({ try await store.pair(link, deviceName: "Phone") }) else { return XCTFail() }
            XCTAssertNil(store.current)
            XCTAssertEqual(fake.received.last, "device.unpair")
        }
    }

    func testRefusedCodeAndTooManyAttempts() async throws {
        let store = makeStore()
        let link = try PairingLink.parse(fake.link())
        fake.answer("device.pair") { _ in throw FakeRuntime.Refusal(code: -32001) }
        guard case .codeRefused = await failure({ try await store.pair(link, deviceName: "Phone") }) else { return XCTFail() }
        fake.answer("device.pair") { _ in throw FakeRuntime.Refusal(code: -32001, status: 429, message: "Too many") }
        guard case .rejected("Too many") = await failure({ try await store.pair(link, deviceName: "Phone") }) else { return XCTFail() }
        XCTAssertNil(store.current)
    }

    func testPairingChecksTheCertificateFirst() async throws {
        let store = makeStore()
        let link = try PairingLink.parse(fake.link(fingerprint: String(repeating: "00", count: 32)))
        guard case .certificateMismatch = await failure({ try await store.pair(link, deviceName: "Phone") }) else { return XCTFail() }
        XCTAssertEqual(fake.received, [])
    }

    func testPairingThatCannotBeSavedIsUndone() async throws {
        let store = makeStore()
        secrets.isFull = true
        let link = try PairingLink.parse(fake.link())
        guard case .rejected = await failure({ try await store.pair(link, deviceName: "Phone") }) else { return XCTFail() }
        XCTAssertNil(store.current)
        XCTAssertEqual(fake.received.last, "device.unpair")
    }

    func testSwitchingAndForgetting() async throws {
        saveOldPairing()
        let store = makeStore()
        try await store.pair(try PairingLink.parse(fake.link()), deviceName: "Phone")
        let paired = try XCTUnwrap(store.current)
        XCTAssertEqual(store.runtimes.count, 2)
        XCTAssertNotEqual(paired.id, RuntimeStore.originalID)

        store.select(RuntimeStore.originalID)
        XCTAssertEqual(makeStore().currentID, RuntimeStore.originalID)
        store.select("unknown")
        XCTAssertEqual(store.currentID, RuntimeStore.originalID)

        store.select(paired.id)
        store.forget(paired.id)
        XCTAssertEqual(store.currentID, RuntimeStore.originalID)
        XCTAssertEqual(makeStore().runtimes.map(\.id), [RuntimeStore.originalID])
        let tag = try XCTUnwrap(paired.device?.keyTag)
        for _ in 0..<100 where DeviceKey.load(tag: tag) != nil { try await Task.sleep(nanoseconds: 50_000_000) }
        XCTAssertNil(DeviceKey.load(tag: tag))
        XCTAssertEqual(fake.received.last, "device.unpair")
    }

    func testARevokedPhoneIsReportedUntilItPairsAgain() async throws {
        let store = makeStore()
        try await store.pair(try PairingLink.parse(fake.link()), deviceName: "Phone")
        let runtime = try XCTUnwrap(store.current)
        fake.answer("device.authenticate") { _ in throw FakeRuntime.Refusal(code: -32001) }
        guard case .deviceRevoked = await failure({ _ = try await store.client(for: runtime).listSessions() }) else { return XCTFail() }
        for _ in 0..<50 where store.problems.isEmpty { try await Task.sleep(nanoseconds: 20_000_000) }
        guard case .deviceRevoked = store.problems[runtime.id] else { return XCTFail() }

        fake.answer("device.authenticate") { _ in FakeRuntime.welcome() }
        try await store.pair(try PairingLink.parse(fake.link()), deviceName: "Phone")
        XCTAssertNil(store.problems[runtime.id])
        XCTAssertEqual(store.current?.id, runtime.id)
        store.forget(runtime.id)
    }

    func testOpeningALinkOnlyAsks() {
        let store = makeStore()
        store.open(fake.link())
        XCTAssertNotNil(store.pendingLink)
        XCTAssertNil(store.current)
        XCTAssertEqual(fake.openConnections, 0)
        store.open("agentkeeper://pair?v=9")
        XCTAssertNotNil(store.linkProblem)
    }
}
