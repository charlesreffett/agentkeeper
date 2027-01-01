import Foundation

enum InputDelivery: String {
    case queue
    case steer
}

enum APIError: LocalizedError {
    case unauthorized, notFound, serverError(Int), decodingError(Error), networkError(Error)
    // The request lost a race with the desktop, e.g. a queued message was
    // delivered before the edit or delete arrived. Carries the server's reason.
    case conflict(String)
    // The desktop refused the request as invalid and said why.
    case rejected(String)
    case certificateMismatch, untrustedCertificate
    case incompatibleProtocol, unknownOutcome
    // Only for a computer this phone is paired with by key.
    case deviceRevoked, deviceKeyMissing, codeRefused, grantMismatch

    var errorDescription: String? {
        switch self {
        case .incompatibleProtocol:
            return "This computer uses an incompatible protocol. Update AgentKeeper on both devices."
        case .deviceRevoked:
            return "This phone was removed from the computer. Pair it again to reconnect."
        case .deviceKeyMissing:
            return "This phone no longer has the key it was paired with. Pair it again to reconnect."
        case .codeRefused:
            return "The pairing code is wrong, already used, or expired. Codes work once, for five minutes. Create a new one and try again."
        case .grantMismatch:
            return "The computer answered with a different account or different access than the pairing link showed, so nothing was saved. Create a new code on the computer itself."
        case .unknownOutcome:
            return "Connection lost. The action may have completed. Refresh before retrying; this request was not replayed."
        case .unauthorized:
            return "The access token was rejected. Pair this phone again in Settings."
        case .notFound:
            return "The server didn't recognize that request. The desktop app may need an update."
        case .serverError(let code):
            return "The desktop app returned an error (\(code))."
        case .decodingError:
            return "Received an unexpected response from the desktop app."
        case .conflict(let reason), .rejected(let reason):
            return reason
        case .certificateMismatch:
            return "The computer's certificate doesn't match the one this phone was paired with. If you replaced it, scan a new pairing code. Otherwise, someone may be intercepting the connection."
        case .untrustedCertificate:
            return "This phone doesn't trust the computer's certificate. Scan the pairing code to pair with a self-signed certificate."
        case .networkError:
            return "Can't reach the AgentKeeper server. Check the server address and your network connection."
        }
    }

    var isConnectionFailure: Bool {
        if case .networkError = self { return true }
        return false
    }

    /// Trying again can't help until the user pairs again or something changes.
    var needsAttention: Bool {
        switch self {
        case .deviceRevoked, .deviceKeyMissing, .certificateMismatch, .incompatibleProtocol: return true
        default: return false
        }
    }

    static func connection(_ error: Error, pinned: Bool) -> APIError {
        switch (error as? URLError)?.code {
        // Refusing the challenge surfaces as a cancellation.
        case .cancelled where pinned && !Task.isCancelled:
            return .certificateMismatch
        case .serverCertificateUntrusted, .serverCertificateHasUnknownRoot, .serverCertificateHasBadDate, .serverCertificateNotYetValid:
            return .untrustedCertificate
        default:
            return .networkError(error)
        }
    }
}

// The server parses queries with URLSearchParams, which reads `+` as a space,
// and `.urlQueryAllowed` leaves `+`, `&` and `=` raw.
func queryString(_ params: [(String, String?)]) -> String {
    var allowed = CharacterSet.urlQueryAllowed
    allowed.remove(charactersIn: "+&=?#")
    let pairs = params.compactMap { name, value -> String? in
        guard let value, !value.isEmpty else { return nil }
        return "\(name)=\(value.addingPercentEncoding(withAllowedCharacters: allowed) ?? value)"
    }
    return pairs.isEmpty ? "" : "?" + pairs.joined(separator: "&")
}

/// Everything the app asks of one saved computer. It always talks to the
/// computer it was made for, whichever one is selected later.
final class APIClient: @unchecked Sendable {
    let runtime: SavedRuntime
    let access: DeviceAccess

    private enum Transport {
        case http(HTTPTransport)
        case device(DeviceConnection)
    }
    private let transport: Transport

