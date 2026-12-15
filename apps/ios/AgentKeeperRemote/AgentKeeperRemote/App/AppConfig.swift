import Foundation
import Security

final class AppConfig: ObservableObject {
    static let shared = AppConfig()

    @Published private(set) var baseURL: String
    @Published private(set) var secretKey: String
    /// SHA-256 of the desktop's self-signed certificate; nil uses system trust.
    @Published private(set) var fingerprint: String?

    private init() {
        baseURL = UserDefaults.standard.string(forKey: "baseURL") ?? ""
        secretKey = AppConfig.read(.secretKey) ?? ""
        fingerprint = AppConfig.read(.fingerprint)
        RemoteSession.configure(fingerprint: fingerprint)
    }

    func save(baseURL: String, secretKey: String, fingerprint: String?) {
        self.baseURL = baseURL
        self.secretKey = secretKey
        self.fingerprint = fingerprint
        UserDefaults.standard.set(baseURL, forKey: "baseURL")
        AppConfig.write(secretKey, to: .secretKey)
        AppConfig.write(fingerprint, to: .fingerprint)
        RemoteSession.configure(fingerprint: fingerprint)
    }

    var isConfigured: Bool { !baseURL.isEmpty && !secretKey.isEmpty }

    // MARK: Keychain
    private enum Item: String {
        case secretKey
        case fingerprint = "certificateFingerprint"
    }

    private static func query(_ item: Item) -> [CFString: Any] {
        [
            kSecClass: kSecClassGenericPassword,
            kSecAttrService: "com.agentkeeper.remote",
            kSecAttrAccount: item.rawValue
        ]
    }

    private static func read(_ item: Item) -> String? {
        var request = query(item)
        request[kSecReturnData] = true
        request[kSecMatchLimit] = kSecMatchLimitOne
        var result: AnyObject?
        guard SecItemCopyMatching(request as CFDictionary, &result) == errSecSuccess, let data = result as? Data else { return nil }
        return String(data: data, encoding: .utf8)
    }

    private static func write(_ value: String?, to item: Item) {
        guard let value, !value.isEmpty else {
            SecItemDelete(query(item) as CFDictionary)
            return
        }
        let data = Data(value.utf8)
        if SecItemUpdate(query(item) as CFDictionary, [kSecValueData: data] as CFDictionary) == errSecItemNotFound {
            var add = query(item)
            add[kSecValueData] = data
            SecItemAdd(add as CFDictionary, nil)
        }
    }
}
