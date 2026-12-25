import CryptoKit
import Foundation
import Security

// Sends every token request through one session whose trust decision matches how
// the phone was paired: an exact certificate when a fingerprint is stored (the
// desktop's self-signed certificate), normal system trust otherwise.
final class RemoteSession: NSObject, URLSessionDelegate {
    private let fingerprint: String?
    private(set) lazy var session = URLSession(configuration: .default, delegate: self, delegateQueue: nil)

    init(fingerprint: String?) {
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
              leafFingerprint(trust) == fingerprint else {
            completionHandler(.cancelAuthenticationChallenge, nil)
            return
        }
        completionHandler(.useCredential, URLCredential(trust: trust))
    }
}

/// SHA-256 of the certificate the server presented for itself.
func leafFingerprint(_ trust: SecTrust) -> String? {
    guard let leaf = (SecTrustCopyCertificateChain(trust) as? [SecCertificate])?.first else { return nil }
    return SHA256.hash(data: SecCertificateCopyData(leaf) as Data)
        .map { String(format: "%02x", $0) }
        .joined()
}

/// Accepts the desktop's `AB:CD:…` display form. Nil unless it is a full SHA-256.
func normalizedFingerprint(_ text: String) -> String? {
    let hex = text.lowercased().filter { !$0.isWhitespace && $0 != ":" }
    guard hex.count == 64, hex.allSatisfy({ $0.isASCII && $0.isHexDigit }) else { return nil }
    return hex
}
