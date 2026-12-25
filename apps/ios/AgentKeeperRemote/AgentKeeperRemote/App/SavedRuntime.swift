import Foundation

/// A computer account this phone can act as, reached directly at its own address.
struct SavedRuntime: Codable, Identifiable, Equatable {
    struct Device: Codable, Equatable {
        let id: String
        let keyTag: String
        let systemTrust: Bool
        let access: DeviceAccess
    }

    enum Credential: Codable, Equatable {
        case token(String)
        case device(Device)
    }

    /// Stays the same when the phone pairs again, so drafts keep their computer.
    let id: String
    var name: String
    /// `owner@host`, as the runtime reported it. Tokens don't say.
    var identity: String?
    var urls: [String]
    var fingerprint: String?
    var credential: Credential

    var device: Device? {
        if case .device(let device) = credential { return device }
        return nil
    }

    var usesToken: Bool { device == nil }
    var access: DeviceAccess { device?.access ?? .token }

    /// The first address without its scheme.
    var address: String { urls.first.flatMap(Self.hostAndPort) ?? "" }

    static func hostAndPort(_ address: String) -> String? {
        guard let url = URLComponents(string: address), let host = url.host?.lowercased() else { return nil }
        return "\(host):\(url.port ?? (url.scheme == "http" ? 80 : 443))"
    }

    /// Whether an offer leads to this same runtime, so pairing replaces it.
    func isSame(fingerprint: String?, urls: [String]) -> Bool {
        if let fingerprint, fingerprint == self.fingerprint { return true }
        return !Set(self.urls.compactMap(Self.hostAndPort)).isDisjoint(with: urls.compactMap(Self.hostAndPort))
    }
}
