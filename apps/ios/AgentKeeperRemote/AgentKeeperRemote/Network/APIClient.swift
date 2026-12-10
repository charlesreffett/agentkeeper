import Foundation

enum APIError: LocalizedError {
    case unauthorized, notFound, serverError(Int), decodingError(Error), networkError(Error)
    // The request lost a race with the desktop, e.g. a queued message was
    // delivered before the edit or delete arrived. Carries the server's reason.
    case conflict(String)
    // The desktop refused the request as invalid and said why.
    case rejected(String)

    var errorDescription: String? {
        switch self {
        case .unauthorized:
            return "The secret key was rejected. Check it in Settings."
        case .notFound:
            return "The server didn't recognize that request. The desktop app may need an update."
        case .serverError(let code):
            return "The desktop app returned an error (\(code))."
        case .decodingError:
            return "Received an unexpected response from the desktop app."
        case .conflict(let reason), .rejected(let reason):
            return reason
        case .networkError:
            return "Can't reach the AgentKeeper server. Check the server address and your network connection."
        }
    }

    var isConnectionFailure: Bool {
        if case .networkError = self { return true }
        return false
    }
}

actor APIClient {
    private let config: AppConfig
    private let session = URLSession.shared

    init(config: AppConfig) { self.config = config }

    private func request(_ path: String, method: String = "GET", body: Data? = nil) async throws -> Data {
        let fullURL = await config.baseURL + path
        guard let url = URL(string: fullURL) else {
            print("[Companion] request: bad URL \(fullURL)")
            throw APIError.serverError(0)
        }
        var req = URLRequest(url: url, timeoutInterval: 10)
        req.httpMethod = method
        req.setValue("Bearer \(await config.secretKey)", forHTTPHeaderField: "Authorization")
        if let body { req.httpBody = body; req.setValue("application/json", forHTTPHeaderField: "Content-Type") }
        print("[Companion] -> \(method) \(fullURL)")
        do {
            let (data, resp) = try await session.data(for: req)
            let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
            let preview = String(data: data.prefix(200), encoding: .utf8) ?? "<\(data.count) bytes>"
            print("[Companion] <- \(code) \(method) \(path) bytes=\(data.count) body=\(preview)")
            if code == 401 { throw APIError.unauthorized }
            if code == 404 { throw APIError.notFound }
            if code == 400, let reason = (try? JSONDecoder().decode(ServerError.self, from: data))?.error {
                throw APIError.rejected(reason)
            }
            if code == 409 {
                let reason = (try? JSONDecoder().decode(ServerError.self, from: data))?.error
                throw APIError.conflict(reason ?? "The desktop app rejected the change.")
            }
            if code < 200 || code >= 300 { throw APIError.serverError(code) }
            return data
        } catch let e as APIError { throw e }
        catch {
            print("[Companion] xx \(method) \(path) network error: \(error.localizedDescription)")
            throw APIError.networkError(error)
        }
    }

    func health() async throws -> Bool {
        _ = try await request("/api/health")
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
        var path = "/api/new-session/options"
        if let projectPath {
            let encoded = projectPath.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? projectPath
            path += "?projectPath=\(encoded)"
        }
        let data = try await request(path)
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

    func sendInput(sessionId: String, text: String, attachments: [AttachmentPayload] = []) async throws {
        var payload: [String: Any] = ["text": text]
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
}
