import Foundation

// One per computer, shared by the sessions-list banner and the updates screen;
// the runtime pushes every change.
@MainActor
final class HarnessUpdatesStore: ObservableObject {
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

    func watch(client: APIClient) async {
        var retry = Backoff()
        while !Task.isCancelled {
            if let stream = try? await client.harnessUpdateChanges() {
                retry.reset()
                for await next in stream { snapshot = next }
            }
            await retry.wait()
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

/// Waits longer after each failure in a row, up to half a minute.
struct Backoff {
    private var seconds: UInt64 = 1

    mutating func reset() { seconds = 1 }

    mutating func wait() async {
        try? await Task.sleep(nanoseconds: seconds * 1_000_000_000)
        seconds = min(30, seconds * 2)
    }
}