    init(runtime: SavedRuntime, onProblem: @escaping @Sendable (APIError?) -> Void = { _ in }) {
        self.runtime = runtime
        access = runtime.access
        switch runtime.credential {
        case .token(let token):
            transport = .http(HTTPTransport(baseURL: runtime.urls.first ?? "", token: token, fingerprint: runtime.fingerprint))
        case .device(let device):
            transport = .device(DeviceConnection(.init(
                urls: runtime.urls, fingerprint: runtime.fingerprint ?? "", systemTrust: device.systemTrust, deviceID: device.id, keyTag: device.keyTag
            ), onProblem: onProblem))
        }
    }

    /// Ends every connection. The client is of no use afterwards.
    func stop() {
        switch transport {
        case .http(let http): http.stop()
        case .device(let connection): Task { await connection.stop() }
        }
    }

    /// Lets a connection that gave up try again.
    func retry() async {
        if case .device(let connection) = transport { await connection.retry() }
    }

    // MARK: Requests

    private struct Call {
        var http: String
        var path: String
        var device: String
        var params: [String: Any] = [:]
        // What HTTP sends; the path already carries the ids.
        var body: [String: Any]?
        var timeout: TimeInterval = 10
        var changes: Bool { http != "GET" }
    }

    @discardableResult
    private func send(_ call: Call) async throws -> Data {
        switch transport {
        case .http(let http):
            let body = try call.body.map { try JSONSerialization.data(withJSONObject: $0) }
            return try await http.request(call.path, method: call.http, body: body, timeout: call.timeout)
        case .device(let connection):
            let result = try await connection.call(call.device, call.params, timeout: max(call.timeout, 30), changes: call.changes)
            return try JSONSerialization.data(withJSONObject: result, options: .fragmentsAllowed)
        }
    }

    private func fetch<T: Decodable>(_ call: Call, as type: T.Type = T.self) async throws -> T {
        let data = try await send(call)
        do { return try JSONDecoder().decode(type, from: data) } catch { throw APIError.decodingError(error) }
    }

    private func get(_ path: String, _ device: String, _ params: [String: Any] = [:]) -> Call {
        Call(http: "GET", path: path, device: device, params: params)
    }

    /// Whether a token computer can also pair this phone by key.
    func offersDevicePairing() async -> Bool {
        guard case .http(let http) = transport else { return false }
        return (try? await http.health())?.contains("device-pairing") == true
    }

    // MARK: Voice

    func kokoroStatus() async throws -> KokoroStatus {
        try await fetch(get("/api/voice/kokoro", "voice.status"))
    }

    func kokoroAction(_ action: String) async throws -> KokoroStatus {
        try await fetch(Call(http: "POST", path: "/api/voice/kokoro", device: "voice.manage", params: ["action": action], body: ["action": action]))
    }

    /// Audio files to play in order.
    func synthesize(_ text: String) async throws -> [Data] {
        let data = try await send(Call(http: "POST", path: "/api/voice/synthesize", device: "voice.synthesize", params: ["text": text], body: ["text": text], timeout: 100))
        guard case .device = transport else { return [data] }
        struct Speech: Decodable {
            struct Chunk: Decodable { let bytes: Data }
            let chunks: [Chunk]
        }
        return try JSONDecoder().decode(Speech.self, from: data).chunks.map(\.bytes)
    }

    func transcribe(_ pcm: Data) async throws -> String {
        struct Transcript: Decodable { let text: String }
        let data: Data
        switch transport {
        case .http(let http):
            data = try await http.request("/api/voice/transcribe", method: "POST", body: pcm, contentType: "application/octet-stream", timeout: 100)
        case .device:
            data = try await send(Call(http: "POST", path: "", device: "voice.transcribe", params: ["audio": ["$ak": "bytes", "v": pcm.base64EncodedString()]], timeout: 100))
        }
        return try JSONDecoder().decode(Transcript.self, from: data).text
    }

    // MARK: Sessions

    func listSessions() async throws -> [SessionSummary] {
        try await fetch(get("/api/sessions", "sessions.list"))
    }

    func getSession(id: String) async throws -> SessionDetail {
        try await fetch(get("/api/sessions/\(id)", "sessions.get", ["id": id]))
    }

    func previewHandoff(id: String, harness: String, model: String) async throws -> HandoffPreview {
        try await fetch(target(id, ["harnessId": harness, "model": model]))
    }

