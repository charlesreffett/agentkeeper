import CryptoKit
import Foundation
import Security

// docs/runtime/device-protocol.md. The test vectors are shared with the runtime.
enum DeviceProtocol {
    static let version = 1

    struct Binding {
        /// Of the certificate this connection was served with, not the one expected.
        let fingerprint: String
        let serverNonce: String
        let clientNonce: String
    }

    static func newNonce() throws -> String {
        var bytes = [UInt8](repeating: 0, count: 32)
        guard SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes) == errSecSuccess else {
            throw APIError.rejected("This phone couldn't create a secure random number.")
        }
        return base64URL(Data(bytes))
    }

    /// Nonces go into signed text, so nothing but 32 encoded bytes may pass.
    static func isNonce(_ text: String) -> Bool {
        text.utf8.count == 43 && text.allSatisfy { $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "-" || $0 == "_") }
    }

    static func pairText(_ binding: Binding, codeID: String, publicKey: String) -> String {
        ["agentkeeper-device-pair-v1", binding.fingerprint, codeID, binding.serverNonce, binding.clientNonce, publicKey].joined(separator: "\n")
    }

    static func authText(_ binding: Binding, deviceID: String) -> String {
        ["agentkeeper-device-auth-v1", binding.fingerprint, deviceID, binding.serverNonce, binding.clientNonce].joined(separator: "\n")
    }

    static func proof(secret: String, text: String) -> String {
        let key = SymmetricKey(data: SHA256.hash(data: Data(secret.utf8)))
        return base64URL(Data(HMAC<SHA256>.authenticationCode(for: Data(text.utf8), using: key)))
    }

    static func base64URL(_ data: Data) -> String {
        data.base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    }

    /// Drops the tags that stand for values JSON lacks. Dates and bytes keep
    /// their text form; an undefined member disappears.
    static func untagged(_ value: Any) -> Any? {
        if let object = value as? [String: Any] {
            if let tag = object["$ak"] as? String {
                if tag == "undefined" { return nil }
                if tag == "date" || tag == "bytes", let text = object["v"] as? String { return text }
            }
            return object.compactMapValues(untagged)
        }
        if let list = value as? [Any] { return list.map { untagged($0) ?? NSNull() } }
        return value
    }
}

struct DeviceWelcome: Decodable {
    struct Device: Decodable {
        let id: String
        let scopes: [String]
        let maxAccess: String
    }
    struct Runtime: Decodable {
        let identity: String
    }
    let device: Device
    let runtime: Runtime

    /// Unknown scopes are ignored and an unknown limit counts as the lowest.
    var access: DeviceAccess {
        DeviceAccess(scopes: Set(device.scopes.compactMap(DeviceScope.init(rawValue:))), maximum: AccessLevel(name: device.maxAccess) ?? .read)
    }
}
