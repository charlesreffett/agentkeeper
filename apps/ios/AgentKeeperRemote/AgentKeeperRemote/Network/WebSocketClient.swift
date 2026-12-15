import Foundation

// Server-reserved subscription topic for whole-session-list changes.
let sessionsListTopic = "__sessions__"
let harnessUpdatesTopic = "__harness_updates__"

actor WebSocketClient {
    private var task: URLSessionWebSocketTask?
    private var continuation: AsyncStream<SessionStreamItem>.Continuation?
    private var signalContinuation: AsyncStream<Void>.Continuation?

    // Subscribes to a topic and yields once per received message. Used by the
    // sessions list, which only needs a "reload now" signal, not decoded events.
    func connectSignals(baseURL: String, secretKey: String, topic: String) -> AsyncStream<Void> {
        let wsURL = baseURL.replacingOccurrences(of: "http://", with: "ws://")
                           .replacingOccurrences(of: "https://", with: "wss://")
        guard let url = URL(string: wsURL + "/ws") else {
            print("[Companion] ws: bad URL \(wsURL)/ws")
            return AsyncStream { $0.finish() }
        }
        print("[Companion] ws: connecting signals \(url.absoluteString) topic=\(topic)")
        var req = URLRequest(url: url)
        req.setValue("Bearer \(secretKey)", forHTTPHeaderField: "Authorization")
        let t = RemoteSession.shared.webSocketTask(with: req)
        self.task = t

        let (stream, cont) = AsyncStream<Void>.makeStream()
        self.signalContinuation = cont
        t.resume()
        let msg = #"{"type":"subscribe","sessionId":"\#(topic)"}"#
        t.send(.string(msg)) { err in
            if let err { print("[Companion] ws: subscribe send error: \(err.localizedDescription)") }
        }
        Task { await self.signalLoop(task: t, continuation: cont) }
        cont.onTermination = { [weak self] _ in Task { await self?.disconnect() } }
        return stream
    }

    // Yields each harness-updates snapshot the desktop pushes, starting with
    // the current one sent on subscribe.
    func connectHarnessUpdates(baseURL: String, secretKey: String) -> AsyncStream<HarnessUpdatesSnapshot> {
        let signals = connectRaw(baseURL: baseURL, secretKey: secretKey, topic: harnessUpdatesTopic)
        return AsyncStream { continuation in
            let task = Task {
                for await data in signals {
                    if let snapshot = try? JSONDecoder().decode(HarnessUpdatesSnapshot.self, from: data) {
                        continuation.yield(snapshot)
                    }
                }
                continuation.finish()
            }
            continuation.onTermination = { _ in task.cancel() }
        }
    }

    private func connectRaw(baseURL: String, secretKey: String, topic: String) -> AsyncStream<Data> {
        let wsURL = baseURL.replacingOccurrences(of: "http://", with: "ws://")
                           .replacingOccurrences(of: "https://", with: "wss://")
        guard let url = URL(string: wsURL + "/ws") else { return AsyncStream { $0.finish() } }
        var req = URLRequest(url: url)
        req.setValue("Bearer \(secretKey)", forHTTPHeaderField: "Authorization")
        let t = RemoteSession.shared.webSocketTask(with: req)
        self.task = t
        let (stream, cont) = AsyncStream<Data>.makeStream()
        t.resume()
        t.send(.string(#"{"type":"subscribe","sessionId":"\#(topic)"}"#)) { err in
            if let err { print("[Companion] ws: subscribe send error: \(err.localizedDescription)") }
        }
        Task {
            while true {
                do {
                    if case .string(let str) = try await t.receive(), let data = str.data(using: .utf8) {
                        cont.yield(data)
                    }
                } catch {
                    cont.finish()
                    break
                }
            }
        }
        cont.onTermination = { [weak self] _ in Task { await self?.disconnect() } }
        return stream
    }

    private func signalLoop(task: URLSessionWebSocketTask, continuation: AsyncStream<Void>.Continuation) async {
        while true {
            do {
                _ = try await task.receive()
                continuation.yield(())
            } catch {
                print("[Companion] ws: signal loop ended: \(error.localizedDescription)")
                continuation.finish()
                break
            }
        }
    }

    func connect(baseURL: String, secretKey: String, sessionId: String) -> AsyncStream<SessionStreamItem> {
        let wsURL = baseURL.replacingOccurrences(of: "http://", with: "ws://")
                           .replacingOccurrences(of: "https://", with: "wss://")
        guard let url = URL(string: wsURL + "/ws") else {
            print("[Companion] ws: bad URL \(wsURL)/ws")
            return AsyncStream { $0.finish() }
        }
        print("[Companion] ws: connecting \(url.absoluteString) session=\(sessionId)")
        var req = URLRequest(url: url)
        req.setValue("Bearer \(secretKey)", forHTTPHeaderField: "Authorization")
        let t = RemoteSession.shared.webSocketTask(with: req)
        self.task = t

        // makeStream() returns (stream, continuation) in actor-isolated scope —
        // no nonisolated closure, so self.continuation assignment is safe here.
        let (stream, cont) = AsyncStream<SessionStreamItem>.makeStream()
        self.continuation = cont
        t.resume()
        let msg = #"{"type":"subscribe","sessionId":"\#(sessionId)"}"#
        print("[Companion] ws: sending subscribe \(msg)")
        t.send(.string(msg)) { err in
            if let err { print("[Companion] ws: subscribe send error: \(err.localizedDescription)") }
        }
        Task { await self.receiveLoop(task: t, continuation: cont) }
        cont.onTermination = { [weak self] _ in Task { await self?.disconnect() } }
        return stream
    }

    private func receiveLoop(task: URLSessionWebSocketTask, continuation: AsyncStream<SessionStreamItem>.Continuation) async {
        while true {
            do {
                let msg = try await task.receive()
                if case .string(let str) = msg, let data = str.data(using: .utf8) {
                    print("[Companion] ws: recv \(str.prefix(200))")
                    do {
                        let decoder = JSONDecoder()
                        switch try decoder.decode(StreamEnvelope.self, from: data).type {
                        case "queue":
                            continuation.yield(.queue(try decoder.decode(QueueUpdate.self, from: data)))
                        case "plan":
                            continuation.yield(.plan)
                        case "activity":
                            continuation.yield(.activity(try decoder.decode(LiveActivity.self, from: data)))
                        case "status":
                            continuation.yield(.status(try decoder.decode(StatusUpdate.self, from: data)))
                        case "approval":
                            continuation.yield(.approvals)
                        case "usage-limit":
                            continuation.yield(.usageLimit(try decoder.decode(UsageLimitUpdate.self, from: data)))
                        case nil:
                            continuation.yield(.event(try decoder.decode(LiveEvent.self, from: data)))
                        case let other?:
                            // Newer desktop builds may push types this build predates.
                            print("[Companion] ws: ignoring push type \(other)")
                        }
                    } catch {
                        print("[Companion] ws: decode FAILED: \(error)")
                    }
                } else {
                    print("[Companion] ws: recv non-string message")
                }
            } catch {
                print("[Companion] ws: receive loop ended: \(error.localizedDescription)")
                continuation.finish()
                break
            }
        }
    }

    func disconnect() {
        task?.cancel(with: .normalClosure, reason: nil)
        continuation?.finish()
        signalContinuation?.finish()
    }
}
