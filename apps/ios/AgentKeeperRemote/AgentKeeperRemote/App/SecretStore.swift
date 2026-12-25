import Foundation
import Security

protocol SecretStore {
    func read(_ name: String) -> Data?
    /// False when the value could not be saved.
    @discardableResult
    func write(_ value: Data?, _ name: String) -> Bool
}

struct KeychainStore: SecretStore {
    private func query(_ name: String) -> [CFString: Any] {
        [kSecClass: kSecClassGenericPassword, kSecAttrService: "com.agentkeeper.remote", kSecAttrAccount: name]
    }

    func read(_ name: String) -> Data? {
        var request = query(name)
        request[kSecReturnData] = true
        request[kSecMatchLimit] = kSecMatchLimitOne
        var result: AnyObject?
        guard SecItemCopyMatching(request as CFDictionary, &result) == errSecSuccess else { return nil }
        return result as? Data
    }

    @discardableResult
    func write(_ value: Data?, _ name: String) -> Bool {
        guard let value else {
            let status = SecItemDelete(query(name) as CFDictionary)
            return status == errSecSuccess || status == errSecItemNotFound
        }
        let status = SecItemUpdate(query(name) as CFDictionary, [kSecValueData: value] as CFDictionary)
        guard status == errSecItemNotFound else { return status == errSecSuccess }
        var add = query(name)
        add[kSecValueData] = value
        add[kSecAttrAccessible] = kSecAttrAccessibleAfterFirstUnlock
        return SecItemAdd(add as CFDictionary, nil) == errSecSuccess
    }
}
