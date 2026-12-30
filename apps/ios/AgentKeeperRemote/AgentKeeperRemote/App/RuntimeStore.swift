import Foundation

/// The computers this phone knows, and which one it is showing.
@MainActor
final class RuntimeStore: ObservableObject {
    static let shared = RuntimeStore()

    @Published private(set) var runtimes: [SavedRuntime] = []
    @Published private(set) var currentID: String?
    /// Why a computer can't be used until the user does something.
    @Published private(set) var problems: [String: APIError] = [:]
    /// Waiting for the user to confirm it. Opening a link never pairs by itself.
    @Published var pendingLink: PendingLink?
    @Published var linkProblem: String?
    /// The views able to show a pairing request, topmost last.
    @Published var pairingHosts: [UUID] = []

    struct PendingLink: Identifiable {
        let id = UUID()
        let link: PairingLink
    }

    /// The one connection from before the app could save several.
    nonisolated static let originalID = "original"
    private static let listKey = "runtimes"
    private static let currentKey = "currentRuntime"

    private let secrets: SecretStore
    private let defaults: UserDefaults
    private var clients: [String: APIClient] = [:]

    init(secrets: SecretStore = KeychainStore(), defaults: UserDefaults = .standard) {
        self.secrets = secrets
        self.defaults = defaults
        if let data = secrets.read(Self.listKey), let saved = try? JSONDecoder().decode([SavedRuntime].self, from: data) {
            runtimes = saved
        } else {
            adoptOriginal()
        }
        let selected = defaults.string(forKey: Self.currentKey)
        currentID = runtimes.first { $0.id == selected }?.id ?? runtimes.first?.id
    }

    private func adoptOriginal() {
        func text(_ name: String) -> String? { secrets.read(name).map { String(decoding: $0, as: UTF8.self) } }
        guard let baseURL = defaults.string(forKey: "baseURL"), !baseURL.isEmpty, let token = text("secretKey"), !token.isEmpty else { return }
        let original = SavedRuntime(
            id: Self.originalID, name: SavedRuntime.hostAndPort(baseURL) ?? baseURL, identity: nil,
            urls: [baseURL], fingerprint: text("certificateFingerprint"), credential: .token(token)
        )
        // The old items go only once the new one is safe.
        guard save([original]) else { runtimes = [original]; return }
        defaults.removeObject(forKey: "baseURL")
        secrets.write(nil, "secretKey")
        secrets.write(nil, "certificateFingerprint")
    }

    @discardableResult
    private func save(_ list: [SavedRuntime]) -> Bool {
        guard let data = try? JSONEncoder().encode(list), secrets.write(data, Self.listKey) else { return false }
        runtimes = list
        return true
    }

    var current: SavedRuntime? { runtimes.first { $0.id == currentID } }

    func client(for runtime: SavedRuntime) -> APIClient {
        if let client = clients[runtime.id], client.runtime.credential == runtime.credential { return client }
        clients[runtime.id]?.stop()
        let id = runtime.id
        let credential = runtime.credential
        let client = APIClient(runtime: runtime) { [weak self] problem in
            Task { @MainActor in self?.report(problem, id: id, credential: credential) }
        }
        clients[id] = client
        return client
    }

    private func report(_ problem: APIError?, id: String, credential: SavedRuntime.Credential) {
        // A connection made with an older pairing has nothing to say about this one.
        guard runtimes.contains(where: { $0.id == id && $0.credential == credential }) else { return }
        if case .deviceRevoked = problem, let runtime = runtimes.first(where: { $0.id == id }) { SessionCacheStore.shared.forget(runtime: runtime) }
        if problem != nil || problems[id] != nil { problems[id] = problem }
    }

    func select(_ id: String) {
        guard id != currentID, runtimes.contains(where: { $0.id == id }) else { return }
        // Only the computer on screen keeps a connection.
        if let previous = currentID { clients.removeValue(forKey: previous)?.stop() }
        currentID = id
        defaults.set(id, forKey: Self.currentKey)
    }

    func retry(_ id: String) async {
        await clients[id]?.retry()
        problems[id] = nil
    }

    func rename(_ id: String, to name: String) {
        let name = displayable(name)
        guard !name.isEmpty, let index = runtimes.firstIndex(where: { $0.id == id }) else { return }
        var list = runtimes
        list[index].name = name
        save(list)
    }

    /// Removes the computer from this phone and, if it answers, this phone from the computer.
    func forget(_ id: String) {
        guard let runtime = runtimes.first(where: { $0.id == id }) else { return }
        guard save(runtimes.filter { $0.id != id }) else { return }
        clients.removeValue(forKey: id)?.stop()
        problems[id] = nil
        DraftStore.shared.deleteAll(runtimeID: id)
        SessionCacheStore.shared.forget(runtime: runtime)
        OptionsStore.shared.forget(runtimeID: id)
        if currentID == id {
            currentID = runtimes.first?.id
            defaults.set(currentID, forKey: Self.currentKey)
        }
        Task { await Self.leave(runtime) }
    }