    func confirmHandoff(id: String, preview: HandoffPreview) async throws {
        try await send(target(id, ["harnessId": preview.harnessId, "model": preview.model, "revision": preview.revision]))
    }

    private func target(_ id: String, _ body: [String: Any]) -> Call {
        Call(http: "POST", path: "/api/sessions/\(id)/target", device: "sessions.target", params: body.merging(["id": id]) { $1 }, body: body)
    }

    func deleteSession(id: String) async throws {
        try await send(Call(http: "DELETE", path: "/api/sessions/\(id)", device: "sessions.delete", params: ["id": id]))
    }

    func getEvents(id: String, limit: Int = 25, before: String? = nil) async throws -> [LiveEvent] {
        var params: [String: Any] = ["id": id, "limit": limit]
        if let before { params["before"] = before }
        return try await fetch(get("/api/sessions/\(id)/events" + queryString([("limit", String(limit)), ("before", before)]), "sessions.transcript", params))
    }

    func newSessionOptions(projectPath: String? = nil) async throws -> NewSessionOptions {
        try await fetch(get("/api/new-session/options" + queryString([("projectPath", projectPath)]), "options.newSession", projectPath.map { ["projectPath": $0] } ?? [:]))
    }

    func createSession(_ body: [String: Any]) async throws -> String {
        try await fetch(Call(http: "POST", path: "/api/sessions", device: "sessions.create", params: body, body: body), as: CreateSessionResponse.self).sessionId
    }

    func listCommands(sessionId: String) async throws -> [SlashCommand] {
        try await fetch(get("/api/sessions/\(sessionId)/commands", "sessions.commands", ["id": sessionId]))
    }

    func sendInput(
        sessionId: String,
        text: String,
        attachments: [AttachmentPayload] = [],
        delivery: InputDelivery = .queue
    ) async throws {
        var body: [String: Any] = ["text": text, "delivery": delivery.rawValue]
        if !attachments.isEmpty { body["attachments"] = attachments.map { $0.asJSON } }
        try await send(Call(http: "POST", path: "/api/sessions/\(sessionId)/input", device: "sessions.input", params: body.merging(["id": sessionId]) { $1 }, body: body))
    }

    func interrupt(sessionId: String) async throws {
        try await send(Call(http: "POST", path: "/api/sessions/\(sessionId)/interrupt", device: "sessions.stop", params: ["id": sessionId]))
    }

    func sessionPlan(sessionId: String) async throws -> SessionPlan {
        try await fetch(get("/api/sessions/\(sessionId)/plan", "sessions.plan", ["id": sessionId]))
    }

    func listInvocables(sessionId: String) async throws -> [Invocable] {
        try await fetch(get("/api/sessions/\(sessionId)/invocables", "sessions.invocables", ["id": sessionId]))
    }

    func listInvocables(projectPath: String?, harnessId: String?) async throws -> [Invocable] {
        let query = [("projectPath", projectPath), ("harnessId", harnessId)]
        var params: [String: Any] = [:]
        for case (let name, let value?) in query where !value.isEmpty { params[name] = value }
        return try await fetch(get("/api/invocables" + queryString(query), "options.invocables", params))
    }

    // MARK: Queue and approvals

    func listQueued(sessionId: String) async throws -> [QueuedMessage] {
        try await fetch(get("/api/sessions/\(sessionId)/queue", "queue.list", ["sessionId": sessionId]))
    }

    func removeQueued(id: String) async throws {
        try await send(Call(http: "DELETE", path: "/api/queue/\(id)", device: "queue.remove", params: ["id": id]))
    }

    func updateQueued(id: String, text: String) async throws {
        try await send(Call(http: "PATCH", path: "/api/queue/\(id)", device: "queue.update", params: ["id": id, "text": text], body: ["text": text]))
    }

    func sendQueuedNow(sessionId: String) async throws {
        try await send(Call(http: "POST", path: "/api/sessions/\(sessionId)/queue/send-now", device: "queue.sendNow", params: ["sessionId": sessionId]))
    }

    func listApprovals(sessionId: String) async throws -> [Approval] {
        try await fetch(get("/api/approvals" + queryString([("sessionId", sessionId)]), "approvals.list", ["sessionId": sessionId]))
    }

