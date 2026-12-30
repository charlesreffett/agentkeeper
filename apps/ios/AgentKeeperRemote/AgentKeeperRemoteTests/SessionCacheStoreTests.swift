import CryptoKit
import XCTest

@testable import AgentKeeperRemote

@MainActor
final class SessionCacheStoreTests: XCTestCase {
    private var root: URL!
    private var defaults: UserDefaults!
    private var store: SessionCacheStore!

    override func setUp() {
        root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        let suite = "SessionCacheStoreTests-\(UUID().uuidString)"
        defaults = UserDefaults(suiteName: suite)!
        defaults.removePersistentDomain(forName: suite)
        store = SessionCacheStore(root: root, defaults: defaults)
    }
    override func tearDown() { try? FileManager.default.removeItem(at: root) }

    private func runtime(_ id: String = "computer", token: String = "secret") -> SavedRuntime {
        SavedRuntime(
            id: id, name: id, identity: nil, urls: ["https://example.test"], fingerprint: "pin",
            credential: .token(token))
    }
    private func summary(_ id: Int, activity: Double? = nil) -> SessionSummary {
        SessionSummary(
            localId: "s\(id)", projectPath: nil, title: nil, initialPrompt: "prompt", model: nil,
            status: "idle", harnessId: nil, startedAt: Double(id), lastActivityAt: activity,
            usageLimitHolds: nil, pendingApprovals: nil, access: nil)
    }
    private func event(_ json: String) throws -> LiveEvent {
        try JSONDecoder().decode(LiveEvent.self, from: Data(json.utf8))
    }

    func testRecentSessionOrderingAndTwentyFiveLimit() {
        let runtime = runtime()
        let values = (0..<40).map { summary($0, activity: Double($0 % 3 == 0 ? $0 + 100 : $0)) }
        store.saveSessions(values, for: runtime, at: Date(timeIntervalSince1970: 10))
        let snapshot = store.sessions(for: runtime)
        XCTAssertEqual(snapshot?.sessions.count, 25)
        XCTAssertEqual(snapshot?.sessions.first?.localId, "s39")
        XCTAssertNotNil(snapshot?.sessions.last)
        XCTAssertEqual(snapshot?.savedAt, Date(timeIntervalSince1970: 10))
    }

    func testCacheIsolatedByComputerAndPairingCredential() {
        let first = runtime("one")
        store.saveSessions([summary(1)], for: first)
        XCTAssertNil(store.sessions(for: runtime("two")))
        XCTAssertNil(store.sessions(for: runtime("one", token: "replacement")))
        XCTAssertEqual(store.sessions(for: first)?.sessions.count, 1)
    }

    func testCorruptFileIsMissAndRemoved() throws {
        let runtime = runtime()
        let file = store.directory(for: runtime).appendingPathComponent("sessions.json")
        try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        try Data("broken".utf8).write(to: file)
        XCTAssertNil(store.sessions(for: runtime))
        XCTAssertFalse(FileManager.default.fileExists(atPath: file.path))
    }

