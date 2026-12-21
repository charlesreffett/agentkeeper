import SwiftUI

struct SetupView: View {
    @ObservedObject var config: AppConfig
    var onDismiss: (() -> Void)? = nil

    @State private var kokoro: KokoroStatus?
    @State private var kokoroRequest = false
    @State private var kokoroError: String?
    @State private var urlField = ""
    @State private var keyField = ""
    @State private var fingerprintField = ""
    @State private var isScanning = false
    @State private var isValidating = false
    @State private var error: String? = nil

    @AppStorage("desktopOutput") var desktopOutput = false
    @AppStorage("autoSendTranscripts") var autoSend = false
    @AppStorage("backgroundConversation") var backgroundVoice = false
    @AppStorage("autoReadReplies") var autoRead = false
    @AppStorage("desktopInput") var desktopInput = false
    var body: some View {
        NavigationStack {
            Form {
                Section("Voice") {
                    Toggle("Use desktop engine for dictation",isOn:$desktopInput)
                    Toggle("Use desktop speech output",isOn:$desktopOutput)
                    Toggle("Send transcripts automatically in conversation",isOn:$autoSend)
                    Toggle("Keep conversation running in background",isOn:$backgroundVoice)
                    Toggle("Read replies automatically",isOn:$autoRead)
                }
                if !config.secretKey.isEmpty {
                    Section("Kokoro on desktop") {
                        Text("Requires Docker running on your computer. Setup downloads the CPU image. Audio plays on this phone using the desktop server.")
                            .font(.footnote)
                        if let status = kokoro {
                            if status.state == "running" || status.state == "stopped" {
                                Label("Set up", systemImage: "checkmark.circle.fill")
                            } else if status.state == "missing" {
                                Button("Set up local Kokoro") { Task { await manageKokoro("setup") } }
                                    .disabled(status.busy || kokoroRequest)
                            }
                            if status.busy {
                                ProgressView(status.stageLabel)
                                if let seconds = status.elapsedSeconds { Text("\(seconds)s elapsed").font(.caption) }
                            } else { Text(status.stageLabel) }
                            if let progress = status.progress { Text(progress).font(.caption.monospaced()) }
                            if let message = status.message { Text(message).foregroundStyle(.red) }
                            Button("Start") { Task { await manageKokoro("start") } }
                                .disabled(status.busy || kokoroRequest || status.state != "stopped")
                            Button("Stop") { Task { await manageKokoro("stop") } }
                                .disabled(status.busy || kokoroRequest || status.state != "running")
                            Button("Use Kokoro for desktop speech output") { Task { await manageKokoro("use") } }
                                .disabled(status.busy || kokoroRequest || status.state != "running" || status.message != nil)
                        }
                        if let kokoroError { Text(kokoroError).foregroundStyle(.red).font(.footnote) }
                    }
                }
                Section {
                    Button("Scan pairing code", systemImage: "qrcode.viewfinder") { isScanning = true }
                        .disabled(isValidating)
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
                } header: {
                    Text("Desktop Server")
                } footer: {
                    Text("In AgentKeeper on your computer, open Settings, Sharing & access, then Pair a phone. The fingerprint is needed only for a self-signed certificate.")
                }
                if usesPlainHTTP {
                    Section {
                        Label("This connection is not encrypted. Anyone on the same network can read your token and sessions. Turn on encryption in AgentKeeper's Sharing & access settings, then pair again.", systemImage: "exclamationmark.triangle.fill")
                            .font(.footnote)
                            .foregroundStyle(.orange)
                    }
                }
                if let error {
                    Section {
                        Text(error).foregroundStyle(.red).font(.footnote)
                    }
                }
            }
            .navigationTitle("Setup")
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") { Task { await validate() } }
                        .disabled(urlField.isEmpty || keyField.isEmpty || isValidating)
                }
                if onDismiss != nil {
                    ToolbarItem(placement: .cancellationAction) {
                        Button("Cancel") { onDismiss?() }
                    }
                }
            }
            .task {
                while !Task.isCancelled {
                    if !config.secretKey.isEmpty {
                        do {
                            kokoro = try await APIClient(config: config).kokoroStatus()
                            kokoroError = nil
                        } catch { kokoroError = error.localizedDescription }
                    }
                    try? await Task.sleep(for: .seconds(2))
                }
            }
            .onAppear {
                urlField = config.baseURL
                keyField = config.secretKey
                fingerprintField = config.fingerprint ?? ""
            }
            .sheet(isPresented: $isScanning) {
                PairingScannerView { link in
                    urlField = link.baseURL
                    keyField = link.token
                    fingerprintField = link.fingerprint ?? ""
                    Task { await validate() }
                }
            }
        }
    }

    @MainActor
    private func manageKokoro(_ action: String) async {
        kokoroRequest = true
        defer { kokoroRequest = false }
        do {
            kokoro = try await APIClient(config: config).kokoroAction(action)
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
            try await APIClient.check(baseURL: address, token: keyField, fingerprint: pin)
            config.save(baseURL: address, secretKey: keyField, fingerprint: pin)
            onDismiss?()
        } catch {
            self.error = "Cannot connect: \(error.localizedDescription)"
        }
    }
}