    func decideApproval(id: String, optionId: String, message: String?) async throws {
        var body: [String: Any] = ["optionId": optionId]
        if let message, !message.isEmpty { body["message"] = message }
        try await send(Call(http: "POST", path: "/api/approvals/\(id)", device: "approvals.decide", params: body.merging(["id": id]) { $1 }, body: body))
    }

    // MARK: Usage

    func continueAfterUsageLimit(agentLocalId: String) async throws {
        try await send(Call(http: "POST", path: "/api/agents/\(agentLocalId)/usage-limit/continue", device: "usage.continue", params: ["agentId": agentLocalId]))
    }

    /// Clears a usage limit or error without running anything. Takes a session or one of its agents.
    func dismissError(id: String) async throws {
        try await send(Call(http: "POST", path: "/api/sessions/\(id)/dismiss-error", device: "sessions.dismissError", params: ["id": id]))
    }

    func setUsageLimitAutoContinue(agentLocalId: String, enabled: Bool) async throws -> UsageLimitHold {
        try await fetch(Call(
            http: "PUT", path: "/api/agents/\(agentLocalId)/usage-limit/auto-continue",
            device: "usage.setAutoContinue", params: ["agentId": agentLocalId, "enabled": enabled], body: ["enabled": enabled]
        ))
    }

    // `ifStale` answers from cache and refreshes old readings in the background;
    // `force` waits for fresh readings.
    func usageLimits(refresh: String = "ifStale") async throws -> [UsageLimitsEntry] {
        try await fetch(get("/api/usage/limits" + queryString([("refresh", refresh)]), "usage.limits", ["refresh": refresh]))
    }

    func usageSummary(rangeDays: Int, groupBy: String) async throws -> UsageSummary {
        try await fetch(get("/api/usage/summary" + queryString([("rangeDays", String(rangeDays)), ("groupBy", groupBy)]), "usage.summary", ["rangeDays": rangeDays, "groupBy": groupBy]))
    }

    // MARK: Harness updates

    func harnessUpdates() async throws -> HarnessUpdatesSnapshot {
        try await fetch(get("/api/harness-updates", "harnessUpdates.get"))
    }

    // A fresh check runs every harness's `--version` and release lookups.
    func checkHarnessUpdates() async throws -> HarnessUpdatesSnapshot {
        try await fetch(Call(http: "POST", path: "/api/harness-updates/check", device: "harnessUpdates.check", timeout: 60))
    }

    // Returns once the runtime starts the updater; progress arrives as events.
    func startHarnessUpdate(harnessId: String) async throws {
        let id = harnessId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? harnessId
        try await send(Call(http: "POST", path: "/api/harness-updates/\(id)/update", device: "harnessUpdates.run", params: ["harnessId": harnessId]))
    }

    // MARK: Live updates

    // Each stream ends when its connection does. The caller waits, opens a new
    // one, and loads everything again: missed updates are never replayed.

    /// Yields once connected, then whenever the session list may have changed.
    func sessionListChanges() async throws -> AsyncStream<Void> {
        switch transport {
        case .http(let http):
            try await http.health()
            return await http.socket().connectSignals(topic: sessionsListTopic)
        case .device(let connection):
            let events = try await connection.events()
            return AsyncStream(bufferingPolicy: .bufferingNewest(1)) { continuation in
                let task = Task {
                    continuation.yield()
                    for await event in events where Self.listTopics.contains(event.topic) {
                        // Status updates come in bursts; one reload covers them.
                        try? await Task.sleep(nanoseconds: 200_000_000)
                        continuation.yield()
                    }
                    continuation.finish()
                }
                continuation.onTermination = { _ in task.cancel() }
            }
        }
    }

    private static let listTopics: Set<String> = ["session.created", "session.deleted", "session.status", "approvals.changed"]

