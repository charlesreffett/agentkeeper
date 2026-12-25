import SwiftUI

struct ContentView: View {
    @ObservedObject var store: RuntimeStore

    var body: some View {
        Group {
            if let runtime = store.current {
                NavigationStack {
                    if let problem = store.problems[runtime.id] {
                        RuntimeProblemView(store: store, runtime: runtime, problem: problem)
                    } else {
                        SessionsListView(store: store, client: store.client(for: runtime))
                    }
                }
                // Another computer, or a new pairing, starts from a clean slate.
                .id(runtime.id + (runtime.device?.id ?? ""))
            } else {
                SetupView(store: store)
            }
        }
        .confirmsPairing(store)
        .onOpenURL { store.open($0.absoluteString) }
    }
}
