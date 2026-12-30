import XCTest

/// Runs against real runtimes. Start it with apps/desktop/scripts/ios-e2e.cjs,
/// which plays the part of the computer's owner.
final class PairingE2ETests: XCTestCase {
    private let app = XCUIApplication()

    override func setUp() { continueAfterFailure = false }

    private func ask(_ step: String) async throws -> String {
        let control = try XCTUnwrap(ProcessInfo.processInfo.environment["AK_E2E_CONTROL"], "run apps/desktop/scripts/ios-e2e.cjs")
        var request = URLRequest(url: URL(string: "\(control)/\(step)")!, timeoutInterval: 60)
        request.httpMethod = "POST"
        let (data, response) = try await URLSession.shared.data(for: request)
        XCTAssertEqual((response as? HTTPURLResponse)?.statusCode, 200, step)
        return String(decoding: data, as: UTF8.self)
    }

    private func passed(_ what: String) {
        print("e2e: \(what)")
    }

    @MainActor
    private func shot(_ name: String) {
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    @MainActor
    private func text(_ part: String) -> XCUIElement {
        app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@ OR value CONTAINS %@", part, part)).firstMatch
    }

    @MainActor
    private func see(_ element: XCUIElement, _ what: String, timeout: TimeInterval = 20, line: UInt = #line) {
        let found = element.waitForExistence(timeout: timeout)
        if !found { shot("missing: \(what)") }
        XCTAssertTrue(found, "expected \(what)", line: line)
    }

    @MainActor
    private func open(_ link: String) {
        app.open(URL(string: link)!)
        see(app.navigationBars["Pair this phone"], "the pairing request")
    }

    @MainActor
    private func confirm() {
        let name = app.textFields["Phone name"]
        if name.exists {
            for _ in 0..<3 where !name.isHittable { app.swipeUp() }
            name.tap()
            name.press(forDuration: 1)
            if app.menuItems["Select All"].waitForExistence(timeout: 3) { app.menuItems["Select All"].tap() }
            name.typeText("Test phone")
        }
        app.navigationBars["Pair this phone"].buttons["Pair"].tap()
    }

    @MainActor
    private func startSession(_ prompt: String) {
        app.buttons["New session"].tap()
        see(app.buttons["Start"], "the composer")
        let editor = app.textViews.firstMatch
        see(editor, "the prompt")
        editor.tap()
        editor.typeText(prompt)
        let start = app.buttons["Start"]
        expectation(for: NSPredicate(format: "isEnabled == true"), evaluatedWith: start)
        waitForExpectations(timeout: 45)
        start.tap()
    }

    @MainActor
    private func send(_ message: String) {
        let field = app.descendants(matching: .any).matching(NSPredicate(format: "placeholderValue == %@", "Message…")).firstMatch
        see(field, "the message field")
        field.tap()
        field.typeText(message)
        app.buttons["Send"].tap()
    }

    @MainActor
    private func back() { app.navigationBars.buttons.firstMatch.tap() }

    @MainActor
    func testPhone() async throws {
        app.launch()
        see(text("Pair with a computer"), "setup")
        shot("01 setup")

        // A phone from before device keys, and its offer to pair again.
        open(try await ask("token-link"))
        shot("02 token request")
        confirm()
        see(app.buttons["runtime-menu"], "the sessions")
        see(text("full access on work"), "a session over the token connection")
        see(app.staticTexts["Pair this phone again"], "the offer to pair again")
        shot("03 token phone")
        passed("a token phone works and is offered a key")

        let identity = try await ask("identity")
        open(try await ask("limited-link"))
        see(text(identity), "whom the phone will act as")
        see(text("Start sessions, send messages, and answer approvals"), "the control scope")
        see(text("Sessions that ask before every edit and command"), "the session limit")
        XCTAssertFalse(text("Change settings, updates").exists)
        see(text("This replaces your saved connection"), "that the token connection goes")
        shot("04 limited request")
        confirm()
        see(app.buttons["runtime-menu"], "the sessions")
        XCTAssertEqual(app.buttons["runtime-menu"].value as? String, identity)
        see(text("full access on work"), "the list over the device connection")
        XCTAssertFalse(app.staticTexts["Pair this phone again"].exists)
        let count = try await ask("devices")
        XCTAssertEqual(count, "1")
        passed("the link showed the grant and paired")

        text("full access on work").tap()
        see(app.descendants(matching: .any)["watch-only"].firstMatch, "why this session can't be driven")
        shot("05 watch only")
        back()

        startSession("approval please")
        see(text("approval please"), "the new session in the list")
        shot("06 list")
        text("approval please").tap()
        see(app.buttons["Deny"], "the approval")
        XCTAssertFalse(app.buttons["Allow"].exists)
        shot("07 limited approval")
        app.buttons["Deny"].tap()
        see(text("approval denied"), "the refusal in the transcript")
        send("hello again")
        see(text("stub reply as"), "a reply")
        see(text("hello again"), "the message")
        shot("08 transcript")
        passed("listed, started, followed, denied, and sent")

        send("quota now")
        see(app.staticTexts["Usage limit reached"], "the usage limit")
        shot("08a usage limit")
        app.buttons["Dismiss"].firstMatch.tap()
        XCTAssertTrue(app.staticTexts["Usage limit reached"].waitForNonExistence(timeout: 20))
        send("badauth now")
        see(app.buttons["Dismiss"], "the error")
        shot("08b error")
        app.buttons["Dismiss"].firstMatch.tap()
        XCTAssertTrue(app.buttons["Dismiss"].waitForNonExistence(timeout: 20))
        shot("08c dismissed")
        send("still usable")
        see(text("still usable"), "a message after dismissing")
        back()
        passed("dismissed a usage limit and an error")

        // Pasted this time, and with everything allowed.
        app.buttons["Settings"].tap()
        app.buttons["Computers & Voice"].tap()
        let field = app.textFields["Paste pairing link"]
        see(field, "the paste field")
        field.tap()
        field.typeText(try await ask("admin-link") + "\n")
        see(app.navigationBars["Pair this phone"], "the pairing request over settings")
        see(text("do anything this account can"), "the admin scope")
        shot("09 admin request")
        confirm()
        // The new pairing starts over at the session list, with settings closed.
        see(app.buttons["New session"], "the sessions")
        shot("10 list with admin access")
        see(text("approval please"), "the same sessions")
        text("approval please").tap()
        send("approval once more")
        see(app.buttons["Allow"], "an approval this phone may give")
        shot("11 admin approval")
        app.buttons["Allow"].tap()
        see(text("whoami: "), "the command's result")
        back()
        passed("pasted link replaced the device, and it approved a command")

        open(try await ask("home-link"))
        confirm()
        see(text("full access on home"), "the second computer's session")
        XCTAssertFalse(text("full access on work").exists)
        shot("12 second computer")
        open(try await ask("used-link"))
        app.navigationBars["Pair this phone"].buttons["Pair"].tap()
        see(text("wrong, already used, or expired"), "why a used code fails")
        shot("13 used code")
        app.buttons["Cancel"].tap()
        passed("second computer saved, and a used code refused")

        text("full access on home").tap()
        see(text("stub reply as"), "the reply to keep offline")
        back()

        // Restart while disconnected so only the on-disk snapshot can supply the list and reply.
        _ = try await ask("stop-home")
        see(text("Can't reach"), "that the computer is away", timeout: 40)
        shot("14 unreachable")
        app.terminate()
        app.launch()
        see(text("full access on home"), "the saved session after a cold start")
        XCTAssertFalse(text("full access on work").exists)
        text("full access on home").tap()
        see(text("stub reply as"), "the saved conversation while offline")
        XCTAssertFalse(app.buttons["Send"].exists && app.buttons["Send"].isEnabled)
        back()
        see(text("Can't reach"), "the offline list", timeout: 40)
        passed("read a cached conversation after relaunching offline")
        _ = try await ask("start-home")
        XCTAssertTrue(text("Can't reach").waitForNonExistence(timeout: 60))
        see(text("full access on home"), "its sessions again")
        passed("reconnected after the runtime restarted")

        app.buttons["runtime-menu"].tap()
        shot("15 computers menu")
        // Both runtimes run as the same account here, so the first is the older one.
        app.buttons.matching(NSPredicate(format: "label == %@", identity)).firstMatch.tap()
        see(text("full access on work"), "the first computer again")
        _ = try await ask("revoke-phone")
        see(app.staticTexts["Phone Not Paired"], "that the phone was removed")
        shot("16 revoked")
        app.buttons["Forget this computer"].tap()
        see(text("full access on home"), "the computer that is left")
        passed("revoked phone says so, and the other computer still works")
    }
}
