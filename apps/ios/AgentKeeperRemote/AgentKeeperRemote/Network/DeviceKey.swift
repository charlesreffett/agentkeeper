import CryptoKit
import Foundation
import Security

/// The P-256 key this phone uses with one runtime. The Secure Enclave never
/// lets the private half out. A device without one keeps it in the keychain,
/// where only this app can reach it. Neither moves to another device in a backup.
struct DeviceKey {
    let tag: String
    private let key: SecKey

    static func create(enclave: Bool = SecureEnclave.isAvailable) throws -> DeviceKey {
        let tag = "com.agentkeeper.remote.device.\(UUID().uuidString)"
        // A failing enclave is an error, not a reason to store the key less safely.
        return DeviceKey(tag: tag, key: try generate(tag: tag, enclave: enclave))
    }

    static func load(tag: String) -> DeviceKey? {
        var query = query(tag)
        query[kSecReturnRef] = true
        var found: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &found) == errSecSuccess, let found, CFGetTypeID(found) == SecKeyGetTypeID() else { return nil }
        return DeviceKey(tag: tag, key: found as! SecKey)
    }

    static func delete(tag: String) {
        SecItemDelete(query(tag) as CFDictionary)
    }

    /// DER SubjectPublicKeyInfo, the form the runtime stores.
    func publicKey() throws -> String {
        guard let half = SecKeyCopyPublicKey(key), let point = SecKeyCopyExternalRepresentation(half, nil) as Data?,
              let encoded = try? P256.Signing.PublicKey(x963Representation: point) else { throw APIError.deviceKeyMissing }
        return DeviceProtocol.base64URL(encoded.derRepresentation)
    }

    func sign(_ text: String) throws -> String {
        guard let signature = SecKeyCreateSignature(key, .ecdsaSignatureMessageX962SHA256, Data(text.utf8) as CFData, nil) as Data? else {
            throw APIError.deviceKeyMissing
        }
        return DeviceProtocol.base64URL(signature)
    }

    /// Nil for an enclave key. The app never asks; tests do.
    var exported: Data? { SecKeyCopyExternalRepresentation(key, nil) as Data? }

    private static func query(_ tag: String) -> [CFString: Any] {
        [kSecClass: kSecClassKey, kSecAttrKeyType: kSecAttrKeyTypeECSECPrimeRandom, kSecAttrKeyClass: kSecAttrKeyClassPrivate, kSecAttrApplicationTag: Data(tag.utf8)]
    }

    // After the first unlock, so a voice conversation can reconnect behind the lock screen.
    static let accessible = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly

    private static func generate(tag: String, enclave: Bool) throws -> SecKey {
        var privateKey: [CFString: Any] = [kSecAttrIsPermanent: true, kSecAttrApplicationTag: Data(tag.utf8)]
        var request: [CFString: Any] = [kSecAttrKeyType: kSecAttrKeyTypeECSECPrimeRandom, kSecAttrKeySizeInBits: 256]
        if enclave {
            guard let control = SecAccessControlCreateWithFlags(nil, accessible, .privateKeyUsage, nil) else { throw APIError.deviceKeyMissing }
            privateKey[kSecAttrAccessControl] = control
            request[kSecAttrTokenID] = kSecAttrTokenIDSecureEnclave
        } else {
            privateKey[kSecAttrAccessible] = accessible
            privateKey[kSecAttrIsExtractable] = false
        }
        request[kSecPrivateKeyAttrs] = privateKey
        var failure: Unmanaged<CFError>?
        guard let key = SecKeyCreateRandomKey(request as CFDictionary, &failure) else {
            let reason = failure?.takeRetainedValue().localizedDescription ?? ""
            throw APIError.rejected("This phone couldn't create its key. \(reason)")
        }
        return key
    }
}
