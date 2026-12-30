import SwiftUI

struct SetupView: View {
    @ObservedObject var store: RuntimeStore
    var onDismiss: (() -> Void)? = nil

    @State private var kokoro: KokoroStatus?
    @State private var kokoroRequest = false
    @State private var kokoroError: String?
    @State private var linkField = ""
    @State private var urlField = ""
    @State private var keyField = ""
    @State private var fingerprintField = ""
    @State private var enteringToken = false
    @State private var isScanning = false
    @State private var isValidating = false
    @State private var error: String? = nil
    @State private var renaming: SavedRuntime?
    @State private var nameField = ""
    @State private var forgetting: SavedRuntime?

    @AppStorage("desktopOutput") var desktopOutput = false
    @AppStorage("autoSendTranscripts") var autoSend = false
    @AppStorage("backgroundConversation") var backgroundVoice = false
    @AppStorage("autoReadReplies") var autoRead = false
    @AppStorage("desktopInput") var desktopInput = false

    private var client: APIClient? { store.current.map(store.client(for:)) }

    var body: some View {
        NavigationStack {
            Form {
                if !store.runtimes.isEmpty { computers }
                pairing
                Section("Voice") {
                    Toggle("Use desktop engine for dictation",isOn:$desktopInput)
                    Toggle("Use desktop speech output",isOn:$desktopOutput)
                    Toggle("Send transcripts automatically in conversation",isOn:$autoSend)
                    Toggle("Keep conversation running in background",isOn:$backgroundVoice)
                    Toggle("Read replies automatically",isOn:$autoRead)
                }
                Section("Offline") {
                    NavigationLink("Storage") { SessionCacheSettingsView() }
                }
                if let client {
                    Section("Kokoro on desktop") {
                        Text("Requires Docker running on your computer. Setup downloads the CPU image. Audio plays on this phone using the desktop server.")
                            .font(.footnote)
                        if !client.access.isAdmin {
                            Text("Changing it needs a phone paired with admin access.").font(.footnote).foregroundStyle(.secondary)
                        }
                        if let status = kokoro {
                            if status.state == "running" || status.state == "stopped" {
                                Label("Set up", systemImage: "checkmark.circle.fill")
                            } else if status.state == "missing", client.access.isAdmin {
                                Button("Set up local Kokoro") { Task { await manageKokoro("setup") } }
                                    .disabled(status.busy || kokoroRequest)
                            }
                            if status.busy {
                                ProgressView(status.stageLabel)
                                if let seconds = status.elapsedSeconds { Text("\(seconds)s elapsed").font(.caption) }
                            } else { Text(status.stageLabel) }
                            if let progress = status.progress { Text(progress).font(.caption.monospaced()) }
                            if let message = status.message { Text(message).foregroundStyle(.red) }
                            if client.access.isAdmin {
                                Button("Start") { Task { await manageKokoro("start") } }
                                    .disabled(status.busy || kokoroRequest || status.state != "stopped")
                                Button("Stop") { Task { await manageKokoro("stop") } }
                                    .disabled(status.busy || kokoroRequest || status.state != "running")
                                Button("Use Kokoro for desktop speech output") { Task { await manageKokoro("use") } }
                                    .disabled(status.busy || kokoroRequest || status.state != "running" || status.message != nil)
                            }
                        }
                        if let kokoroError { Text(kokoroError).foregroundStyle(.red).font(.footnote) }
                    }
                }
            }
            .navigationTitle(store.runtimes.isEmpty ? "Setup" : "Settings")
            .toolbar {
                if onDismiss != nil {
                    ToolbarItem(placement: .confirmationAction) { Button("Done") { onDismiss?() } }
                }
            }
            .task(id: store.currentID) {
                kokoro = nil
                kokoroError = nil
                while !Task.isCancelled {
                    if let client {
                        do {
                            kokoro = try await client.kokoroStatus()
                            kokoroError = nil
                        } catch { kokoroError = error.localizedDescription }
                    }
                    try? await Task.sleep(for: .seconds(2))
                }
            }
            .alert("Rename computer", isPresented: Binding(get: { renaming != nil }, set: { if !$0 { renaming = nil } })) {
                TextField("Name", text: $nameField)
                Button("Cancel", role: .cancel) {}
                Button("Save") { if let renaming { store.rename(renaming.id, to: nameField) } }
            }
            .confirmationDialog(
                "Forget \(forgetting?.name ?? "")?",
                isPresented: Binding(get: { forgetting != nil }, set: { if !$0 { forgetting = nil } }),
                titleVisibility: .visible
            ) {
                Button("Forget", role: .destructive) { if let forgetting { store.forget(forgetting.id) } }
            } message: {
                Text(forgetting?.usesToken == true
                     ? "Drafts for it are deleted. Its access token keeps working until you revoke it on the computer."
                     : "Drafts for it are deleted. You need a new pairing code to connect again.")
            }
            .scansPairingCode(store, isPresented: $isScanning)
        }
        .confirmsPairing(store)
    }

