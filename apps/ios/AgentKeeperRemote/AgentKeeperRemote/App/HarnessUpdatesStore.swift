import Foundation

// Shared so the sessions-list banner and the updates screen read one
// snapshot; the desktop pushes every change over the socket.
@MainActor
final class HarnessUpdatesStore: ObservableObject {
    static let shared = HarnessUpdatesStore()

    @Published private(set) var snapshot: HarnessUpdatesSnapshot? = nil
    @Published private(set) var isChecking = false
    @Published var error: String? = nil

    var harnesses: [HarnessVersionState] { snapshot?.harnesses ?? [] }
    var outdated: [HarnessVersionState] { harnesses.filter(\.isOutdated) }
    var updating: [HarnessVersionState] { harnesses.filter(\.isUpdating) }
    var oneTapUpdatable: [HarnessVersionState] { outdated.filter { $0.canUpdate && !$0.isUpdating } }

    func load(client: APIClient) async {
        do {
            snapshot = try await client.harnessUpdates()
        } catch let e as APIError {
            // Desktop builds before harness updates answer 404; show nothing.
            if case .notFound = e { snapshot = nil } else { error = e.errorDescription }
        } catch {
            self.error = error.localizedDescription
        }
    }

    func watch(config: AppConfig) async {
        let ws = WebSocketClient()
        let stream = await ws.connectHarnessUpdates(baseURL: config.baseURL, secretKey: config.secretKey)
        for await next in stream {
            snapshot = next
        }
    }

    func check(client: APIClient) async {
        isChecking = true
        error = nil
        do {
            snapshot = try await client.checkHarnessUpdates()
        } catch let e as APIError {
            error = e.errorDescription
        } catch {
            self.error = error.localizedDescription
        }
        isChecking = false
    }

    // The desktop runs queued updates one at a time.
    func update(_ ids: [String], client: APIClient) async {
        error = nil
        for id in ids {
            do {
                try await client.startHarnessUpdate(harnessId: id)
            } catch let e as APIError {
                error = e.errorDescription
            } catch {
                self.error = error.localizedDescription
            }
        }
    }
}