    /// Gives up a pairing, then deletes its key.
    private static func leave(_ runtime: SavedRuntime) async {
        guard let device = runtime.device else { return }
        if let key = DeviceKey.load(tag: device.keyTag), let fingerprint = runtime.fingerprint,
           let socket = try? await DeviceSocket.openFirst(runtime.urls, fingerprint: fingerprint, systemTrust: device.systemTrust) {
            if (try? await socket.authenticate(deviceID: device.id, key: key)) != nil { _ = try? await socket.call("device.unpair", timeout: 5) }
            socket.close()
        }
        DeviceKey.delete(tag: device.keyTag)
    }

    // MARK: Pairing

    func open(_ text: String) {
        do {
            pendingLink = PendingLink(link: try PairingLink.parse(text))
        } catch {
            linkProblem = error.localizedDescription
        }
    }

    /// The saved computer an offer would replace.
    func replaced(by link: PairingLink) -> SavedRuntime? {
        switch link {
        case .device(let offer): return runtimes.first { $0.isSame(fingerprint: offer.fingerprint, urls: offer.urls) }
        case .token(let offer): return runtimes.first { $0.isSame(fingerprint: offer.fingerprint, urls: [offer.baseURL]) }
        }
    }

    func pair(_ link: PairingLink, deviceName: String) async throws {
        switch link {
        case .device(let offer): try await pair(offer, deviceName: deviceName)
        case .token(let offer): try await add(baseURL: offer.baseURL, token: offer.token, fingerprint: offer.fingerprint)
        }
    }

    private func pair(_ offer: DeviceOffer, deviceName: String) async throws {
        let key = try DeviceKey.create()
        do {
            let socket = try await DeviceSocket.openFirst(offer.urls, fingerprint: offer.fingerprint, systemTrust: offer.systemTrust)
            defer { socket.close() }
            let welcome = try await socket.pair(offer, name: deviceName, key: key)
            // The user agreed to what the link said, not to whatever comes back.
            guard displayable(welcome.runtime.identity) == offer.identity, welcome.access == offer.access else {
                _ = try? await socket.call("device.unpair", timeout: 5)
                throw APIError.grantMismatch
            }
            let previous = replaced(by: .device(offer))
            let runtime = SavedRuntime(
                id: previous?.id ?? UUID().uuidString,
                name: previous.flatMap { $0.usesToken || $0.name == $0.identity ? nil : $0.name } ?? offer.identity,
                identity: offer.identity, urls: offer.urls, fingerprint: offer.fingerprint,
                credential: .device(.init(id: welcome.device.id, keyTag: key.tag, systemTrust: offer.systemTrust, access: welcome.access))
            )
            guard keep(runtime) else {
                _ = try? await socket.call("device.unpair", timeout: 5)
                throw APIError.rejected("This phone couldn't save the pairing.")
            }
            if let previous { Task { await Self.leave(previous) } }
        } catch {
            DeviceKey.delete(tag: key.tag)
            throw error
        }
    }

    /// Adds a computer by access token, after checking that it answers.
    func add(baseURL: String, token: String, fingerprint: String?) async throws {
        try await HTTPTransport.check((baseURL, token, fingerprint))
        let previous = replaced(by: .token(baseURL: baseURL, token: token, fingerprint: fingerprint))
        let runtime = SavedRuntime(
            id: previous?.id ?? UUID().uuidString, name: previous?.name ?? SavedRuntime.hostAndPort(baseURL) ?? baseURL,
            identity: previous?.identity, urls: [baseURL], fingerprint: fingerprint, credential: .token(token)
        )
        guard keep(runtime) else { throw APIError.rejected("This phone couldn't save the pairing.") }
        if let previous { Task { await Self.leave(previous) } }
    }

    private func keep(_ runtime: SavedRuntime) -> Bool {
        let previous = runtimes.first { $0.id == runtime.id }
        var list = runtimes
        if let index = list.firstIndex(where: { $0.id == runtime.id }) { list[index] = runtime } else { list.append(runtime) }
        guard save(list) else { return false }
        if let previous {
            if previous.credential != runtime.credential || previous.fingerprint != runtime.fingerprint {
                SessionCacheStore.shared.forget(runtime: previous)
            }
        }
        clients.removeValue(forKey: runtime.id)?.stop()
        problems[runtime.id] = nil
        select(runtime.id)
        return true
    }
}