    func harnessUpdateChanges() async throws -> AsyncStream<HarnessUpdatesSnapshot> {
        switch transport {
        case .http(let http):
            return await http.socket().connectHarnessUpdates()
        case .device(let connection):
            let events = try await connection.events()
            let current = try await harnessUpdates()
            return AsyncStream { continuation in
                let task = Task {
                    continuation.yield(current)
                    for await event in events where event.topic == "harnessUpdates.state" {
                        if let snapshot = decodePayload(HarnessUpdatesSnapshot.self, event.payload) { continuation.yield(snapshot) }
                    }
                    continuation.finish()
                }
                continuation.onTermination = { _ in task.cancel() }
            }
        }
    }

    func sessionStream(id: String) async throws -> AsyncStream<SessionStreamItem> {
        switch transport {
        case .http(let http):
            try await http.health()
            return await http.socket().connect(sessionId: id)
        case .device(let connection):
            let events = try await connection.events(sessionID: id)
            return AsyncStream { continuation in
                let task = Task {
                    continuation.yield(.connected)
                    for await event in events {
                        for item in SessionStreamItem.from(event, sessionID: id) { continuation.yield(item) }
                    }
                    continuation.finish()
                }
                continuation.onTermination = { _ in task.cancel() }
            }
        }
    }
}

func decodePayload<T: Decodable>(_ type: T.Type, _ payload: [String: Any]) -> T? {
    guard let data = try? JSONSerialization.data(withJSONObject: payload) else { return nil }
    return try? JSONDecoder().decode(type, from: data)
}

extension SessionStreamItem {
    /// A runtime event as the conversation view knows it, or nothing if it is
    /// about something else.
    static func from(_ event: DeviceSocket.Event, sessionID: String) -> [SessionStreamItem] {
        let payload = event.payload
        let about = payload["sessionId"] as? String ?? payload["sessionLocalId"] as? String
        if event.topic != "plans.updated", about != sessionID { return [] }
        switch event.topic {
        case "session.event":
            guard payload["subagentProse"] as? Bool != true, let message = payload["message"] as? [String: Any],
                  let type = message["type"] as? String, type == "user" || type == "assistant" else { return [] }
            var items: [SessionStreamItem] = []
            if let live = decodePayload(LiveEvent.self, payload) { items.append(.event(live)) }
            if let label = payload["activityLabel"] as? String {
                items.append(.activity(LiveActivity(sessionId: sessionID, agentLocalId: payload["agentLocalId"] as? String, label: label)))
            }
            // A to-do list lives in the transcript, so no plan event announces it.
            let blocks = (message["message"] as? [String: Any])?["content"] as? [[String: Any]] ?? []
            if blocks.contains(where: { $0["name"] as? String == "TodoWrite" }) { items.append(.plan) }
            return items
        case "session.queue":
            return decodePayload(QueueUpdate.self, payload).map { [.queue($0)] } ?? []
        case "session.status":
            let agent = payload["agentLocalId"] as? String
            var items: [SessionStreamItem] = []
            if payload["status"] is String || payload["title"] is String || payload["target"] is [String: Any] {
                items.append(.status(StatusUpdate(
                    targetChanged: payload["target"] is [String: Any], sessionId: sessionID, agentLocalId: agent,
                    status: payload["status"] as? String, error: payload["error"] as? String, title: payload["title"] as? String
                )))
            }
            // Present and null means the hold was released.
            if let agent, let hold = payload["usageLimit"] {
                items.append(.usageLimit(UsageLimitUpdate(
                    sessionId: sessionID, agentLocalId: agent, hold: (hold as? [String: Any]).flatMap { decodePayload(UsageLimitHold.self, $0) }
                )))
            }
            return items
        case "approvals.changed":
            return [.approvals]
        case "plans.updated", "plans.progress":
            return [.plan]
        default:
            return []
        }
    }
}

/// The system would refuse plain HTTP to public names, but that rule also refuses the
/// certificates runtimes use, so Info.plist turns it off and this takes its place.
enum RemoteAddress {
    static func isAllowed(_ url: URL) -> Bool {
        if url.scheme?.lowercased() == "https" { return true }
        guard url.scheme?.lowercased() == "http", var host = url.host?.lowercased(), !host.isEmpty else { return false }
        if host.hasSuffix(".") { host.removeLast() }
        return host.contains(":") || !host.contains(".") || host.hasSuffix(".local") || isIPv4(host)
    }

    private static func isIPv4(_ host: String) -> Bool {
        var address = in_addr()
        return inet_pton(AF_INET, host, &address) == 1
    }
}

