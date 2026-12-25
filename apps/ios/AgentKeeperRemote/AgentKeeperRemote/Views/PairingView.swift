import SwiftUI
import UIKit

/// Asks before pairing. A link can come from anywhere, so nothing is sent to
/// the computer it names until the user agrees.
struct PairingView: View {
    @ObservedObject var store: RuntimeStore
    let link: PairingLink
    let onDone: () -> Void

    @State private var deviceName = UIDevice.current.name
    @State private var isPairing = false
    @State private var error: String?

    var body: some View {
        NavigationStack {
            Form {
                if let error {
                    Section { Text(error).font(.footnote).foregroundStyle(.red) }
                }
                switch link {
                case .device(let offer): deviceSections(offer)
                case .token(let offer): tokenSections(offer)
                }
                if let replaced = store.replaced(by: link) {
                    Section {
                        Label("This replaces your saved connection to \(replaced.name).", systemImage: "arrow.triangle.2.circlepath")
                            .font(.footnote)
                    }
                }
            }
            .navigationTitle("Pair this phone")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel", action: onDone).disabled(isPairing) }
                ToolbarItem(placement: .confirmationAction) {
                    if isPairing { ProgressView() } else { Button("Pair") { Task { await pair() } } }
                }
            }
            .interactiveDismissDisabled(isPairing)
        }
    }

    @ViewBuilder
    private func deviceSections(_ offer: DeviceOffer) -> some View {
        Section {
            VStack(alignment: .leading, spacing: 4) {
                Text("This phone will act as").font(.subheadline).foregroundStyle(.secondary)
                Text(offer.identity).font(.title3.weight(.semibold)).textSelection(.enabled)
            }
            .accessibilityElement(children: .combine)
            ForEach(offer.urls, id: \.self) { url in
                Text(SavedRuntime.hostAndPort(url) ?? url).font(.footnote.monospaced()).foregroundStyle(.secondary)
            }
        } footer: {
            Text("Continue only if you just created this code on that computer.")
        }
        Section("This phone will be able to") {
            ForEach(DeviceScope.allCases.filter(offer.access.scopes.contains), id: \.self) { scope in
                Label(scope.explanation, systemImage: "checkmark")
            }
        }
        if offer.access.canControl {
            Section("Sessions it can use") {
                Label(offer.access.maximum.explanation, systemImage: offer.access.maximum == .full ? "exclamationmark.triangle" : "hand.raised")
            }
        }
        Section {
            TextField("Phone name", text: $deviceName)
        } header: {
            Text("Phone name")
        } footer: {
            Text("Shown in the computer's list of paired devices, where you can remove this phone.")
        }
    }

    @ViewBuilder
    private func tokenSections(_ offer: TokenOffer) -> some View {
        Section {
            Text(SavedRuntime.hostAndPort(offer.baseURL) ?? offer.baseURL).font(.body.monospaced())
        } header: {
            Text("Connect to")
        } footer: {
            Text("This code holds an access token. Whoever has the token can do everything it allows, including running full-access sessions.")
        }
        if offer.baseURL.lowercased().hasPrefix("http://") { PlainHTTPWarning() }
    }

    private func pair() async {
        isPairing = true
        error = nil
        defer { isPairing = false }
        do {
            try await store.pair(link, deviceName: deviceName)
            onDone()
        } catch {
            self.error = error.localizedDescription
        }
    }
}

struct PlainHTTPWarning: View {
    var body: some View {
        Section {
            Label("This connection is not encrypted. Anyone on the same network can read your token and sessions. Turn on encryption in AgentKeeper's Sharing & access settings, then pair again.", systemImage: "exclamationmark.triangle.fill")
                .font(.footnote)
                .foregroundStyle(.orange)
        }
    }
}

extension View {
    /// Shows a pairing request over this view. Add it to every sheet too: only
    /// the view on top can present.
    func confirmsPairing(_ store: RuntimeStore) -> some View { modifier(PairingHost(store: store)) }
}

private struct PairingHost: ViewModifier {
    @ObservedObject var store: RuntimeStore
    @State private var id = UUID()

    private var isOnTop: Bool { store.pairingHosts.last == id }

