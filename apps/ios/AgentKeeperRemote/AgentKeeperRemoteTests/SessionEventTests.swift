import XCTest
@testable import AgentKeeperRemote

final class SessionEventTests: XCTestCase {
    private func items(_ topic: String, _ payload: [String: Any]) -> [SessionStreamItem] {
        SessionStreamItem.from(.init(topic: topic, payload: payload), sessionID: "s")
    }

    func testMessages() {
        let message: [String: Any] = ["type": "assistant", "message": ["content": [["type": "tool_use", "name": "TodoWrite", "id": "1", "input": [String: Any]()]]]]
        let found = items("session.event", ["sessionId": "s", "message": message, "activityLabel": "Planning"])
        XCTAssertEqual(found.count, 3)
        guard case .event = found.first, case .activity(let activity) = found.dropFirst().first, case .plan = found.last else { return XCTFail() }
        XCTAssertEqual(activity.label, "Planning")
        XCTAssertTrue(items("session.event", ["sessionId": "s", "message": message, "subagentProse": true]).isEmpty)
        XCTAssertTrue(items("session.event", ["sessionId": "s", "message": ["type": "result"]]).isEmpty)
        XCTAssertTrue(items("session.event", ["sessionId": "other", "message": message]).isEmpty)
    }

    func testStatusAndUsageHold() {
        let both = items("session.status", ["sessionLocalId": "s", "agentLocalId": "a", "status": "idle", "usageLimit": NSNull()])
        XCTAssertEqual(both.count, 2)
        guard case .status(let update) = both.first, case .usageLimit(let hold) = both.last else { return XCTFail() }
        XCTAssertEqual(update.status, "idle")
        XCTAssertNil(hold.hold)
        XCTAssertTrue(items("session.status", ["sessionLocalId": "s"]).isEmpty)
    }

    func testOtherTopics() {
        guard case .approvals = items("approvals.changed", ["sessionId": "s"]).first else { return XCTFail() }
        guard case .plan = items("plans.updated", [:]).first else { return XCTFail() }
        XCTAssertTrue(items("something.new", ["sessionId": "s"]).isEmpty)
    }

    func testLimits() {
        let limited = DeviceAccess(scopes: [.read, .control], maximum: .ask)
        XCTAssertTrue(limited.canDrive(nil))
        XCTAssertTrue(limited.canDrive("read"))
        XCTAssertTrue(limited.canDrive("ask"))
        XCTAssertFalse(limited.canDrive("edit"))
        XCTAssertFalse(limited.canDrive("something new"))
        XCTAssertNil(limited.watchOnlyReason("ask"))
        XCTAssertNotNil(limited.watchOnlyReason("full"))
        XCTAssertNotNil(DeviceAccess(scopes: [.read], maximum: .full).watchOnlyReason("read"))
        XCTAssertTrue(DeviceAccess.token.canDrive("full"))
        XCTAssertTrue(DeviceAccess.token.isAdmin)
    }
}
