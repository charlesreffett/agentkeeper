import Foundation
import Security

/// One WebSocket to a runtime's `/device`, speaking JSON-RPC. It never
/// reconnects: once closed, it stays closed.
final class DeviceSocket: NSObject, URLSessionWebSocketDelegate, @unchecked Sendable {
    enum Ending { case revoked, lost }

    struct Event {
        let topic: String
        let payload: [String: Any]
    }

    var onEvent: (@Sendable (Event) -> Void)?
    var onEnd: (@Sendable (Ending) -> Void)?

    private static let openTimeout: TimeInterval = 8
    // Transcripts and their images arrive in one message; the default is 1 MB.
    private static let largestMessage = 64 * 1024 * 1024

    private let fingerprint: String
    private let systemTrust: Bool
    private let lock = NSLock()
    private var session: URLSession?
    private var task: URLSessionWebSocketTask?
    private var opening: CheckedContinuation<Void, Error>?
    private var pending: [Int: CheckedContinuation<Any, Error>] = [:]
    private var lastID = 0
    private var served: String?
    private var ended = false
    private var heartbeat: Task<Void, Never>?

    private init(fingerprint: String, systemTrust: Bool) {
        self.fingerprint = fingerprint
        self.systemTrust = systemTrust
    }

    static func open(_ address: String, fingerprint: String, systemTrust: Bool) async throws -> DeviceSocket {
        var parts = URLComponents(string: address)
        guard parts?.scheme == "https" else { throw APIError.rejected("This runtime's address isn't secure.") }
        parts?.scheme = "wss"
        parts?.path = "/device"
        guard let url = parts?.url else { throw APIError.rejected("The address is not valid.") }
        let socket = DeviceSocket(fingerprint: fingerprint, systemTrust: systemTrust)
        try await socket.start(url)
        return socket
    }

    var isOpen: Bool { lock.withLock { !ended } }

