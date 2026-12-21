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

    var errorDescription: String? {
        switch self {
        case .incompatibleProtocol:
            return "This desktop uses an incompatible protocol. Update AgentKeeper on both devices."
        case .unknownOutcome:
            return "Connection lost. The action may have completed. Refresh the desktop state before retrying; this request was not replayed."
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
            return "The desktop's certificate doesn't match the one this phone was paired with. If you replaced it, scan a new pairing code. Otherwise, someone may be intercepting the connection."
        case .untrustedCertificate:
            return "This phone doesn't trust the desktop's certificate. Scan the pairing code to pair with a self-signed certificate."
        case .networkError:
            return "Can't reach the AgentKeeper server. Check the server address and your network connection."
        }
    }

    var isConnectionFailure: Bool {
        if case .networkError = self { return true }
        return false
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

actor APIClient {
    private let config: AppConfig

    init(config: AppConfig) { self.config = config }

    /// Tries a pairing without touching the saved one.
    static func check(baseURL: String, token: String, fingerprint: String?) async throws {
        guard let url = URL(string: baseURL + "/api/health") else { throw APIError.rejected("The address is not valid.") }
        var req = URLRequest(url: url, timeoutInterval: 10)
        req.setValue("1", forHTTPHeaderField: "X-AgentKeeper-Protocol")
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        let response: (Data, URLResponse)
        do {
            response = try await RemoteSession.withTemporarySession(fingerprint: fingerprint) { session in
                try await session.data(for: req)
            }
        } catch {
            throw connectionError(error, pinned: fingerprint != nil)
        }
        let code = (response.1 as? HTTPURLResponse)?.statusCode ?? 0
        if code == 426 { throw APIError.incompatibleProtocol }
        if code == 401 { throw APIError.unauthorized }
        if code != 200 { throw APIError.serverError(code) }
        struct Health: Decodable { let protocolVersion: Int? }
        guard (try? JSONDecoder().decode(Health.self, from: response.0))?.protocolVersion == 1 else { throw APIError.incompatibleProtocol }
    }

    private static func connectionError(_ error: Error, pinned: Bool) -> APIError {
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

    func kokoroStatus() async throws -> KokoroStatus {
        try JSONDecoder().decode(KokoroStatus.self, from: await request("/api/voice/kokoro"))
    }
    func kokoroAction(_ action: String) async throws -> KokoroStatus {
        try JSONDecoder().decode(KokoroStatus.self, from: await request("/api/voice/kokoro",
            method: "POST", body: JSONEncoder().encode(["action": action])))
    }
    func synthesize(_ text:String) async throws -> Data {
        try await request("/api/voice/synthesize",method:"POST",body:JSONEncoder().encode(["text":text]),timeout:100)
    }
    func transcribe(_ pcm:Data) async throws -> String {
        struct Transcript:Decodable {let text:String}
        let data = try await request("/api/voice/transcribe",method:"POST",body:pcm,timeout:100)
        return try JSONDecoder().decode(Transcript.self,from:data).text
    }

    private func request(_ path: String, method: String = "GET", body: Data? = nil, timeout: TimeInterval = 10) async throws -> Data {
        if method != "GET" { _ = try await health() }
        let fullURL = await config.baseURL + path
        guard let url = URL(string: fullURL) else {
            print("[Companion] request: bad URL \(fullURL)")
            throw APIError.serverError(0)
        }
        var req = URLRequest(url: url, timeoutInterval: timeout)
        req.httpMethod = method
        req.setValue("1", forHTTPHeaderField: "X-AgentKeeper-Protocol")
        req.setValue("Bearer \(await config.secretKey)", forHTTPHeaderField: "Authorization")
        if let body { req.httpBody = body; req.setValue(path.hasSuffix("/transcribe") ? "application/octet-stream" : "application/json", forHTTPHeaderField: "Content-Type") }
        print("[Companion] -> \(method) \(fullURL)")
        do {
            let (data, resp) = try await RemoteSession.shared.data(for: req)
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
            let connection = APIClient.connectionError(error, pinned: await config.fingerprint != nil)
            if method != "GET", connection.isConnectionFailure { throw APIError.unknownOutcome }
            throw connection
        }
    }

    func health() async throws -> Bool {
        struct Health: Decodable { let protocolVersion: Int?; let capabilities: [String]? }
        let health = try JSONDecoder().decode(Health.self, from: await request("/api/health"))
        guard health.protocolVersion == 1, health.capabilities?.contains("authoritative-refresh") == true else { throw APIError.incompatibleProtocol }
        return true
    }

    func listSessions() async throws -> [SessionSummary] {
        let data = try await request("/api/sessions")
        return try JSONDecoder().decode([SessionSummary].self, from: data)
    }

    func getSession(id: String) async throws -> SessionDetail {
        let data = try await request("/api/sessions/\(id)")
        return try JSONDecoder().decode(SessionDetail.self, from: data)
    }

    func previewHandoff(id: String, harness: String, model: String) async throws -> HandoffPreview {
        let body = try JSONEncoder().encode(["harnessId": harness, "model": model])
        let data = try await request("/api/sessions/\(id)/target", method: "POST", body: body)
        return try JSONDecoder().decode(HandoffPreview.self, from: data)
    }

    func confirmHandoff(id: String, preview: HandoffPreview) async throws {
        let body = try JSONEncoder().encode(["harnessId": preview.harnessId, "model": preview.model, "revision": preview.revision])
        _ = try await request("/api/sessions/\(id)/target", method: "POST", body: body)
    }

    func deleteSession(id: String) async throws {
        _ = try await request("/api/sessions/\(id)", method: "DELETE")
    }

    func getEvents(id: String, limit: Int = 25, before: String? = nil) async throws -> [LiveEvent] {
        var path = "/api/sessions/\(id)/events?limit=\(limit)"
        if let before { path += "&before=\(before)" }
        let data = try await request(path)
        do {
            let events = try JSONDecoder().decode([LiveEvent].self, from: data)
            print("[Companion] getEvents: decoded \(events.count) events for session \(id) limit=\(limit) before=\(before ?? "none")")
            return events
        } catch {
            print("[Companion] getEvents: decode FAILED for session \(id): \(error)")
            throw APIError.decodingError(error)
        }
    }

    func newSessionOptions(projectPath: String? = nil) async throws -> NewSessionOptions {
        let data = try await request("/api/new-session/options" + queryString([("projectPath", projectPath)]))
        return try JSONDecoder().decode(NewSessionOptions.self, from: data)
    }

    func createSession(_ body: [String: Any]) async throws -> String {
        let data = try JSONSerialization.data(withJSONObject: body)
        let resp = try await request("/api/sessions", method: "POST", body: data)
        return try JSONDecoder().decode(CreateSessionResponse.self, from: resp).sessionId
    }

    func listCommands(sessionId: String) async throws -> [SlashCommand] {
        let data = try await request("/api/sessions/\(sessionId)/commands")
        return try JSONDecoder().decode([SlashCommand].self, from: data)
    }

    func sendInput(
        sessionId: String,
        text: String,
        attachments: [AttachmentPayload] = [],
        delivery: InputDelivery = .queue
    ) async throws {
        var payload: [String: Any] = ["text": text, "delivery": delivery.rawValue]
        if !attachments.isEmpty {
            payload["attachments"] = attachments.map { $0.asJSON }
        }
        let body = try JSONSerialization.data(withJSONObject: payload)
        _ = try await request("/api/sessions/\(sessionId)/input", method: "POST", body: body)
    }

    func interrupt(sessionId: String) async throws {
        _ = try await request("/api/sessions/\(sessionId)/interrupt", method: "POST")
    }

    func listQueued(sessionId: String) async throws -> [QueuedMessage] {
        let data = try await request("/api/sessions/\(sessionId)/queue")
        return try JSONDecoder().decode([QueuedMessage].self, from: data)
    }

    func removeQueued(id: String) async throws {
        _ = try await request("/api/queue/\(id)", method: "DELETE")
    }

    func updateQueued(id: String, text: String) async throws {
        let body = try JSONSerialization.data(withJSONObject: ["text": text])
        _ = try await request("/api/queue/\(id)", method: "PATCH", body: body)
    }

    func sendQueuedNow(sessionId: String) async throws {
        _ = try await request("/api/sessions/\(sessionId)/queue/send-now", method: "POST")
    }

    func continueAfterUsageLimit(agentLocalId: String) async throws {
        _ = try await request("/api/agents/\(agentLocalId)/usage-limit/continue", method: "POST")
    }

    func setUsageLimitAutoContinue(agentLocalId: String, enabled: Bool) async throws -> UsageLimitHold {
        let body = try JSONSerialization.data(withJSONObject: ["enabled": enabled])
        let data = try await request("/api/agents/\(agentLocalId)/usage-limit/auto-continue", method: "PUT", body: body)
        return try JSONDecoder().decode(UsageLimitHold.self, from: data)
    }

    func listApprovals(sessionId: String) async throws -> [Approval] {
        let data = try await request("/api/approvals" + queryString([("sessionId", sessionId)]))
        return try JSONDecoder().decode([Approval].self, from: data)
    }

    func decideApproval(id: String, optionId: String, message: String?) async throws {
        var body: [String: Any] = ["optionId": optionId]
        if let message, !message.isEmpty { body["message"] = message }
        _ = try await request("/api/approvals/\(id)", method: "POST", body: try JSONSerialization.data(withJSONObject: body))
    }

    func listInvocables(sessionId: String) async throws -> [Invocable] {
        let data = try await request("/api/sessions/\(sessionId)/invocables")
        return try JSONDecoder().decode([Invocable].self, from: data)
    }

    func listInvocables(projectPath: String?, harnessId: String?) async throws -> [Invocable] {
        let query = queryString([("projectPath", projectPath), ("harnessId", harnessId)])
        let data = try await request("/api/invocables" + query)
        return try JSONDecoder().decode([Invocable].self, from: data)
    }

    // `ifStale` answers from cache and refreshes old readings in the background;
    // `force` waits for fresh readings.
    func usageLimits(refresh: String = "ifStale") async throws -> [UsageLimitsEntry] {
        let data = try await request("/api/usage/limits" + queryString([("refresh", refresh)]))
        return try JSONDecoder().decode([UsageLimitsEntry].self, from: data)
    }

    func usageSummary(rangeDays: Int, groupBy: String) async throws -> UsageSummary {
        let data = try await request("/api/usage/summary" + queryString([("rangeDays", String(rangeDays)), ("groupBy", groupBy)]))
        return try JSONDecoder().decode(UsageSummary.self, from: data)
    }

    func harnessUpdates() async throws -> HarnessUpdatesSnapshot {
        let data = try await request("/api/harness-updates")
        return try JSONDecoder().decode(HarnessUpdatesSnapshot.self, from: data)
    }

    // A fresh check runs every harness's `--version` and release lookups.
    func checkHarnessUpdates() async throws -> HarnessUpdatesSnapshot {
        let data = try await request("/api/harness-updates/check", method: "POST", timeout: 60)
        return try JSONDecoder().decode(HarnessUpdatesSnapshot.self, from: data)
    }

    // Returns once the desktop starts the updater; progress arrives over the socket.
    func startHarnessUpdate(harnessId: String) async throws {
        let id = harnessId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? harnessId
        _ = try await request("/api/harness-updates/\(id)/update", method: "POST")
    }

    func sessionPlan(sessionId: String) async throws -> SessionPlan {
        let data = try await request("/api/sessions/\(sessionId)/plan")
        return try JSONDecoder().decode(SessionPlan.self, from: data)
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
