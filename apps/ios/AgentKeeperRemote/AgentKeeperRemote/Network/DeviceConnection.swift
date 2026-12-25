import Foundation

/// The live connection to one runtime this phone is paired with. Opens when
/// something needs it and shares one socket between every view.
actor DeviceConnection {
    struct Target {
        let urls: [String]
        let fingerprint: String
        let systemTrust: Bool
        let deviceID: String
        let keyTag: String
    }

    // Everything the app shows. The runtime has no replay, so views reload
    // when a new stream starts.
    private static let topics = [
        "session.created", "session.deleted", "session.event", "session.status", "session.queue",
        "approvals.changed", "plans.updated", "plans.progress", "harnessUpdates.state",
    ]

    private struct Listener {
        let sessionID: String?
        let continuation: AsyncStream<DeviceSocket.Event>.Continuation
    }

    private let target: Target
    private let onProblem: @Sendable (APIError?) -> Void
    private var live: DeviceSocket?
    private var connecting: Task<DeviceSocket, Error>?
    private var listeners: [UUID: Listener] = [:]
    // Connecting again can't help until the user does something.
    private var blocked: APIError?
    private var stopped = false
    private var lastGoodURL: String?

    init(_ target: Target, onProblem: @escaping @Sendable (APIError?) -> Void) {
        self.target = target
        self.onProblem = onProblem
    }

    func call(_ method: String, _ params: [String: Any], timeout: TimeInterval, changes: Bool) async throws -> Any {
        let socket = try await connected()
        do {
            return try await socket.call(method, params, timeout: timeout)
        } catch let error as DeviceRPCError {
            throw error.apiError
        } catch let error as APIError where changes && error.isConnectionFailure {
            // It may have run. Never send it again on the user's behalf.
            throw APIError.unknownOutcome
        }
    }

    /// Events from now on. Ends when the connection does; load state after
    /// subscribing so that nothing falls between the two.
    func events(sessionID: String? = nil) async throws -> AsyncStream<DeviceSocket.Event> {
        let socket = try await connected()
        let id = UUID()
        let (stream, continuation) = AsyncStream<DeviceSocket.Event>.makeStream()
        continuation.onTermination = { [weak self] _ in Task { await self?.remove(id) } }
        listeners[id] = Listener(sessionID: sessionID, continuation: continuation)
        do {
            if sessionID != nil { try await subscribe(socket) }
        } catch {
            continuation.finish()
            throw error
        }
        if live !== socket || !socket.isOpen { continuation.finish() }
        return stream
    }

    func retry() { blocked = nil }

    func stop() {
        stopped = true
        connecting?.cancel()
        live?.close()
    }

    private func remove(_ id: UUID) async {
        guard let gone = listeners.removeValue(forKey: id), gone.sessionID != nil, let live else { return }
        try? await subscribe(live)
    }

    private func subscribe(_ socket: DeviceSocket) async throws {
        let sessions = Set(listeners.values.compactMap(\.sessionID))
        _ = try await socket.call("events.subscribe", ["topics": Self.topics, "sessions": Array(sessions)])
    }

    private func connected() async throws -> DeviceSocket {
        if stopped { throw CancellationError() }
        if let blocked { throw blocked }
        if let live, live.isOpen { return live }
        // One attempt for everyone who is waiting.
        if let connecting { return try await connecting.value }
        let attempt = Task { try await self.connect() }
        connecting = attempt
        defer { if connecting == attempt { connecting = nil } }
        do {
            let socket = try await attempt.value
            if stopped { socket.close(); throw CancellationError() }
            onProblem(nil)
            return socket
        } catch let error as APIError {
            if error.needsAttention {
                blocked = error
                onProblem(error)
            }
            throw error
        } catch let error as DeviceRPCError {
            throw error.apiError
        }
    }

    private func connect() async throws -> DeviceSocket {
        guard let key = DeviceKey.load(tag: target.keyTag) else { throw APIError.deviceKeyMissing }
        let socket = try await DeviceSocket.openFirst(preferred: lastGoodURL, target.urls, fingerprint: target.fingerprint, systemTrust: target.systemTrust) { url in
            self.lastGoodURL = url
        }
        do {
            socket.onEvent = { [weak self] event in self?.received(event) }
            _ = try await socket.authenticate(deviceID: target.deviceID, key: key)
            try await subscribe(socket)
        } catch {
            socket.close()
            throw error
        }
        startDelivery()
        live = socket
        socket.onEnd = { [weak self] ending in Task { await self?.ended(socket, ending) } }
        // It may have closed before anyone was told.
        if !socket.isOpen { ended(socket, .lost) }
        return socket
    }

    // One queue, so events reach views in the order they were sent.
    private nonisolated func received(_ event: DeviceSocket.Event) {
        inbox.continuation.yield(event)
    }

    private nonisolated let inbox = AsyncStream<DeviceSocket.Event>.makeStream()
    private var delivery: Task<Void, Never>?

    private func startDelivery() {
        guard delivery == nil else { return }
        delivery = Task { [weak self, stream = inbox.stream] in
            for await event in stream { await self?.deliver(event) }
        }
    }

    private func deliver(_ event: DeviceSocket.Event) {
        let sessionID = event.payload["sessionId"] as? String ?? event.payload["sessionLocalId"] as? String
        for listener in listeners.values where listener.sessionID == nil || sessionID == nil || listener.sessionID == sessionID {
            listener.continuation.yield(event)
        }
    }

    private func ended(_ socket: DeviceSocket, _ ending: DeviceSocket.Ending) {
        guard live === socket else { return }
        live = nil
        for listener in listeners.values { listener.continuation.finish() }
        listeners = [:]
        if ending == .revoked {
            blocked = .deviceRevoked
            onProblem(.deviceRevoked)
        }
    }
}

extension DeviceSocket {
    /// Tries the addresses in order. Only an unreachable or unexpected machine
    /// moves on to the next; an answer from the right one is final.
    static func openFirst(preferred: String? = nil, _ urls: [String], fingerprint: String, systemTrust: Bool, opened: (String) -> Void = { _ in }) async throws -> DeviceSocket {
        let order = [preferred].compactMap { $0 } + urls.filter { $0 != preferred }
        var failure = APIError.networkError(URLError(.cannotConnectToHost))
        for url in order {
            do {
                let socket = try await open(url, fingerprint: fingerprint, systemTrust: systemTrust)
                opened(url)
                return socket
            } catch let error as APIError {
                // A changed certificate says more than an address that didn't answer.
                if !error.isConnectionFailure || failure.isConnectionFailure { failure = error }
            }
        }
        throw failure
    }
}