    func testSafeConversationFiltersToolsAndKeepsTextActivityAndAttachmentPlaceholder() throws {
        let user = try event(
            #"{"uuid":"u1","message":{"type":"user","message":{"role":"user","content":[{"type":"text","text":"see this"},{"type":"image","source":{"type":"base64","media_type":"image/png","data":"c2VjcmV0LWJ5dGVz"}}]}}}"#
        )
        let assistant = try event(
            #"{"uuid":"a1","message":{"type":"assistant","message":{"role":"assistant","content":"print(1)"}}}"#)
        let tool = try event(
            #"{"uuid":"t1","message":{"type":"tool_use","message":{"role":"assistant","content":"do not save"}}}"#)
        let activity = try event(
            #"{"uuid":"act","activity":{"label":"Ran 2 tools","failed":false,"items":[{"label":"Search","failed":false}]}}"#
        )
        store.saveConversation([user, assistant, tool, activity], sessionID: "s", runtime: runtime(), partial: true)
        let saved = try XCTUnwrap(store.conversation(for: "s", runtime: runtime()))
        XCTAssertTrue(saved.partial)
        XCTAssertEqual(saved.events.map(\.kind), ["user", "assistant", "activity"])
        XCTAssertEqual(saved.events.first?.attachmentCount, 1)
        XCTAssertTrue(saved.events[0].asLiveEvent?.displayText.contains("see this") == true)
        let bytes = try Data(
            contentsOf: store.directory(for: runtime()).appendingPathComponent("conversations").appendingPathComponent(
                String(SHA256.hash(data: Data("s".utf8)).map { String(format: "%02x", $0) }.joined()) + ".json"))
        XCTAssertFalse(String(decoding: bytes, as: UTF8.self).contains("c2VjcmV0LWJ5dGVz"))
        XCTAssertFalse(String(decoding: bytes, as: UTF8.self).contains("do not save"))
    }

    func testClearAndOptOutPreserveDrafts() {
        let runtime = runtime()
        defaults.set(Data("draft".utf8), forKey: "sessionDrafts")
        store.saveConversation([], sessionID: "s", runtime: runtime, partial: false)
        store.setEnabled(false)
        XCTAssertEqual(defaults.data(forKey: "sessionDrafts"), Data("draft".utf8))
        XCTAssertEqual(store.usage().conversationCount, 0)
        store.setEnabled(true)
        store.saveSessions([summary(1)], for: runtime)
        store.clearAllCaches()
        XCTAssertNil(store.sessions(for: runtime))
        XCTAssertEqual(defaults.data(forKey: "sessionDrafts"), Data("draft".utf8))
    }

    func testSuccessfulReconciliationRemovesDeletedSessionAndConversation() {
        let runtime = runtime()
        store.saveSessions([summary(1), summary(2)], for: runtime)
        store.saveConversation([], sessionID: "s1", runtime: runtime, partial: false)
        store.saveConversation([], sessionID: "s2", runtime: runtime, partial: false)
        store.reconcileSessions(["s2"], runtime: runtime)
        XCTAssertEqual(store.sessions(for: runtime)?.sessions.map(\.localId), ["s2"])
        XCTAssertNil(store.conversation(for: "s1", runtime: runtime))
    }

    func testConversationKeepsOnlyFiftyRecentMessagesAndBudgetEvictsOldest() throws {
        let runtime = runtime()
        let messages = try (0..<55).map { index in
            try event(
                "{\"uuid\":\"e\(index)\",\"message\":{\"type\":\"assistant\",\"message\":{\"role\":\"assistant\",\"content\":\"m\(index)\"}}}"
            )
        }
        store.saveConversation(messages, sessionID: "first", runtime: runtime, partial: true)
        let saved = try XCTUnwrap(store.conversation(for: "first", runtime: runtime))
        XCTAssertEqual(saved.events.count, 50)
        XCTAssertEqual(saved.events.first?.id, "e5")
        store.saveConversation([messages[0]], sessionID: "second", runtime: runtime, partial: false)
        store.setBudget(0)
        XCTAssertEqual(store.usage().bytes, 0)
        XCTAssertEqual(store.usage().conversationCount, 0)
    }

    func testConversationCountEvictsLeastRecentlyViewedAcrossComputers() throws {
        let firstComputer = runtime("one")
        let secondComputer = runtime("two")
        let text = try event(
            #"{"uuid":"a","message":{"type":"assistant","message":{"role":"assistant","content":"hello"}}}"#)
        for index in 0..<21 {
            let owner = index < 11 ? firstComputer : secondComputer
            store.saveConversation([text], sessionID: "c\(index)", runtime: owner, partial: false)
        }
        XCTAssertEqual(store.usage().conversationCount, SessionCacheStore.conversationLimit)
        XCTAssertNil(store.conversation(for: "c0", runtime: firstComputer))
        XCTAssertNotNil(store.conversation(for: "c20", runtime: secondComputer))
    }
    func testPromptPreviewAndOversizedMixedContent() throws {
        var session = summary(1)
        session.initialPrompt = String(repeating: "p", count: 2000)
        store.saveSessions([session], for: runtime())
        XCTAssertEqual(store.sessions(for: runtime())?.sessions.first?.initialPrompt?.count, 60)
        let huge = String(repeating: "x", count: SessionCacheStore.conversationBudget + 100)
        let message = try event(
            #"{"uuid":"a","message":{"type":"assistant","message":{"content":[{"type":"thinking","text":"hidden"},{"type":"text","text":"\#(huge)"}]}}}"#
        )
        store.saveConversation([message], sessionID: "s1", runtime: runtime(), partial: false)
        let saved = try XCTUnwrap(store.conversation(for: "s1", runtime: runtime()))
        XCTAssertTrue(saved.partial)
        XCTAssertTrue(saved.events.first?.text?.hasPrefix("xxx") == true)
        XCTAssertLessThanOrEqual(store.usage().bytes, SessionCacheStore.conversationBudget)
        XCTAssertEqual(store.conversation(for: "s1", runtime: runtime())?.savedAt, saved.savedAt)
    }
}