/// The HTTP API a phone paired with an access token uses.
final class HTTPTransport: @unchecked Sendable {
    private let baseURL: String
    private let token: String
    private let pinned: Bool
    private let session: URLSession

    init(baseURL: String, token: String, fingerprint: String?) {
        self.baseURL = baseURL
        self.token = token
        pinned = fingerprint != nil
        session = RemoteSession(fingerprint: fingerprint).session
    }

    // Lets requests in flight finish, then releases the session's delegate.
    func stop() { session.finishTasksAndInvalidate() }

    func socket() -> WebSocketClient { WebSocketClient(session: session, baseURL: baseURL, token: token) }

    /// Tries a token before it is saved.
    static func check(_ offer: (baseURL: String, token: String, fingerprint: String?)) async throws {
        let transport = HTTPTransport(baseURL: offer.baseURL, token: offer.token, fingerprint: offer.fingerprint)
        defer { transport.stop() }
        try await transport.health()
    }

    /// Checks compatibility and returns what the server says it can do.
    @discardableResult
    func health() async throws -> [String] {
        struct Health: Decodable { let protocolVersion: Int?; let capabilities: [String]? }
        let data = try await request("/api/health")
        let health = try? JSONDecoder().decode(Health.self, from: data)
        guard let health, health.protocolVersion == 1, let capabilities = health.capabilities,
              capabilities.contains("authoritative-refresh") else { throw APIError.incompatibleProtocol }
        return capabilities
    }

    func request(_ path: String, method: String = "GET", body: Data? = nil, contentType: String = "application/json", timeout: TimeInterval = 10) async throws -> Data {
        if method != "GET" { _ = try await health() }
        let fullURL = baseURL + path
        guard let url = URL(string: fullURL) else {
            print("[Companion] request: bad URL \(fullURL)")
            throw APIError.serverError(0)
        }
        guard RemoteAddress.isAllowed(url) else { throw APIError.rejected("This address needs https.") }
        var req = URLRequest(url: url, timeoutInterval: timeout)
        req.httpMethod = method
        req.setValue("1", forHTTPHeaderField: "X-AgentKeeper-Protocol")
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        if let body { req.httpBody = body; req.setValue(contentType, forHTTPHeaderField: "Content-Type") }
        print("[Companion] -> \(method) \(fullURL)")
        do {
            let (data, resp) = try await session.data(for: req)
            let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
            let preview = path.hasPrefix("/api/voice/") ? "[voice]" : String(data: data.prefix(200), encoding: .utf8) ?? "<\(data.count) bytes>"
            print("[Companion] <- \(code) \(method) \(path) bytes=\(data.count) body=\(preview)")
            if code == 426 { throw APIError.incompatibleProtocol }
            if code == 401 { throw APIError.unauthorized }
            if code == 404 { throw APIError.notFound }
            if code == 400 || code == 403, let reason = (try? JSONDecoder().decode(ServerError.self, from: data))?.error {
                throw APIError.rejected(reason)
            }
            if code == 409 {
                let reason = (try? JSONDecoder().decode(ServerError.self, from: data))?.error
                throw APIError.conflict(reason ?? "The desktop app rejected the change.")
            }
            if method != "GET", code >= 500 { throw APIError.unknownOutcome }
            if code < 200 || code >= 300 { throw APIError.serverError(code) }
            return data
        } catch let e as APIError { throw e }
        catch {
            print("[Companion] xx \(method) \(path) network error: \(error.localizedDescription)")
            let connection = APIError.connection(error, pinned: pinned)
            if method != "GET", connection.isConnectionFailure { throw APIError.unknownOutcome }
            throw connection
        }
    }
}

struct KokoroStatus: Decodable {
    let state: String
    let busy: Bool
    let message: String?
    let phase: String?
    let progress: String?
    let elapsedSeconds: Int?
    var stageLabel: String {
        switch phase {
        case "checking": return "Checking Docker"
        case "pulling": return "Downloading Kokoro image"
        case "creating": return "Creating container"
        case "starting": return "Starting container"
        case "waiting": return "Waiting for speech engine"
        case "stopping": return "Stopping container"
        default: return state.capitalized
        }
    }
}