    private var computers: some View {
        Section {
            ForEach(store.runtimes) { runtime in
                Button { store.select(runtime.id) } label: {
                    HStack {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(runtime.name).foregroundStyle(.primary)
                            Text(subtitle(runtime)).font(.caption).foregroundStyle(.secondary)
                        }
                        Spacer()
                        if store.problems[runtime.id] != nil {
                            Image(systemName: "exclamationmark.triangle.fill").foregroundStyle(.orange).accessibilityLabel("Needs attention")
                        }
                        if runtime.id == store.currentID {
                            Image(systemName: "checkmark").foregroundStyle(.tint).accessibilityLabel("Selected")
                        }
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .swipeActions {
                    Button("Forget", role: .destructive) { forgetting = runtime }
                    Button("Rename") { rename(runtime) }
                }
                .contextMenu {
                    Button("Rename", systemImage: "pencil") { rename(runtime) }
                    Button("Forget", systemImage: "trash", role: .destructive) { forgetting = runtime }
                }
            }
        } header: {
            Text("Computers")
        } footer: {
            Text("This phone connects to each computer directly.")
        }
    }

    private func subtitle(_ runtime: SavedRuntime) -> String {
        let place = runtime.identity.map { $0 == runtime.name ? runtime.address : "\($0), \(runtime.address)" } ?? runtime.address
        return runtime.usesToken ? "\(place) · Access token" : place
    }

    private func rename(_ runtime: SavedRuntime) {
        nameField = runtime.name
        renaming = runtime
    }

    @ViewBuilder
    private var pairing: some View {
        Section {
            Button("Scan pairing code", systemImage: "qrcode.viewfinder") { isScanning = true }
            HStack {
                TextField("Paste pairing link", text: $linkField)
                    .keyboardType(.URL)
                    .autocorrectionDisabled()
                    .textInputAutocapitalization(.never)
                    .submitLabel(.continue)
                    .onSubmit(useLink)
                if linkField.isEmpty {
                    PasteButton(payloadType: String.self) { texts in
                        Task { @MainActor in linkField = texts.first ?? ""; useLink() }
                    }
                    .labelStyle(.iconOnly)
                } else {
                    Button("Continue", action: useLink)
                }
            }
        } header: {
            Text(store.runtimes.isEmpty ? "Pair with a computer" : "Add a computer")
        } footer: {
            Text("In AgentKeeper on your computer, open Settings, Sharing & access, and pair a device. On a server, run agentkeeperd pair.")
        }
        Section {
            DisclosureGroup("Use an access token", isExpanded: $enteringToken) {
                TextField("URL (e.g. https://192.168.1.10:57372)", text: $urlField)
                    .keyboardType(.URL)
                    .autocorrectionDisabled()
                    .textInputAutocapitalization(.never)
                SecureField("Access token", text: $keyField)
                    .autocorrectionDisabled()
                    .textInputAutocapitalization(.never)
                TextField("Certificate fingerprint (optional)", text: $fingerprintField)
                    .font(.footnote.monospaced())
                    .autocorrectionDisabled()
                    .textInputAutocapitalization(.never)
                Button("Connect") { Task { await validate() } }
                    .disabled(urlField.isEmpty || keyField.isEmpty || isValidating)
            }
            if let error { Text(error).foregroundStyle(.red).font(.footnote) }
        } footer: {
            if enteringToken { Text("For computers that can't pair by code. The fingerprint is needed only for a self-signed certificate.") }
        }
        if enteringToken && usesPlainHTTP { PlainHTTPWarning() }
    }

    private func useLink() {
        let text = linkField
        // It is a secret, and good for one use.
        linkField = ""
        guard !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return }
        store.open(text)
    }

    @MainActor
    private func manageKokoro(_ action: String) async {
        guard let client else { return }
        kokoroRequest = true
        defer { kokoroRequest = false }
        do {
            kokoro = try await client.kokoroAction(action)
            kokoroError = nil
            if action == "use" { desktopOutput = true }
        } catch { kokoroError = error.localizedDescription }
    }

    private var address: String {
        var text = urlField.trimmingCharacters(in: .whitespacesAndNewlines)
        while text.hasSuffix("/") { text.removeLast() }
        return text
    }

    private var usesPlainHTTP: Bool { address.lowercased().hasPrefix("http://") }

    @MainActor
    private func validate() async {
        error = nil
        let pin = normalizedFingerprint(fingerprintField)
        let hasPin = !fingerprintField.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        if hasPin && pin == nil {
            error = "The certificate fingerprint must be 64 hexadecimal characters."
            return
        }
        if hasPin && usesPlainHTTP {
            error = "A certificate fingerprint needs an https address."
            return
        }
        isValidating = true
        defer { isValidating = false }
        do {
            try await store.add(baseURL: address, token: keyField, fingerprint: pin)
            (urlField, keyField, fingerprintField, enteringToken) = ("", "", "", false)
            onDismiss?()
        } catch {
            self.error = "Cannot connect: \(error.localizedDescription)"
        }
    }
}
