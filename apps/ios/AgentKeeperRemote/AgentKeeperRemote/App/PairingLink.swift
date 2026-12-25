import Foundation

// agentkeeper://pair, written by a runtime (docs/runtime/device-protocol.md) or,
// without `v`, by the desktop's token form (renderer/src/lib/remoteSetup.ts).
enum PairingLink: Equatable {
    case device(DeviceOffer)
    case token(TokenOffer)

    static func token(baseURL: String, token: String, fingerprint: String?) -> PairingLink {
        .token(TokenOffer(baseURL: baseURL, token: token, fingerprint: fingerprint))
    }

    enum Problem: LocalizedError, Equatable {
        case notALink, incomplete, newerVersion

        var errorDescription: String? {
            switch self {
            case .notALink: return "That isn't an AgentKeeper pairing code."
            case .incomplete: return "This pairing link is damaged or incomplete. Create a new code and try again."
            case .newerVersion: return "This pairing code needs a newer version of AgentKeeper Remote. Update the app, then try again."
            }
        }
    }

    static func parse(_ text: String) throws -> PairingLink {
        guard let parts = URLComponents(string: text.trimmingCharacters(in: .whitespacesAndNewlines)),
              parts.scheme?.lowercased() == "agentkeeper", parts.host == "pair" else { throw Problem.notALink }
        // The runtime form-encodes its link, so a space may arrive as `+`.
        let items = URLComponents(string: "?" + (parts.percentEncodedQuery ?? "").replacingOccurrences(of: "+", with: "%20"))?.queryItems ?? []
        func values(_ name: String) -> [String] { items.filter { $0.name == name }.compactMap(\.value) }
        // A repeated value could show one thing and do another.
        func value(_ name: String) -> String? {
            let found = values(name)
            return found.count == 1 ? found[0] : nil
        }
        switch values("v") {
        case []: return .token(try TokenOffer(value))
        case ["2"]: return .device(try DeviceOffer(value, urls: values("url")))
        default: throw Problem.newerVersion
        }
    }
}

struct TokenOffer: Equatable {
    let baseURL: String
    let token: String
    let fingerprint: String?
}

extension TokenOffer {
    fileprivate init(_ value: (String) -> String?) throws {
        guard let address = value("url"), let url = URL(string: address), let token = value("token"), !token.isEmpty,
              url.scheme == "https" || url.scheme == "http", url.host != nil else { throw PairingLink.Problem.incomplete }
        var fingerprint: String?
        if let raw = value("fp") {
            // A pin that can't be honored must not fall back to weaker trust.
            guard let pin = normalizedFingerprint(raw), url.scheme == "https" else { throw PairingLink.Problem.incomplete }
            fingerprint = pin
        }
        self.init(baseURL: address, token: token, fingerprint: fingerprint)
    }
}

/// One use of a runtime's one-time code. Holds a secret: never log it.
struct DeviceOffer: Equatable {
    let urls: [String]
    let fingerprint: String
    let systemTrust: Bool
    let identity: String
    let access: DeviceAccess
    let codeID: String
    let secret: String

    fileprivate init(_ value: (String) -> String?, urls: [String]) throws {
        let parts = (value("code") ?? "").split(separator: ".", omittingEmptySubsequences: false).map(String.init)
        guard !urls.isEmpty, urls.allSatisfy(Self.isBaseAddress),
              let fingerprint = value("fp").flatMap(normalizedFingerprint),
              let tls = value("tls"), tls == "pinned" || tls == "system",
              let identity = value("as").map(displayable), !identity.isEmpty,
              let scopes = value("scopes")?.split(separator: ",").map({ DeviceScope(rawValue: String($0)) }),
              !scopes.isEmpty, !scopes.contains(nil),
              let maximum = value("access").flatMap(AccessLevel.init(name:)),
              parts.count == 2, parts[0].hasPrefix("akp_"),
              isBase64URL(parts[0].dropFirst(4)), isBase64URL(parts[1]), parts[1].count == 43
        else { throw PairingLink.Problem.incomplete }
        self.urls = urls
        self.fingerprint = fingerprint
        self.systemTrust = tls == "system"
        self.identity = identity
        self.access = DeviceAccess(scopes: Set(scopes.compactMap { $0 }), maximum: maximum)
        self.codeID = String(parts[0].dropFirst(4))
        self.secret = parts[1]
    }

    private static func isBaseAddress(_ text: String) -> Bool {
        guard let url = URLComponents(string: text) else { return false }
        return url.scheme == "https" && url.host?.isEmpty == false && url.user == nil && url.password == nil
            && (url.path.isEmpty || url.path == "/") && url.query == nil && url.fragment == nil
    }
}

/// Text from a link or a runtime, without characters that could disguise it.
func displayable(_ text: String) -> String {
    let hidden: Set<Unicode.GeneralCategory> = [.control, .format, .lineSeparator, .paragraphSeparator, .privateUse, .surrogate, .unassigned]
    var kept = String.UnicodeScalarView()
    kept.append(contentsOf: text.unicodeScalars.lazy.filter { !hidden.contains($0.properties.generalCategory) }.prefix(200))
    return String(kept).trimmingCharacters(in: .whitespaces)
}

private func isBase64URL(_ text: some StringProtocol) -> Bool {
    !text.isEmpty && text.allSatisfy { $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "-" || $0 == "_") }
}
