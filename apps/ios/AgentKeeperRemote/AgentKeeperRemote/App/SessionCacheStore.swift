import CryptoKit
import Foundation

/// Disposable, pairing-scoped snapshots in Caches. Files are atomically replaced
/// and protected until the first unlock after boot.
@MainActor
final class SessionCacheStore: ObservableObject {
    static let shared = SessionCacheStore()
    static let sessionLimit = 25
    static let conversationLimit = 20
    static let messageLimit = 50
    static let conversationBudget = 2 * 1024 * 1024
    static let totalBudget = 50 * 1024 * 1024

    struct SessionSnapshot: Codable {
        var savedAt: Date
        var sessions: [SessionSummary]
    }
    struct SafeEvent: Codable, Identifiable {
        var id: String
        var kind: String
        var text: String?
        var activity: SafeActivity?
        var attachmentCount: Int
        var asLiveEvent: LiveEvent? {
            let type = kind
            var content = text ?? ""
            if attachmentCount > 0 { content += (content.isEmpty ? "" : "\n") + "[\(attachmentCount) attachment(s)]" }
            var value: [String: Any] = [
                "uuid": id, "message": ["type": type, "message": ["role": type, "content": content]],
            ]
            if let activity {
                value.removeValue(forKey: "message")
                value["activity"] = [
                    "label": activity.label, "failed": activity.failed,
                    "items": activity.items.map { ["label": $0.label, "failed": $0.failed] },
                ]
            }
            guard let data = try? JSONSerialization.data(withJSONObject: value) else { return nil }
            return try? JSONDecoder().decode(LiveEvent.self, from: data)
        }
        static func from(_ event: LiveEvent) -> SafeEvent? {
            if let activity = event.activity {
                return SafeEvent(
                    id: event.id, kind: "activity", text: nil,
                    activity: SafeActivity(
                        label: activity.label, failed: activity.failed,
                        items: activity.items.map { SafeActivity.Item(label: $0.label, failed: $0.failed) }),
                    attachmentCount: 0)
            }
            guard let kind = event.message?.type, kind == "user" || kind == "assistant" else { return nil }
            let text: String
            if case .blocks(let blocks) = event.message?.message?.content {
                text = blocks.filter { $0.type == "text" }.compactMap(\.text).joined(separator: "\n")
            } else {
                text = event.displayText
            }
            guard !text.isEmpty || (event.message?.message?.imageCount ?? 0) > 0 else { return nil }
            return SafeEvent(
                id: event.id, kind: kind, text: text,
                activity: nil, attachmentCount: event.message?.message?.imageCount ?? 0)
        }
    }
    struct SafeActivity: Codable {
        struct Item: Codable {
            var label: String
            var failed: Bool
        }
        var label: String
        var failed: Bool
        var items: [Item]
    }
    struct Conversation: Codable {
        var savedAt: Date
        var partial: Bool
        var events: [SafeEvent]
    }
    struct Usage {
        let bytes: Int
        let conversationCount: Int
    }

    @Published private(set) var revision = 0
    private let root: URL
    private let fm: FileManager
    private let defaults: UserDefaults
    private let key = "sessionConversationCacheEnabled"
    private let budgetKey = "sessionConversationCacheBudget"

