import Foundation

// agentkeeper://pair?url=…&token=…&fp=…, written by the desktop's pairing code
// (renderer/src/lib/remoteSetup.ts). `fp` is absent unless the desktop uses
// its self-signed certificate.
struct PairingLink {
    let baseURL: String
    let token: String
    let fingerprint: String?

    init?(_ text: String) {
        guard let parts = URLComponents(string: text), parts.scheme == "agentkeeper", parts.host == "pair" else { return nil }
        func value(_ name: String) -> String? { parts.queryItems?.first { $0.name == name }?.value }
        guard let address = value("url"), let url = URL(string: address), let token = value("token"), !token.isEmpty,
              url.scheme == "https" || url.scheme == "http", url.host != nil else { return nil }
        var fingerprint: String?
        if let raw = value("fp") {
            // A pin that can't be honored must not fall back to weaker trust.
            guard let pin = normalizedFingerprint(raw), url.scheme == "https" else { return nil }
            fingerprint = pin
        }
        self.baseURL = address
        self.token = token
        self.fingerprint = fingerprint
    }
}
