import CryptoKit
import Foundation
import Network
import Security
@testable import AgentKeeperRemote

/// A runtime's `/device` on this machine, with a certificate of its own.
final class FakeRuntime: @unchecked Sendable {
    typealias Params = [String: Any]
    struct Refusal: Error {
        var code: Int
        var status: Int?
        var message = "refused"
    }

    static let identity = "ada@example"
    private(set) var port: UInt16 = 0
    let fingerprint: String
    private let listener: NWListener
    private let queue = DispatchQueue(label: "fake-runtime")
    private var connections: [NWConnection] = []
    private var calls: [(method: String, params: Params)] = []
    private var answers: [String: (Params) throws -> Any] = [:]

    init() async throws {
        var items: CFArray?
        let status = SecPKCS12Import(Self.archive as CFData, [kSecImportExportPassphrase: "test"] as CFDictionary, &items)
        guard status == errSecSuccess, let item = (items as? [[CFString: Any]])?.first else { throw Refusal(code: Int(status)) }
        let identity = item[kSecImportItemIdentity] as! SecIdentity
        var certificate: SecCertificate?
        SecIdentityCopyCertificate(identity, &certificate)
        fingerprint = SHA256.hash(data: SecCertificateCopyData(certificate!) as Data).map { String(format: "%02x", $0) }.joined()

        let tls = NWProtocolTLS.Options()
        sec_protocol_options_set_local_identity(tls.securityProtocolOptions, sec_identity_create(identity)!)
        let parameters = NWParameters(tls: tls)
        let webSocket = NWProtocolWebSocket.Options()
        webSocket.autoReplyPing = true
        parameters.defaultProtocolStack.applicationProtocols.insert(webSocket, at: 0)
        parameters.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: .any)
        listener = try NWListener(using: parameters)

        answers = [
            "device.hello": { _ in ["protocol": 1, "nonce": DeviceProtocol.base64URL(Data(repeating: 7, count: 32))] },
            "device.pair": { _ in Self.welcome() },
            "device.authenticate": { _ in Self.welcome() },
            "device.unpair": { _ in true },
            "events.subscribe": { _ in true },
        ]
        listener.newConnectionHandler = { [weak self] in self?.accept($0) }
        await withCheckedContinuation { (ready: CheckedContinuation<Void, Never>) in
            listener.stateUpdateHandler = { if case .ready = $0 { ready.resume() } }
            listener.start(queue: queue)
        }
        port = listener.port!.rawValue
    }

    deinit { listener.cancel() }

    static func welcome(scopes: [String] = ["read", "control"], access: String = "ask", identity: String = identity) -> Any {
        ["device": ["id": "device-1", "scopes": scopes, "maxAccess": access], "runtime": ["identity": identity]]
    }

    var url: String { "https://127.0.0.1:\(port)" }
    var received: [String] { queue.sync { calls.map(\.method) } }
    var openConnections: Int { queue.sync { connections.count } }
    func params(_ method: String) -> Params? { queue.sync { calls.last { $0.method == method }?.params } }
    func answer(_ method: String, _ answer: @escaping (Params) throws -> Any) { queue.sync { answers[method] = answer } }

    func link(scopes: String = "read,control", access: String = "ask", fingerprint: String? = nil) -> String {
        "agentkeeper://pair?v=2&url=\(url)&fp=\(fingerprint ?? self.fingerprint)&tls=pinned&as=\(Self.identity)&scopes=\(scopes)&access=\(access)&code=akp_abc.\(String(repeating: "s", count: 43))"
    }

    func send(_ topic: String, _ payload: Params) {
        queue.sync { for connection in connections { write(["jsonrpc": "2.0", "method": "events.event", "params": ["topic": topic, "payload": payload]], to: connection) } }
    }

    func close(code: UInt16) {
        queue.sync {
            for connection in connections {
                let metadata = NWProtocolWebSocket.Metadata(opcode: .close)
                metadata.closeCode = .privateCode(code)
                connection.send(content: nil, contentContext: .init(identifier: "close", metadata: [metadata]), completion: .idempotent)
            }
            connections = []
        }
    }

    private func accept(_ connection: NWConnection) {
        connection.stateUpdateHandler = { [weak self] state in
            switch state {
            case .ready:
                self?.connections.append(connection)
                self?.read(connection)
            case .failed, .cancelled:
                self?.connections.removeAll { $0 === connection }
            default: break
            }
        }
        connection.start(queue: queue)
    }

    private func read(_ connection: NWConnection) {
        connection.receiveMessage { [weak self] data, _, _, error in
            guard let self, error == nil else { connection.cancel(); return }
            if let data, let message = try? JSONSerialization.jsonObject(with: data) as? Params, let method = message["method"] as? String {
                let params = message["params"] as? Params ?? [:]
                self.calls.append((method, params))
                if let id = message["id"] { self.reply(id, method, params, connection) }
            }
            self.read(connection)
        }
    }

    private func reply(_ id: Any, _ method: String, _ params: Params, _ connection: NWConnection) {
        do {
            guard let answer = answers[method] else { throw Refusal(code: -32601) }
            write(["jsonrpc": "2.0", "id": id, "result": try answer(params)], to: connection)
        } catch let refusal as Refusal {
            var error: Params = ["code": refusal.code, "message": refusal.message]
            if let status = refusal.status { error["data"] = ["status": status] }
            write(["jsonrpc": "2.0", "id": id, "error": error], to: connection)
        } catch {
            // No answer: the caller has to cope with a silent runtime.
        }
    }

    private func write(_ message: Params, to connection: NWConnection) {
        let context = NWConnection.ContentContext(identifier: "text", metadata: [NWProtocolWebSocket.Metadata(opcode: .text)])
        connection.send(content: try! JSONSerialization.data(withJSONObject: message), contentContext: context, completion: .idempotent)
    }

    // A self-signed certificate made for these tests; nothing else trusts or uses it.
    private static let archive = Data(base64Encoded: """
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
vfP0HBKzbwQIcakQEllOnHACAggA
""", options: .ignoreUnknownCharacters)!
}

enum SignatureCheck {
    static func decoded(_ text: String) -> Data? {
        var base64 = text.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        while base64.count % 4 != 0 { base64 += "=" }
        return Data(base64Encoded: base64)
    }

    static func verify(_ signature: String, _ text: String, _ publicKey: String) throws -> Bool {
        let key = try P256.Signing.PublicKey(derRepresentation: decoded(publicKey) ?? Data())
        return key.isValidSignature(try P256.Signing.ECDSASignature(derRepresentation: decoded(signature) ?? Data()), for: Data(text.utf8))
    }
}
