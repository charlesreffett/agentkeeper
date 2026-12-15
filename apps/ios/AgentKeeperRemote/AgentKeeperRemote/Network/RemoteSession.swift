import CryptoKit
import Foundation
import Security

// Sends every request through one session whose trust decision matches how the
// phone was paired: an exact certificate when a fingerprint is stored (the
// desktop's self-signed certificate), normal system trust otherwise.
final class RemoteSession: NSObject, URLSessionDelegate {
    private static let lock = NSLock()
    private static var current = RemoteSession(fingerprint: nil)

    static var shared: URLSession {
        lock.withLock { current.session }
    }

    static func configure(fingerprint: String?) {
        lock.withLock {
            guard fingerprint != current.fingerprint else { return }
            // Lets requests in flight finish, then releases the delegate.
            current.session.finishTasksAndInvalidate()
            current = RemoteSession(fingerprint: fingerprint)
        }
    }

    static func withTemporarySession<T>(fingerprint: String?, _ body: (URLSession) async throws -> T) async throws -> T {
        let session = RemoteSession(fingerprint: fingerprint).session
        defer { session.finishTasksAndInvalidate() }
        return try await body(session)
    }

    private let fingerprint: String?
    private lazy var session = URLSession(configuration: .default, delegate: self, delegateQueue: nil)

    private init(fingerprint: String?) {
        self.fingerprint = fingerprint
        super.init()
    }

    func urlSession(
        _ session: URLSession,
        didReceive challenge: URLAuthenticationChallenge,
        completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void
    ) {
        guard challenge.protectionSpace.authenticationMethod == NSURLAuthenticationMethodServerTrust,
              let fingerprint else {
            completionHandler(.performDefaultHandling, nil)
            return
        }
        guard let trust = challenge.protectionSpace.serverTrust,
              let chain = SecTrustCopyCertificateChain(trust) as? [SecCertificate],
              let leaf = chain.first,
              certificateFingerprint(leaf) == fingerprint else {
            completionHandler(.cancelAuthenticationChallenge, nil)
            return
        }
        completionHandler(.useCredential, URLCredential(trust: trust))
    }
}

private func certificateFingerprint(_ certificate: SecCertificate) -> String {
    SHA256.hash(data: SecCertificateCopyData(certificate) as Data)
        .map { String(format: "%02x", $0) }
        .joined()
}

/// Accepts the desktop's `AB:CD:…` display form. Nil unless it is a full SHA-256.
func normalizedFingerprint(_ text: String) -> String? {
    let hex = text.lowercased().filter { !$0.isWhitespace && $0 != ":" }
    guard hex.count == 64, hex.allSatisfy({ $0.isASCII && $0.isHexDigit }) else { return nil }
    return hex
}