    private func start(_ url: URL) async throws {
        // A session of its own, so no other connection's trust decision is reused.
        let session = URLSession(configuration: .ephemeral, delegate: self, delegateQueue: nil)
        let task = session.webSocketTask(with: url)
        task.maximumMessageSize = Self.largestMessage
        lock.withLock { self.session = session; self.task = task }
        let timer = Task { [weak self] in
            try? await Task.sleep(nanoseconds: UInt64(Self.openTimeout * 1_000_000_000))
            guard !Task.isCancelled else { return }
            self?.finishOpening(APIError.networkError(URLError(.timedOut)))
        }
        defer { timer.cancel() }
        try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
                lock.withLock { opening = continuation }
                task.resume()
            }
        } onCancel: {
            self.finishOpening(CancellationError())
        }
        heartbeat = Task { [weak self] in await Self.beat(task) { [weak self] in self?.end(.lost) } }
        receive(task)
    }

    private func finishOpening(_ error: Error?) {
        let waiting = lock.withLock { () -> CheckedContinuation<Void, Error>? in
            defer { opening = nil }
            return opening
        }
        guard let waiting else { return }
        if let error {
            end(.lost)
            waiting.resume(throwing: error)
        } else {
            waiting.resume()
        }
    }

    func close() { end(.lost) }

    private func end(_ ending: Ending) {
        let (calls, first) = lock.withLock { () -> ([CheckedContinuation<Any, Error>], Bool) in
            defer { pending = [:] }
            let first = !ended
            ended = true
            return (Array(pending.values), first)
        }
        guard first else { return }
        heartbeat?.cancel()
        task?.cancel(with: .goingAway, reason: nil)
        session?.invalidateAndCancel()
        for call in calls { call.resume(throwing: ending == .revoked ? APIError.deviceRevoked : APIError.networkError(URLError(.networkConnectionLost))) }
        onEnd?(ending)
    }

    // MARK: Calls

    /// The result with tags resolved, or NSNull for a method that returns nothing.
    func call(_ method: String, _ params: [String: Any] = [:], timeout: TimeInterval = 30) async throws -> Any {
        let id = lock.withLock { () -> Int in lastID += 1; return lastID }
        let text = try Self.encode(["jsonrpc": "2.0", "id": id, "method": method, "params": params])
        let timer = Task { [weak self] in
            try? await Task.sleep(nanoseconds: UInt64(timeout * 1_000_000_000))
            guard !Task.isCancelled else { return }
            self?.abandon(id, APIError.networkError(URLError(.timedOut)))
        }
        defer { timer.cancel() }
        return try await withTaskCancellationHandler {
            try Task.checkCancellation()
            return try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Any, Error>) in
                let open = lock.withLock { () -> Bool in
                    if ended { return false }
                    pending[id] = continuation
                    return true
                }
                guard open else {
                    continuation.resume(throwing: APIError.networkError(URLError(.networkConnectionLost)))
                    return
                }
                send(text)
            }
        } onCancel: {
            self.abandon(id, CancellationError())
        }
    }

    private func send(_ text: String) {
        task?.send(.string(text)) { [weak self] error in if error != nil { self?.closedByPeer() } }
    }

    private func abandon(_ id: Int, _ error: Error) {
        guard settle(id, .failure(error)) else { return }
        if let text = try? Self.encode(["jsonrpc": "2.0", "method": "$/cancelRequest", "params": ["id": id]]) { send(text) }
    }

    @discardableResult
    private func settle(_ id: Int, _ result: Result<Any, Error>) -> Bool {
        guard let waiting = lock.withLock({ pending.removeValue(forKey: id) }) else { return false }
        waiting.resume(with: result)
        return true
    }

    private static func encode(_ message: [String: Any]) throws -> String {
        guard JSONSerialization.isValidJSONObject(message) else { throw APIError.rejected("The request could not be encoded.") }
        return String(decoding: try JSONSerialization.data(withJSONObject: message), as: UTF8.self)
    }

    // MARK: Messages

    private func receive(_ task: URLSessionWebSocketTask) {
        task.receive { [weak self] result in
            guard let self else { return }
            switch result {
            case .success(let message):
                if case .string(let text) = message { self.handle(text) }
                self.receive(task)
            case .failure:
                self.closedByPeer()
            }
        }
    }

    private func handle(_ text: String) {
        guard let message = try? JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any] else { return }
        if message["method"] as? String == "events.event" {
            guard let params = message["params"] as? [String: Any], let topic = params["topic"] as? String else { return }
            onEvent?(Event(topic: topic, payload: params["payload"].flatMap(DeviceProtocol.untagged) as? [String: Any] ?? [:]))
            return
        }
        guard let id = message["id"] as? Int else { return }
        if let error = message["error"] as? [String: Any] {
            settle(id, .failure(DeviceRPCError(
                code: error["code"] as? Int ?? 0,
                message: displayable(error["message"] as? String ?? ""),
                status: (error["data"] as? [String: Any])?["status"] as? Int
            )))
        } else {
            settle(id, .success(message["result"].flatMap(DeviceProtocol.untagged) ?? NSNull()))
        }
    }

    // The failed read can be reported before the close frame's code is.
    private func closedByPeer() {
        DispatchQueue.global().asyncAfter(deadline: .now() + 0.3) { [weak self] in
            guard let self else { return }
            self.end(self.task?.closeCode.rawValue == DeviceSocket.revokedCode ? .revoked : .lost)
        }
    }

    private static let revokedCode = 4403

    private static func beat(_ task: URLSessionWebSocketTask, failed: @escaping @Sendable () -> Void) async {
        while !Task.isCancelled {
            do { try await Task.sleep(nanoseconds: 15_000_000_000) } catch { return }
            let watchdog = Task {
                do { try await Task.sleep(nanoseconds: 10_000_000_000) } catch { return }
                failed()
            }
            let alive = await withCheckedContinuation { continuation in
                task.sendPing { continuation.resume(returning: $0 == nil) }
            }
            watchdog.cancel()
            if !alive { failed(); return }
        }
    }

    // MARK: Opening

    func urlSession(_ session: URLSession, webSocketTask: URLSessionWebSocketTask, didOpenWithProtocol protocol: String?) {
        // Without a certificate to name, nothing could be signed.
        let bound = lock.withLock { served != nil }
        finishOpening(bound ? nil : APIError.certificateMismatch)
    }

    func urlSession(_ session: URLSession, webSocketTask: URLSessionWebSocketTask, didCloseWith closeCode: URLSessionWebSocketTask.CloseCode, reason: Data?) {
        end(closeCode.rawValue == Self.revokedCode ? .revoked : .lost)
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        finishOpening(openingError(task, error))
        closedByPeer()
    }

    // A redirect would carry the handshake somewhere the link never named.
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest) async -> URLRequest? {
        nil
    }

    private func openingError(_ task: URLSessionTask, _ error: Error?) -> APIError {
        if !systemTrust, let served = lock.withLock({ served }), served != fingerprint { return .certificateMismatch }
        switch (task.response as? HTTPURLResponse)?.statusCode {
        case 429: return .rejected("Too many connection attempts. Wait a minute, then try again.")
        case .some(let status) where status != 101: return .incompatibleProtocol
        default: break
        }
        return .connection(error ?? URLError(.networkConnectionLost), pinned: false)
    }

    func urlSession(
        _ session: URLSession,
        didReceive challenge: URLAuthenticationChallenge,
        completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void
    ) {
        guard challenge.protectionSpace.authenticationMethod == NSURLAuthenticationMethodServerTrust,
              let trust = challenge.protectionSpace.serverTrust, let leaf = leafFingerprint(trust) else {
            completionHandler(.cancelAuthenticationChallenge, nil)
            return
        }
        lock.withLock { served = leaf }
        if systemTrust {
            completionHandler(.performDefaultHandling, nil)
        } else if leaf == fingerprint {
            completionHandler(.useCredential, URLCredential(trust: trust))
        } else {
            completionHandler(.cancelAuthenticationChallenge, nil)
        }
    }

    // MARK: Signing in

    private func challenge() async throws -> DeviceProtocol.Binding {
        let clientNonce = try DeviceProtocol.newNonce()
        let answer: [String: Any]?
        do {
            answer = try await handshake("device.hello", ["nonce": clientNonce, "protocol": DeviceProtocol.version]) as? [String: Any]
        } catch is DeviceRPCError {
            throw APIError.incompatibleProtocol
        }
        guard answer?["protocol"] as? Int == DeviceProtocol.version, let serverNonce = answer?["nonce"] as? String,
              DeviceProtocol.isNonce(serverNonce), let served = lock.withLock({ served }) else { throw APIError.incompatibleProtocol }
        return DeviceProtocol.Binding(fingerprint: served, serverNonce: serverNonce, clientNonce: clientNonce)
    }

    private func handshake(_ method: String, _ params: [String: Any]) async throws -> Any {
        do {
            return try await call(method, params, timeout: 15)
        } catch let error as DeviceRPCError where error.code == DeviceRPCError.protocolMismatch || error.code == DeviceRPCError.methodNotFound {
            throw APIError.incompatibleProtocol
        }
    }

    func authenticate(deviceID: String, key: DeviceKey) async throws -> DeviceWelcome {
        let binding = try await challenge()
        let signature = try key.sign(DeviceProtocol.authText(binding, deviceID: deviceID))
        do {
            return try welcome(try await handshake("device.authenticate", ["deviceId": deviceID, "signature": signature]))
        } catch let error as DeviceRPCError {
            throw error.code == DeviceRPCError.unauthenticated ? APIError.deviceRevoked : error.apiError
        }
    }

    func pair(_ offer: DeviceOffer, name: String, key: DeviceKey) async throws -> DeviceWelcome {
        let binding = try await challenge()
        let publicKey = try key.publicKey()
        let text = DeviceProtocol.pairText(binding, codeID: offer.codeID, publicKey: publicKey)
        do {
            return try welcome(try await handshake("device.pair", [
                "codeId": offer.codeID, "name": name, "publicKey": publicKey,
                "proof": DeviceProtocol.proof(secret: offer.secret, text: text), "signature": try key.sign(text),
            ]))
        } catch let error as DeviceRPCError {
            throw error.code == DeviceRPCError.unauthenticated && error.status == nil ? APIError.codeRefused : error.apiError
        } catch let error as APIError where error.isConnectionFailure {
            // The code may be spent, so trying it again would only confuse.
            throw APIError.rejected("The connection dropped while pairing. Create a new code and try again.")
        }
    }

    private func welcome(_ result: Any) throws -> DeviceWelcome {
        guard let data = try? JSONSerialization.data(withJSONObject: result, options: .fragmentsAllowed),
              let welcome = try? JSONDecoder().decode(DeviceWelcome.self, from: data) else { throw APIError.incompatibleProtocol }
        return welcome
    }
}

struct DeviceRPCError: Error {
    static let unauthenticated = -32001
    static let protocolMismatch = -32004
    static let methodNotFound = -32601

    let code: Int
    let message: String
    let status: Int?

    var apiError: APIError {
        if code == Self.methodNotFound { return .notFound }
        switch status {
        case 409: return .conflict(message)
        case .some(400..<500), 503: return .rejected(message)
        default: return message.isEmpty ? .serverError(status ?? 0) : .rejected(message)
        }
    }
}
