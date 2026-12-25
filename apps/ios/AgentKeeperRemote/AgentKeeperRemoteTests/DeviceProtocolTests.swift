import CryptoKit
import XCTest
@testable import AgentKeeperRemote

final class DeviceProtocolTests: XCTestCase {
    private struct Vectors: Decodable {
        let fingerprint, serverNonce, clientNonce, codeId, secret, deviceId, privateKey, publicKey: String
        let pairText, authText, proof, nodeSignature, swiftSignature: String

        var binding: DeviceProtocol.Binding { .init(fingerprint: fingerprint, serverNonce: serverNonce, clientNonce: clientNonce) }
    }

    // The runtime's own test reads the same file.
    private func vectors() throws -> Vectors {
        var root = URL(fileURLWithPath: #filePath)
        for _ in 0..<5 { root.deleteLastPathComponent() }
        return try JSONDecoder().decode(Vectors.self, from: Data(contentsOf: root.appendingPathComponent("apps/desktop/src/main/remote/device-protocol.vectors.json")))
    }

    func testSignedTextsAndProofMatchTheRuntime() throws {
        let v = try vectors()
        XCTAssertEqual(DeviceProtocol.pairText(v.binding, codeID: v.codeId, publicKey: v.publicKey), v.pairText)
        XCTAssertEqual(DeviceProtocol.authText(v.binding, deviceID: v.deviceId), v.authText)
        XCTAssertEqual(DeviceProtocol.proof(secret: v.secret, text: v.pairText), v.proof)
    }

    func testSignaturesAndKeysHaveTheRuntimesForm() throws {
        let v = try vectors()
        XCTAssertTrue(try SignatureCheck.verify(v.nodeSignature, v.authText, v.publicKey))
        XCTAssertTrue(try SignatureCheck.verify(v.swiftSignature, v.pairText, v.publicKey))
        XCTAssertFalse(try SignatureCheck.verify(v.nodeSignature, v.pairText, v.publicKey))
        let key = try P256.Signing.PrivateKey(rawRepresentation: XCTUnwrap(SignatureCheck.decoded(v.privateKey)))
        XCTAssertEqual(DeviceProtocol.base64URL(key.publicKey.derRepresentation), v.publicKey)
    }

    func testNonces() throws {
        let nonce = try DeviceProtocol.newNonce()
        XCTAssertTrue(DeviceProtocol.isNonce(nonce))
        XCTAssertNotEqual(nonce, try DeviceProtocol.newNonce())
        for bad in ["", "short", String(repeating: "a", count: 42) + "\n", String(repeating: "é", count: 43), String(repeating: "a", count: 44)] {
            XCTAssertFalse(DeviceProtocol.isNonce(bad))
        }
    }

    func testTaggedValues() {
        let value: [String: Any] = [
            "at": ["$ak": "date", "v": "2026-01-01T00:00:00.000Z"], "gone": ["$ak": "undefined"],
            "list": [["$ak": "bytes", "v": "AAAA"], ["$ak": "undefined"]], "n": 1,
        ]
        let plain = DeviceProtocol.untagged(value) as? NSDictionary
        XCTAssertEqual(plain, ["at": "2026-01-01T00:00:00.000Z", "list": ["AAAA", NSNull()], "n": 1] as NSDictionary)
    }

    // The simulator stands in for the Secure Enclave; only a real phone has one.
    func testEnclaveKey() throws { try checkKey(enclave: true) }
    func testKeychainKey() throws { try checkKey(enclave: false) }

    private func checkKey(enclave: Bool) throws {
        let key = try DeviceKey.create(enclave: enclave)
        defer { DeviceKey.delete(tag: key.tag) }
        let loaded = try XCTUnwrap(DeviceKey.load(tag: key.tag))
        XCTAssertEqual(try loaded.publicKey(), try key.publicKey())
        XCTAssertTrue(try SignatureCheck.verify(try loaded.sign("text"), "text", try key.publicKey()))

        let stored = try attributes(key.tag)
        XCTAssertEqual(stored[kSecAttrTokenID] as? String, enclave ? kSecAttrTokenIDSecureEnclave as String : nil)
        XCTAssertNotEqual(stored[kSecAttrSynchronizable] as? Bool, true)
        if enclave {
            XCTAssertNil(loaded.exported)
            // Its protection is in the access control; the plain attribute doesn't apply.
            let control = try XCTUnwrap(stored[kSecAttrAccessControl])
            XCTAssertTrue("\(control)".contains(": \(DeviceKey.accessible);"), "\(control)")
        } else {
            XCTAssertEqual(stored[kSecAttrAccessible] as? String, DeviceKey.accessible as String)
        }

        let other = try DeviceKey.create(enclave: enclave)
        defer { DeviceKey.delete(tag: other.tag) }
        XCTAssertNotEqual(try other.publicKey(), try key.publicKey())
        DeviceKey.delete(tag: key.tag)
        XCTAssertNil(DeviceKey.load(tag: key.tag))
        XCTAssertNotNil(DeviceKey.load(tag: other.tag))
    }

    private func attributes(_ tag: String) throws -> [CFString: Any] {
        var found: CFTypeRef?
        let query: [CFString: Any] = [kSecClass: kSecClassKey, kSecAttrApplicationTag: Data(tag.utf8), kSecReturnAttributes: true]
        XCTAssertEqual(SecItemCopyMatching(query as CFDictionary, &found), errSecSuccess)
        return try XCTUnwrap(found as? [CFString: Any])
    }
}