    func body(content: Content) -> some View {
        content
            .onAppear { if !store.pairingHosts.contains(id) { store.pairingHosts.append(id) } }
            .onDisappear { store.pairingHosts.removeAll { $0 == id } }
            .sheet(item: Binding(
                get: { isOnTop ? store.pendingLink : nil },
                set: { if $0 == nil { store.pendingLink = nil } }
            )) { pending in
                PairingView(store: store, link: pending.link) { store.pendingLink = nil }
                    // A second link gets its own form.
                    .id(pending.id)
            }
            .alert("Can't use this pairing link", isPresented: Binding(
                get: { isOnTop && store.linkProblem != nil },
                set: { if !$0 { store.linkProblem = nil } }
            )) {
                Button("OK", role: .cancel) {}
            } message: {
                Text(store.linkProblem ?? "")
            }
    }
}

/// Takes the place of a computer's sessions while it can't be used.
struct RuntimeProblemView: View {
    @ObservedObject var store: RuntimeStore
    let runtime: SavedRuntime
    let problem: APIError

    @State private var isScanning = false
    @State private var showingSetup = false

    private var title: String {
        switch problem {
        case .certificateMismatch: return "Certificate Changed"
        case .incompatibleProtocol: return "Update Needed"
        default: return "Phone Not Paired"
        }
    }

    // Pairing again fixes everything but a version mismatch.
    private var offersPairing: Bool {
        if case .incompatibleProtocol = problem { return false }
        return true
    }

    private var offersRetry: Bool {
        switch problem {
        case .certificateMismatch, .incompatibleProtocol: return true
        default: return false
        }
    }

    var body: some View {
        ContentUnavailableView {
            Label(title, systemImage: "lock.slash")
        } description: {
            Text(runtime.name).font(.headline)
            Text(problem.localizedDescription)
        } actions: {
            if offersPairing {
                Button("Scan pairing code") { isScanning = true }.buttonStyle(.borderedProminent)
            }
            if offersRetry {
                Button("Try again") { Task { await store.retry(runtime.id) } }
            }
            Button("Forget this computer", role: .destructive) { store.forget(runtime.id) }
        }
        .toolbar {
            ToolbarItem(placement: .navigationBarLeading) {
                Button("Settings", systemImage: "gearshape") { showingSetup = true }
            }
            ToolbarItem(placement: .principal) { RuntimeMenu(store: store, title: "Sessions") { showingSetup = true } }
        }
        .navigationBarTitleDisplayMode(.inline)
        .scansPairingCode(store, isPresented: $isScanning)
        .sheet(isPresented: $showingSetup) {
            SetupView(store: store, onDismiss: { showingSetup = false })
        }
    }
}

/// Names the computer on screen and switches to another.
struct RuntimeMenu: View {
    @ObservedObject var store: RuntimeStore
    let title: String
    let onManage: () -> Void

    var body: some View {
        Menu {
            Picker("Computer", selection: Binding(get: { store.currentID ?? "" }, set: { store.select($0) })) {
                ForEach(store.runtimes) { Text($0.name).tag($0.id) }
            }
            Button("Manage computers", systemImage: "desktopcomputer", action: onManage)
        } label: {
            VStack(spacing: 0) {
                Text(title).font(.headline)
                HStack(spacing: 3) {
                    Text(store.current?.name ?? "").lineLimit(1).truncationMode(.middle)
                    Image(systemName: "chevron.down").font(.caption2.weight(.bold))
                }
                .font(.caption)
                .foregroundStyle(.secondary)
            }
            // The bar would let a long name run under its buttons.
            .frame(maxWidth: 180)
        }
        .foregroundStyle(.primary)
        .accessibilityLabel("Computer")
        .accessibilityValue(store.current?.name ?? "")
        .accessibilityIdentifier("runtime-menu")
    }
}

extension View {
    func scansPairingCode(_ store: RuntimeStore, isPresented: Binding<Bool>) -> some View {
        modifier(ScannerHost(store: store, isPresented: isPresented))
    }
}

private struct ScannerHost: ViewModifier {
    @ObservedObject var store: RuntimeStore
    @Binding var isPresented: Bool
    @State private var scanned: PairingLink?

    func body(content: Content) -> some View {
        content.sheet(isPresented: $isPresented, onDismiss: {
            // The request can only appear once the camera is out of the way.
            if let scanned { store.pendingLink = .init(link: scanned) }
            scanned = nil
        }) {
            PairingScannerView { scanned = $0 }
        }
    }
}
