import XCTest
@testable import AgentKeeperRemote

final class PairingLinkTests: XCTestCase {
    private let pin = String(repeating: "ab", count: 32)
    private let secret = String(repeating: "s", count: 43)

    private func fields(_ changes: [String: String?] = [:]) -> String {
        var fields: [String: String?] = [
            "v": "2", "url": "https%3A%2F%2F10.0.0.2%3A8765", "fp": pin, "tls": "pinned", "as": "ada%40laptop",
            "scopes": "read%2Ccontrol", "access": "ask", "code": "akp_abc-1.\(secret)",
        ]
        fields.merge(changes) { $1 }
        return fields.compactMap { name, value in value.map { "\(name)=\($0)" } }.joined(separator: "&")
    }

    private func parse(_ query: String) throws -> PairingLink { try PairingLink.parse("agentkeeper://pair?" + query) }

    private func offer(_ query: String) throws -> DeviceOffer {
        guard case .device(let offer) = try parse(query) else { throw PairingLink.Problem.notALink }
        return offer
    }

    private func assertProblem(_ problem: PairingLink.Problem, _ query: String, line: UInt = #line) {
        XCTAssertThrowsError(try parse(query), query, line: line) { XCTAssertEqual($0 as? PairingLink.Problem, problem, query, line: line) }
    }

    func testDeviceLink() throws {
        let offer = try offer(fields())
        XCTAssertEqual(offer.urls, ["https://10.0.0.2:8765"])
        XCTAssertEqual(offer.fingerprint, pin)
        XCTAssertFalse(offer.systemTrust)
        XCTAssertEqual(offer.identity, "ada@laptop")
        XCTAssertEqual(offer.access, DeviceAccess(scopes: [.read, .control], maximum: .ask))
        XCTAssertEqual(offer.codeID, "abc-1")
        XCTAssertEqual(offer.secret, secret)
    }

    func testSeveralAddressesAndSystemTrust() throws {
        let offer = try offer(fields(["tls": "system"]) + "&url=https%3A%2F%2Flaptop.example")
        XCTAssertEqual(offer.urls.count, 2)
        XCTAssertTrue(offer.systemTrust)
    }

    func testSurroundingSpaceAndPlusAreRead() throws {
        guard case .device(let offer) = try PairingLink.parse("  agentkeeper://pair?\(fields(["as": "ada+l%40laptop"]))\n") else { return XCTFail() }
        XCTAssertEqual(offer.identity, "ada l@laptop")
    }

    func testDisguisedIdentityIsCleaned() throws {
        XCTAssertEqual(try offer(fields(["as": "ada%E2%80%AE%0A%40laptop"])).identity, "ada@laptop")
        assertProblem(.incomplete, fields(["as": "%E2%80%8B"]))
    }

    func testAnythingMissingOrUnknownIsRefused() {
        for name in ["url", "fp", "tls", "as", "scopes", "access", "code"] { assertProblem(.incomplete, fields([name: nil])) }
        for (name, value) in [
            ("url", "http%3A%2F%2F10.0.0.2"), ("url", "https%3A%2F%2Fada%40evil.example"), ("url", "https%3A%2F%2F10.0.0.2%2Fpath"),
            ("fp", "abcd"), ("tls", "none"), ("scopes", "read,root"), ("scopes", ""), ("access", "everything"),
            ("code", "akp_abc"), ("code", "abc.\(secret)"), ("code", "akp_.\(secret)"), ("code", "akp_abc.short"), ("code", "akp_a%0Ab.\(secret)"),
        ] { assertProblem(.incomplete, fields([name: value])) }
    }

    func testPlainHTTPStaysOffPublicNames() {
        for allowed in ["https://runtime.example", "http://10.0.0.2:57372", "http://[fe80::1]:57372", "http://laptop.local", "http://laptop"] {
            XCTAssertTrue(RemoteAddress.isAllowed(URL(string: allowed)!), allowed)
        }
        for refused in ["http://runtime.example", "HTTP://runtime.example.", "http://10.0.0.2.example", "http://1.2.3", "ftp://10.0.0.2"] {
            XCTAssertFalse(RemoteAddress.isAllowed(URL(string: refused)!), refused)
        }
    }

    func testRepeatedValuesAreRefused() {
        for (name, value) in [("as", "root%40laptop"), ("access", "full"), ("fp", pin), ("code", "akp_x.\(secret)")] {
            assertProblem(.incomplete, fields() + "&\(name)=\(value)")
        }
        assertProblem(.newerVersion, fields() + "&v=2")
    }

    func testNewerVersion() {
        assertProblem(.newerVersion, fields(["v": "3"]))
        assertProblem(.newerVersion, "v=3")
    }

    func testOtherText() {
        for text in ["", "hello", "https://pair?v=2", "agentkeeper://open?v=2"] {
            XCTAssertThrowsError(try PairingLink.parse(text)) { XCTAssertEqual($0 as? PairingLink.Problem, .notALink) }
        }
    }

    func testTokenLinksStillWork() throws {
        XCTAssertEqual(try parse("url=https%3A%2F%2F10.0.0.2%3A8765&token=ak_1&fp=\(pin)"), .token(baseURL: "https://10.0.0.2:8765", token: "ak_1", fingerprint: pin))
        XCTAssertEqual(try parse("url=http%3A%2F%2F10.0.0.2%3A8765&token=ak_1"), .token(baseURL: "http://10.0.0.2:8765", token: "ak_1", fingerprint: nil))
        assertProblem(.incomplete, "url=https%3A%2F%2F10.0.0.2&token=ak_1&fp=nonsense")
        assertProblem(.incomplete, "url=https%3A%2F%2F10.0.0.2")
    }
}
