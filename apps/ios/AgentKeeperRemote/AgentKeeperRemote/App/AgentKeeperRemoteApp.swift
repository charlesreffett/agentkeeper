import SwiftUI

@main
struct AgentKeeperRemoteApp: App {
    @StateObject private var store = RuntimeStore.shared

    var body: some Scene {
        WindowGroup {
            ContentView(store: store)
        }
    }
}