    init(root: URL? = nil, defaults: UserDefaults = .standard, fileManager: FileManager = .default) {
        self.defaults = defaults
        self.fm = fileManager
        self.root =
            root
            ?? fileManager.urls(for: .cachesDirectory, in: .userDomainMask)[0].appendingPathComponent(
                "SessionSnapshots", isDirectory: true)
        try? fileManager.createDirectory(at: self.root, withIntermediateDirectories: true)
    }
    var enabled: Bool { defaults.object(forKey: key) == nil ? true : defaults.bool(forKey: key) }
    var totalBudget: Int {
        defaults.object(forKey: budgetKey) == nil ? Self.totalBudget : max(0, defaults.integer(forKey: budgetKey))
    }
    func setEnabled(_ value: Bool) {
        defaults.set(value, forKey: key)
        if !value { clearConversations() }
        revision += 1
    }
    func setBudget(_ value: Int) {
        defaults.set(max(0, value), forKey: budgetKey)
        enforceConversationBudget()
        revision += 1
    }
    func directory(for runtime: SavedRuntime) -> URL {
        root.appendingPathComponent(Self.scope(runtime), isDirectory: true)
    }
    private static func scope(_ runtime: SavedRuntime) -> String {
        let identity: String
        switch runtime.credential {
        case .token(let token): identity = "token|" + token
        case .device(let device): identity = "device|\(device.id)|\(device.keyTag)"
        }
        let material = runtime.id + "|" + (runtime.fingerprint ?? "") + "|" + identity
        return SHA256.hash(data: Data(material.utf8)).map { String(format: "%02x", $0) }.joined()
    }
    private func listURL(_ runtime: SavedRuntime) -> URL {
        directory(for: runtime).appendingPathComponent("sessions.json")
    }
    private func conversationsURL(_ runtime: SavedRuntime) -> URL {
        directory(for: runtime).appendingPathComponent("conversations", isDirectory: true)
    }
    private func read<T: Decodable>(_ type: T.Type, _ url: URL) -> T? {
        guard let data = try? Data(contentsOf: url), let value = try? JSONDecoder().decode(type, from: data) else {
            try? fm.removeItem(at: url)
            return nil
        }
        return value
    }
    private func write<T: Encodable>(_ value: T, to url: URL) {
        guard let data = try? JSONEncoder().encode(value) else { return }
        try? fm.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        do {
            try data.write(to: url, options: .atomic)
            try fm.setAttributes(
                [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication], ofItemAtPath: url.path)
        } catch {}
    }
    func sessions(for runtime: SavedRuntime) -> SessionSnapshot? { read(SessionSnapshot.self, listURL(runtime)) }
    func saveSessions(_ sessions: [SessionSummary], for runtime: SavedRuntime, at date: Date = Date()) {
        let trimmed = sessions.sorted {
            ($0.lastActivityAt ?? $0.startedAt) > ($1.lastActivityAt ?? $1.startedAt)
        }.prefix(Self.sessionLimit).map { session in
            var snapshot = session
            snapshot.initialPrompt = session.title == nil ? session.initialPrompt.map { String($0.prefix(60)) } : nil
            return snapshot
        }
        write(SessionSnapshot(savedAt: date, sessions: trimmed), to: listURL(runtime))
        revision += 1
    }
    func removeSession(_ id: String, for runtime: SavedRuntime) {
        if let snapshot = sessions(for: runtime) {
            write(
                SessionSnapshot(savedAt: snapshot.savedAt, sessions: snapshot.sessions.filter { $0.localId != id }),
                to: listURL(runtime))
        }
        try? fm.removeItem(at: conversationsURL(runtime).appendingPathComponent(Self.fileName(id)))
        revision += 1
    }
    func conversation(for sessionID: String, runtime: SavedRuntime) -> Conversation? {
        let url = conversationsURL(runtime).appendingPathComponent(Self.fileName(sessionID))
        guard enabled, let conversation = read(Conversation.self, url) else { return nil }
        try? fm.setAttributes([.modificationDate: Date()], ofItemAtPath: url.path)
        return conversation
    }
    func saveConversation(_ events: [LiveEvent], sessionID: String, runtime: SavedRuntime, partial: Bool) {
        guard enabled else { return }
        // Encode each candidate once, newest first, so a long transcript cannot
        // force repeated serialization of the whole history on each update.
        var conversation = Conversation(savedAt: Date(), partial: partial, events: [])
        var remaining = Self.conversationBudget - encodedSize(conversation)
        for event in events.reversed() {
            guard var safe = SafeEvent.from(event) else { continue }
            guard conversation.events.count < Self.messageLimit else {
                conversation.partial = true
                break
            }
            var size = encodedSize(safe) + 1
            if size > remaining {
                conversation.partial = true
                guard conversation.events.isEmpty, let text = safe.text else { break }
                safe.text = String(decoding: text.utf8.prefix(Self.conversationBudget / 8), as: UTF8.self) + "…"
                size = encodedSize(safe) + 1
                guard size <= remaining else { break }
            }
            conversation.events.append(safe)
            remaining -= size
        }
        conversation.events.reverse()
        let url = conversationsURL(runtime).appendingPathComponent(Self.fileName(sessionID))
        write(conversation, to: url)
        enforceConversationBudget()
        revision += 1
    }
    func reconcileSessions(_ authorizedIDs: Set<String>, runtime: SavedRuntime) {
        guard let snapshot = sessions(for: runtime) else { return }
        let retained = snapshot.sessions.filter { authorizedIDs.contains($0.localId) }
        if retained.count != snapshot.sessions.count {
            write(SessionSnapshot(savedAt: snapshot.savedAt, sessions: retained), to: listURL(runtime))
        }
        let allowedFiles = Set(authorizedIDs.map { Self.fileName($0) })
        for (url, _, _) in conversationFiles(runtime) where !allowedFiles.contains(url.lastPathComponent) {
            try? fm.removeItem(at: url)
        }
    }
    private func encodedSize<T: Encodable>(_ value: T) -> Int { (try? JSONEncoder().encode(value).count) ?? 0 }
    private static func fileName(_ id: String) -> String {
        SHA256.hash(data: Data(id.utf8)).map { String(format: "%02x", $0) }.joined() + ".json"
    }
    private func conversationFiles(_ runtime: SavedRuntime? = nil) -> [(URL, Date, Int)] {
        let dirs =
            runtime.map { [directory(for: $0)] }
            ?? ((try? fm.contentsOfDirectory(at: root, includingPropertiesForKeys: nil)) ?? [])
        return dirs.flatMap { dir in
            ((try? fm.contentsOfDirectory(
                at: dir.appendingPathComponent("conversations"),
                includingPropertiesForKeys: [.contentModificationDateKey])) ?? []).map { url in
                    let date =
                        (try? url.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate)
                        ?? .distantPast
                    let size = (try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
                    return (url, date, size)
                }
        }
    }
    private func enforceConversationBudget() {
        var files = conversationFiles().sorted { $0.1 < $1.1 }
        var bytes = files.reduce(0) { $0 + $1.2 }
        while files.count > Self.conversationLimit || bytes > totalBudget {
            guard let oldest = files.first else { break }
            try? fm.removeItem(at: oldest.0)
            bytes -= oldest.2
            files.removeFirst()
        }
    }
    func usage() -> Usage {
        let files = conversationFiles()
        return Usage(bytes: files.reduce(0) { $0 + $1.2 }, conversationCount: files.count)
    }
    func clearConversations() {
        for (url, _, _) in conversationFiles() { try? fm.removeItem(at: url) }
        revision += 1
    }
    func clearAll(for runtime: SavedRuntime) {
        try? fm.removeItem(at: directory(for: runtime))
        revision += 1
    }
    func clearAllCaches() {
        try? fm.removeItem(at: root)
        try? fm.createDirectory(at: root, withIntermediateDirectories: true)
        revision += 1
    }
    func forget(runtime: SavedRuntime) { clearAll(for: runtime) }
}
