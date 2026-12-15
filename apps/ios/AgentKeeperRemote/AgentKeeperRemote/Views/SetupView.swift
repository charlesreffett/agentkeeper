import SwiftUI

struct SetupView: View {
    @ObservedObject var config: AppConfig
    var onDismiss: (() -> Void)? = nil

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
