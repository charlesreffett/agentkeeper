import Foundation

// Caches NewSessionOptions per computer and project so the New Session form works offline.
// Entries refresh lazily when older than the TTL, or on explicit re-sync.
@MainActor
final class OptionsStore: ObservableObject {
    static let shared = OptionsStore()
    static let ttl: TimeInterval = 3600

    private struct CacheEntry: Codable {
        let savedAt: Date
        let options: NewSessionOptions
    }

    @Published private var entries: [String: CacheEntry]

    private static let entriesKey = "cachedRuntimeOptions"

    init() {
        if let data = UserDefaults.standard.data(forKey: Self.entriesKey),
           let decoded = try? JSONDecoder().decode([String: CacheEntry].self, from: data) {
            entries = decoded
        } else {
            entries = [:]
        }
        // Written before entries named their computer.
        UserDefaults.standard.removeObject(forKey: "cachedNewSessionOptions")
    }

    private func key(_ client: APIClient, _ projectPath: String?) -> String { "\(client.runtime.id)|\(projectPath ?? "")" }

    func cached(client: APIClient, projectPath: String?) -> NewSessionOptions? {
        entries[key(client, projectPath)]?.options
    }

    func lastSyncedAt(client: APIClient) -> Date? {
        entries.filter { $0.key.hasPrefix(key(client, nil)) }.map(\.value.savedAt).max()
    }

    // Display name from the last synced options; the raw id when never synced.
    func harnessName(_ id: String) -> String {
        entries.values.lazy.compactMap { $0.options.harness(id)?.name }.first ?? id
    }

    func isStale(client: APIClient, projectPath: String?) -> Bool {
        guard let entry = entries[key(client, projectPath)] else { return true }
        return Date().timeIntervalSince(entry.savedAt) > Self.ttl
    }

    @discardableResult
    func sync(client: APIClient, projectPath: String? = nil) async throws -> NewSessionOptions {
        let opts = try await client.newSessionOptions(projectPath: projectPath)
        entries[key(client, projectPath)] = CacheEntry(savedAt: Date(), options: opts)
        persist()
        return opts
    }

    func syncIfStale(client: APIClient) async {
        guard isStale(client: client, projectPath: nil) else { return }
        _ = try? await sync(client: client)
    }

    func forget(runtimeID: String) {
        entries = entries.filter { !$0.key.hasPrefix("\(runtimeID)|") }
        persist()
    }

    private func persist() {
        if let data = try? JSONEncoder().encode(entries) {
            UserDefaults.standard.set(data, forKey: Self.entriesKey)
        }
    }
}
