import SwiftUI
import AVFoundation
import PhotosUI
import UIKit

@MainActor
struct SessionDetailView: View {
    let session: SessionSummary
    let client: APIClient

    @State private var detail: SessionDetail? = nil
    @State private var events: [LiveEvent] = []
    @AppStorage("desktopInput") var desktopInput = false
    @Environment(\.scenePhase) var scenePhase
    @AppStorage("desktopOutput") var desktopOutput = false
    @AppStorage("autoSendTranscripts") var autoSend = false
    @AppStorage("backgroundConversation") var backgroundVoice = false
    @AppStorage("autoReadReplies") var autoRead = false
    @StateObject private var playback = VoicePlayback()
    @State private var conversation = false
    @State private var fluent = false
    @State private var review = ""
    @State private var reply:[String] = []
    @StateObject private var dictation = Dictation()
    @State private var inputText = ""
    @State private var wsState: WSState = .connecting
    @State private var error: String? = nil
    @State private var didInitialScroll = false
    @State private var hasMoreOlder = false
    @State private var cachedPartial = false
    @State private var hasCachedHistory = false
    @State private var loadingOlder = false
    @State private var suppressBottomScroll = false
    @State private var agentStatuses: [String: SessionStatus] = [:]
    @State private var agentErrors: [String: String] = [:]
    @State private var liveTitle: String? = nil
    // Bridges the gap between tapping Send and the desktop's first status push.
    @State private var awaitingRunStart = false
    @State private var liveActivity: String? = nil
    @State private var sessionPlan: SessionPlan? = nil
    @State private var targetAgent: AgentSummary?
    @State private var showingPlan = false
    @State private var commands: [Invocable] = []
    @State private var attachments: [AttachmentPayload] = []
    @State private var photoItems: [PhotosPickerItem] = []
    @State private var activePanel: ComposerPanel? = nil
    // Keyed by agent: each queue push replaces one agent's whole queue.
    @State private var queuesByAgent: [String: [QueuedMessage]] = [:]
    @State private var usageHolds: [String: UsageLimitHold] = [:]
    @State private var approvals: [Approval] = []
    @State private var approvalBusyId: String? = nil
    @State private var approvalError: String? = nil
    @State private var usageBusyAgent: String? = nil
    @State private var usageError: String? = nil
    @State private var queueBusyId: String? = nil
    @State private var queueError: String? = nil
    @State private var editingQueued: QueuedMessage? = nil
    @State private var editText = ""
    @State private var showingDeliveryChoices = false
    @FocusState private var inputFocused: Bool

    // `events` now holds only a fetched window — the latest page on open, grown
    // toward the top as the user pulls in older pages. Memory is bounded to what's
    // been fetched rather than the whole transcript.
    private static let pageSize = 25

    enum WSState { case connecting, connected, disconnected }

    // Until the session loads, the list's reading stands in.
    private var watchOnlyReason: String? { client.access.watchOnlyReason(detail?.access ?? session.access) }

    // Live tool-only turns have no prose — drop them so the chat reads cleanly.
    // Image-only user messages still render (attachment with no caption).
    private var visibleEvents: [LiveEvent] {
        events.filter {
            $0.activity != nil
                || !$0.displayText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                || !$0.imageDatas.isEmpty
        }
    }

    private var sessionStatus: SessionStatus {
        agentStatuses.isEmpty
            ? SessionStatus(raw: detail?.status ?? session.status)
            : SessionStatus.rollUp(Array(agentStatuses.values))
    }

    private var isRunning: Bool { awaitingRunStart || sessionStatus.isActive }

    // The usage-limit banner already explains a limit error.
    private var visibleError: String? {
        guard sessionStatus == .error, usageHolds.isEmpty else { return nil }
        let entryId = detail?.agents.first(where: { $0.isEntryPoint })?.localId
        return entryId.flatMap { agentErrors[$0] } ?? agentErrors.values.first ?? "The session stopped with an error."
    }

    private func applyAgents(_ agents: [AgentSummary]) {
        agentStatuses = Dictionary(uniqueKeysWithValues: agents.map { ($0.localId, SessionStatus(raw: $0.status)) })
    }

    private var queuedMessages: [QueuedMessage] {
        queuesByAgent.values.flatMap { $0 }.sorted { $0.createdAt < $1.createdAt }
    }

    // Inline picker: shown while the user types a `/<prefix>` with no space yet.
    private var slashSuggestions: [Invocable] {
        guard inputText.hasPrefix("/") else { return [] }
        let word = String(inputText.dropFirst())
        guard !word.contains(" "), !word.contains("\n") else { return [] }
        let q = word.lowercased()
        if q.isEmpty { return commands }
        return commands.filter { $0.name.lowercased().hasPrefix(q) }
    }

    var body: some View {
        VStack(spacing: 0) {
            if wsState == .connecting {
                HStack {
                    ProgressView().frame(width: 16, height: 16)
                    Text("Connecting…").font(.caption).foregroundStyle(.secondary)
                }
                .padding(8)
                .frame(maxWidth: .infinity)
                .background(Color.yellow.opacity(0.15))
            } else if wsState == .disconnected {
                VStack(spacing: 3) {
                    HStack {
                        Text("Disconnected").font(.caption).foregroundStyle(.secondary)
                        Spacer()
                        Text("Showing saved state").font(.caption)
                    }
                    if cachedPartial {
                        Text("Some older messages are not saved offline.")
                            .font(.caption2).foregroundStyle(.secondary)
                    } else if !hasCachedHistory {
                        Text("No conversation history is saved on this phone.")
                            .font(.caption2).foregroundStyle(.secondary)
                    }
                }
                .padding(8)
                .frame(maxWidth: .infinity)
                .background(Color.red.opacity(0.1))
            }

            if let error {
                HStack(alignment: .top) {
                    Text(error).font(.caption).foregroundStyle(.red).lineLimit(3)
                    Spacer()
                    Button("Dismiss") { self.error = nil }.font(.caption)
                }
                .padding(10)
                .background(Color.red.opacity(0.08))
            }

            if let sessionPlan, !sessionPlan.isEmpty {
                PlanProgressStrip(plan: sessionPlan) { showingPlan = true }
                Divider()
            }

            stoppedBanner

            handoffBanners

            ScrollViewReader { proxy in
                ScrollView {
                    // Plain VStack, not LazyVStack: a chat is a finite list of
                    // text-only turns, and lazy rows that aren't measured until they
                    // scroll on-screen made scrollTo land short and the view open
                    // blank. Eager layout makes scrollTo("bottom") land first try.
                    VStack(alignment: .leading, spacing: 8) {
                        if hasMoreOlder {
                            Button {
                                Task { await loadOlder(proxy) }
                            } label: {
                                if loadingOlder {
                                    ProgressView().frame(width: 16, height: 16)
                                } else {
                                    Text("Load older messages")
                                }
                            }
                            .font(.caption)
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 4)
                            .disabled(loadingOlder || wsState != .connected)
                        }
                        ForEach(visibleEvents) { event in
                            if let activity = event.activity {
                                ActivityRow(activity: activity)
                            } else {
                                EventBubble(event: event)
                                    .contextMenu {
                                        if let chunks = event.speakable,!chunks.isEmpty {
                                            Button("Read aloud"){speak(chunks)}
                                        }
                                    }
                            }
                        }
                        if isRunning, let liveActivity {
                            HStack(spacing: 8) {
                                ProgressView().controlSize(.small)
                                Text(liveActivity)
                                    .font(.caption.monospaced())
                                    .foregroundStyle(.secondary)
                                    .lineLimit(1)
                                    .truncationMode(.middle)
                            }
                            .padding(.horizontal, 4)
                        }
                        Color.clear
                            .frame(height: 1)
                            .id("bottom")
                    }
                    .padding()
                }
                .scrollDismissesKeyboard(.interactively)
                .simultaneousGesture(TapGesture().onEnded {
                    inputFocused = false
                    if activePanel != nil {
                        withAnimation(.snappy(duration: 0.2)) { activePanel = nil }
                    }
                })
                .onChange(of: visibleEvents.count) { _, _ in
                    // A prepended older page also changes this count; suppressBottomScroll
                    // tells us to keep position there instead of yanking to the bottom.
                    if suppressBottomScroll { return }
                    // First settle = jump without animation so the view opens at the
                    // latest message; later live appends animate. Defer past the
                    // current frame: history bulk-load + WS appends can change the
                    // count several times per frame, and scrolling synchronously trips
                    // "tried to update multiple times per frame".
                    let animated = didInitialScroll
                    didInitialScroll = true
                    Task { @MainActor in
                        if animated {
                            withAnimation { proxy.scrollTo("bottom", anchor: .bottom) }
                        } else {
                            proxy.scrollTo("bottom", anchor: .bottom)
                        }
                    }
                }
            }

            if !slashSuggestions.isEmpty {
                Divider()
                ScrollView {
                    VStack(alignment: .leading, spacing: 0) {
                        ForEach(slashSuggestions) { item in
                            InvocableOptionRow(item: item) {
                                inputText = "/\(item.name) "
                                inputFocused = true
                            }
                            .padding(.horizontal, 8)
                            Divider()
                        }
                    }
                }
                .frame(maxHeight: 180)
                .background(Color(.secondarySystemBackground))
            }

            if !queuedMessages.isEmpty || queueError != nil {
                Divider()
                queueSection
            }

            Divider()

            if let watchOnlyReason {
                Label(watchOnlyReason, systemImage: "eye")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                    .padding(16)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(.bar)
                    .accessibilityIdentifier("watch-only")
            } else {
                composerBar
            }
        }
        .navigationTitle(title)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .principal) {
                VStack(spacing: 0) {
                    Text(title)
                        .font(.headline)
                        .lineLimit(1)
                    SessionStatusLabel(status: sessionStatus, held: !usageHolds.isEmpty, computer: client.runtime.name)
                }
            }
        }
        .onChange(of: photoItems) { _, items in
            guard !items.isEmpty else { return }
            Task { await appendPhotos(items) }
        }
        .task {
            await loadDetail()
            await startWebSocket()
        }
        .sheet(item: $targetAgent) { agent in
            SwitchHarnessView(client: client, sessionID: agent.localId, current: agent.harnessId ?? detail?.harnessId) {
                activePanel = nil
                await loadDetail()
            }
        }
        .sheet(isPresented: $showingPlan) {
            if let sessionPlan {
                PlanProgressSheet(plan: sessionPlan)
            }
        }
        .alert("Edit queued message", isPresented: Binding(
            get: { editingQueued != nil },
            set: { if !$0 { editingQueued = nil } }
        )) {
            TextField("Message", text: $editText, axis: .vertical)
            Button("Cancel", role: .cancel) { editingQueued = nil }
            Button("Save") {
                if let message = editingQueued { saveQueuedEdit(message) }
            }
        }
        .confirmationDialog(
            "Send while the agent is working",
            isPresented: $showingDeliveryChoices,
            titleVisibility: .visible
        ) {
            Button("Steer current turn") { sendInput(delivery: .steer) }
            Button("Queue after current turn") { sendInput(delivery: .queue) }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("Steer redirects the active work. Queue waits for it to finish.")
        }
    }

    @ViewBuilder
    private var stoppedBanner: some View {
        if let visibleError {
            VStack(alignment: .leading, spacing: 6) {
                HStack(alignment: .top) {
                    Label(visibleError, systemImage: "exclamationmark.triangle.fill")
                        .foregroundStyle(.red)
                        .lineLimit(3)
                    Spacer()
                    if watchOnlyReason == nil {
                        Button("Dismiss") { dismissError(session.localId) }
                            .disabled(usageBusyAgent != nil || wsState != .connected)
                            .accessibilityHint("Clears this notice without continuing")
                    }
                }
                if let usageError { Text(usageError).foregroundStyle(.red) }
            }
            .font(.caption)
            .padding(10)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Color.red.opacity(0.08))
        }
    }

    @ViewBuilder
    private var handoffBanners: some View {
        ForEach(approvals) { approval in
            ApprovalCard(
                approval: approval,
                agentLabel: approval.agentLabel ?? agentLabel(approval.agentLocalId),
                busy: approvalBusyId == approval.id,
                error: approvalError,
                canDecide: client.access.canControl && wsState == .connected,
                canExplain: watchOnlyReason == nil && wsState == .connected,
                onDecide: { option, reason in decideApproval(approval, option: option, reason: reason) }
            )
        }
        if let solo = detail?.agents.first(where: { $0.handoff?.solo == true }) {
            Button("Team paused · \(solo.roleName ?? "Solo") · \(solo.harnessId ?? "Switch harness")") { targetAgent = solo }
                .font(.caption)
                .disabled(isRunning || watchOnlyReason != nil || wsState != .connected)
        }
        if !usageHolds.isEmpty {
            UsageLimitBanner(
                holds: usageHolds.values.sorted { $0.agentLocalId < $1.agentLocalId },
                agentLabel: agentLabel,
                canAct: watchOnlyReason == nil && wsState == .connected,
                onSwitch: usageSwitchAction,
                busyAgent: usageBusyAgent,
                error: usageError,
                onToggle: { hold, enabled in
                    runUsageAction(hold.agentLocalId) {
                        let updated = try await client.setUsageLimitAutoContinue(agentLocalId: hold.agentLocalId, enabled: enabled)
                        usageHolds[updated.agentLocalId] = updated
                    }
                },
                onContinue: { hold in
                    runUsageAction(hold.agentLocalId) {
                        try await client.continueAfterUsageLimit(agentLocalId: hold.agentLocalId)
                    }
                },
                onDismiss: { hold in dismissError(hold.agentLocalId) }
            )
        }
    }

    // Typed separately: an inline optional-closure ternary inside `body` blew the type checker's time budget.
    private var usageSwitchAction: ((UsageLimitHold) -> Void)? {
        guard detail?.supportsHandoff == true else { return nil }
        return { hold in
            targetAgent = detail?.agents.first { $0.localId == hold.agentLocalId }
        }
    }

    private var queueSection: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack {
                Text("Queued")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(.secondary)
                Spacer()
                if watchOnlyReason == nil, wsState == .connected, queuedMessages.contains(where: { $0.isHeld }) {
                    Button("Send now") {
                        runQueueAction("send-now") { try await client.sendQueuedNow(sessionId: session.localId) }
                    }
                    .font(.caption.weight(.semibold))
                    .disabled(queueBusyId != nil)
                }
            }
            if let queueError {
                Text(queueError)
                    .font(.caption)
                    .foregroundStyle(.red)
            }
            ForEach(queuedMessages) { message in
                QueuedMessageRow(
                    message: message,
                    busy: queueBusyId == message.id,
                    canChange: watchOnlyReason == nil && wsState == .connected,
                    onEdit: {
                        editText = message.text
                        editingQueued = message
                    },
                    onDelete: {
                        runQueueAction(message.id) { try await client.removeQueued(id: message.id) }
                    }
                )
                .disabled(queueBusyId != nil)
            }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 8)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color(.secondarySystemBackground))
    }

    private func saveQueuedEdit(_ message: QueuedMessage) {
        let text = editText.trimmingCharacters(in: .whitespacesAndNewlines)
        editingQueued = nil
        guard text != message.text else { return }
        guard !text.isEmpty || !message.attachmentNames.isEmpty else { return }
        runQueueAction(message.id) { try await client.updateQueued(id: message.id, text: text) }
    }

    // The resulting queue arrives over the WebSocket, so success needs no local
    // bookkeeping; only the error is surfaced here.
    private func runQueueAction(_ id: String, _ action: @escaping () async throws -> Void) {
        guard wsState == .connected else { return }
        queueBusyId = id
        queueError = nil
        Task {
            do {
                try await action()
            } catch {
                queueError = error.localizedDescription
            }
            queueBusyId = nil
        }
    }

    // Mirrors the new-session composer: text row, icon row, expanding drawer.
    private func stopPlayback() {
        if conversation {
            playback.stop()
            listen()
        } else {
            endVoice()
        }
    }

    private func endVoice(){
        conversation = false
        dictation.continuous = false
        dictation.cancel()
        playback.stop()
        playback.indicator(false)
        reply = []
        review = ""
        try? AVAudioSession.sharedInstance().setActive(false,options:.notifyOthersOnDeactivation)
    }

    private func speak(_ chunks:[String]){
        dictation.cancel()
        let output:TextToSpeechEngine = desktopOutput ? DesktopOutput(client) : SystemOutput()
        playback.play(output,chunks:chunks,recording:conversation){ failure in
            if let failure {error = failure;endVoice()}
            else if conversation {dictation.cancel();listen()}
            else {try? AVAudioSession.sharedInstance().setActive(false,options:.notifyOthersOnDeactivation)}
        }
        if conversation {listen()}
    }

    private func listen(){
        guard conversation, !dictation.busy, scenePhase != .background || backgroundVoice else {return}
        if playback.speaking {dictation.bargeIn = { [weak playback] in playback?.stop() }}
        let prefix = inputText
        let engine:SpeechToTextEngine = desktopInput ? DesktopInput(client) : SystemInput()
        Task {
            guard conversation else {return}
            await dictation.start(engine){ value,final in
                guard conversation else {return}
                guard final else {return}
                let command = value.lowercased().trimmingCharacters(in:.punctuationCharacters.union(.whitespacesAndNewlines))
                if command == "exit voice" || command == "stop" {endVoice();return}
                if command == "cancel" {endVoice();Task {try? await client.interrupt(sessionId:session.localId)};return}
                if playback.speaking || isRunning {listen();return}
                if command == "send" {
                    if !review.isEmpty && review == inputText && attachments.isEmpty {submitDraft()}
                    else {listen()}
                    return
                }
                let clean = prefix.isEmpty && inputText.isEmpty && attachments.isEmpty
                inputText += (inputText.isEmpty ? "" : " ") + value
                review = inputText
                if fluent && clean {submitDraft()} else {listen()}
            }
        }
    }

    private var voiceControls:some View {
        HStack {
            Button(conversation ? "End voice" : "Start voice"){
                if conversation {endVoice();return}
                dictation.cancel()
                fluent = autoSend
                conversation = true
                dictation.continuous = true
                playback.indicator(backgroundVoice)
                listen()
            }
            if conversation {
                if isRunning {Text("Working…")}
                else if playback.speaking {Button("Stop speech"){playback.stop();listen()}}
                else {Text(review.isEmpty ? "Listening…" : "Review or say “send”")}
                Toggle("Auto-send",isOn:$fluent)
            } else if playback.speaking {Button("Stop speech"){endVoice()}}
        }
        .font(.caption)
        .padding(.horizontal)
        .onDisappear {endVoice()}
        .onChange(of: scenePhase) { _, phase in
            // Background consent applies only to a running conversation.
            if phase == .background && !(conversation && backgroundVoice) { endVoice() }
        }
        .onChange(of:isRunning){_,running in
            if running {
                if conversation { dictation.cancel(); review = ""; listen() }
            }
            else if conversation && (sessionStatus == .blocked || sessionStatus == .error) {
                endVoice()
                speak(["Please check the session."])
            }
            else if !reply.isEmpty {
                let chunks = reply
                reply = []
                if conversation || (autoRead && scenePhase == .active && !dictation.busy) {
                    speak(chunks)
                }
            } else if conversation { dictation.cancel(); listen() }
        }
        .onReceive(NotificationCenter.default.publisher(for:AVAudioSession.interruptionNotification)){_ in endVoice()}
        .onReceive(NotificationCenter.default.publisher(for:AVAudioSession.routeChangeNotification)){ note in
            if let raw = note.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt,
               AVAudioSession.RouteChangeReason(rawValue:raw) == .oldDeviceUnavailable {endVoice()}
        }
    }
    private var composerBar: some View {
        VStack(spacing: 0) {
            voiceControls
            if !attachments.isEmpty {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 10) {
                        ForEach(attachments) { attachment in
                            AttachmentThumbnail(attachment: attachment) {
                                attachments.removeAll { $0.id == attachment.id }
                            }
                        }
                    }
                    .padding(.horizontal, 16)
                    .padding(.top, 10)
                }
            }

            HStack(spacing: 8) {
                Button {
                    if playback.speaking { stopPlayback(); return }
                    if dictation.listening {dictation.finish();return}
                    if conversation {listen();return}
                    let prefix = inputText
                    let engine: SpeechToTextEngine = desktopInput ? DesktopInput(client) : SystemInput()
                    Task {
                        guard scenePhase != .background, !conversation else { return }
                        var expected = prefix
                        let separator = prefix.isEmpty || prefix.last?.isWhitespace == true ? "" : " "
                        await dictation.start(engine) { value, _ in
                            // Only replace the last partial we inserted, never intervening edits.
                            guard inputText == expected else { dictation.cancel(); return }
                            expected = prefix + separator + value
                            inputText = expected
                        }
                    }
                } label: {Image(systemName:dictation.listening ? "stop.circle" : "mic")}
                .disabled(dictation.busy && !dictation.listening)
                .onDisappear {dictation.cancel()}
                .onChange(of:dictation.failure){_,value in if let value {error = value;endVoice()}}
                TextField("Message…", text: $inputText, axis: .vertical)
                    .lineLimit(1...4)
                    .textFieldStyle(.roundedBorder)
                    .focused($inputFocused)
                    .onSubmit { submitDraft() }
                    .onChange(of: inputText) { _, _ in if playback.speaking { stopPlayback() } }
                    .onChange(of: inputText) { old, new in
                        // First keystroke that starts a slash command refreshes the
                        // list so newly-added host commands show without reopening.
                        if !old.hasPrefix("/") && new.hasPrefix("/") {
                            Task { await reloadCommands() }
                        }
                    }
                if isRunning && wsState == .connected {
                    Button(action: { Task { try? await client.interrupt(sessionId: session.localId) } }) {
                        Image(systemName: "stop.circle.fill")
                            .font(.title2)
                            .foregroundStyle(.red)
                    }
                }
                if !isRunning || hasDraft {
                    Button(action: submitDraft) {
                        Image(systemName: "arrow.up.circle.fill")
                            .font(.title2)
                    }
                    .disabled(!hasDraft || wsState != .connected)
                    .accessibilityLabel(isRunning ? "Choose how to send" : "Send")
                    .accessibilityHint(isRunning ? "Choose whether to steer the current turn or queue the message" : "")
                }
            }
            .padding(.horizontal, 16)
            .padding(.top, 10)

            HStack(spacing: 22) {
                PhotosPicker(selection: $photoItems, maxSelectionCount: 5, matching: .images) {
                    Image(systemName: "photo")
                }
                panelButton(.commands, systemImage: "slash.circle", highlighted: inputText.hasPrefix("/"))
                panelButton(.team, systemImage: "person.2", highlighted: detail?.agencyName != nil || entryRoleName != nil)
                panelButton(.model, systemImage: "cpu", highlighted: false)
                panelButton(.tuning, systemImage: "slider.horizontal.3", highlighted: false)
                panelButton(.worktree, systemImage: "arrow.triangle.branch", highlighted: detail?.worktreePath != nil)
                panelButton(.more, systemImage: "ellipsis.circle", highlighted: false)
            }
            .disabled(wsState != .connected)
            .font(.title3)
            .foregroundStyle(.secondary)
            .padding(.horizontal, 16)
            .padding(.vertical, 12)
            .frame(maxWidth: .infinity, alignment: .leading)

            if let panel = activePanel, wsState == .connected {
                Divider()
                ScrollView {
                    VStack(alignment: .leading, spacing: 2) {
                        panelContent(panel)
                    }
                    .padding(.horizontal, 12)
                    .padding(.vertical, 10)
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
                .frame(maxHeight: 260)
                .transition(.move(edge: .bottom).combined(with: .opacity))
            }
        }
        .background(.bar)
        .geometryGroup()
    }

    // Agency sessions name each held agent; a solo session's banner needs no label.
    private func agentLabel(_ agentLocalId: String) -> String? {
        guard detail?.agencyName != nil else { return nil }
        return detail?.agents.first(where: { $0.localId == agentLocalId })?.roleName
    }

    private func runUsageAction(_ agentLocalId: String, _ action: @escaping () async throws -> Void) {
        guard wsState == .connected else { return }
        usageBusyAgent = agentLocalId
        usageError = nil
        Task {
            do {
                try await action()
            } catch {
                usageError = error.localizedDescription
            }
            usageBusyAgent = nil
        }
    }

    private func dismissError(_ id: String) {
        guard wsState == .connected else { return }
        runUsageAction(id) {
            try await client.dismissError(id: id)
            // The stream announces this too, but it may be reconnecting.
            if let fresh = try? await client.getSession(id: session.localId) {
                detail = fresh
                applyAgents(fresh.agents)
                usageHolds = Dictionary(uniqueKeysWithValues: (fresh.usageLimitHolds ?? []).map { ($0.agentLocalId, $0) })
            }
        }
    }

    private var hasDraft: Bool {
        !inputText.trimmingCharacters(in: .whitespaces).isEmpty || !attachments.isEmpty
    }

    private var entryRoleName: String? {
        detail?.agents.first(where: { $0.isEntryPoint })?.roleName
    }

    private func panelButton(_ panel: ComposerPanel, systemImage: String, highlighted: Bool) -> some View {
        ComposerIconButton(systemImage: systemImage, active: activePanel == panel || highlighted) {
            withAnimation(.snappy(duration: 0.2)) {
                activePanel = activePanel == panel ? nil : panel
            }
            if panel == .commands { Task { await reloadCommands() } }
        }
    }

    // Only commands are actionable mid-session; the rest were fixed when the
    // session was created, so their panels are read-only summaries.
    @ViewBuilder
    private func panelContent(_ panel: ComposerPanel) -> some View {
        switch panel {
        case .commands:
            ComposerPanelHeader(text: "Commands & Skills")
            if commands.isEmpty {
                Text("No commands or skills in this project")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .padding(.vertical, 6)
                    .padding(.horizontal, 4)
            }
            ForEach(commands) { item in
                InvocableOptionRow(item: item) {
                    inputText = "/\(item.name) "
                    inputFocused = true
                    withAnimation(.snappy(duration: 0.2)) { activePanel = nil }
                }
            }
        case .team:
            ComposerPanelHeader(text: "Team")
            infoRow("Agency", detail?.agencyName ?? "None")
            infoRow("Role", entryRoleName ?? "Freeform")
            fixedAtStartFootnote
        case .model:
            ComposerPanelHeader(text: "Model")
            if let harnessId = detail?.harnessId ?? session.harnessId {
                infoRow("Harness", OptionsStore.shared.harnessName(harnessId))
            }
            infoRow("Model", detail?.model ?? session.model ?? "Default")
            if detail?.supportsHandoff == true {
                ForEach(detail?.agents ?? []) { agent in
                    Button(agent.roleName.map { "Switch \($0) · \(agent.harnessId ?? "harness")" } ?? "Switch harness") {
                        targetAgent = agent
                    }
                    .disabled(isRunning || sessionStatus == .blocked || sessionStatus == .completed)
                }
            } else {
                fixedAtStartFootnote
            }
        case .tuning:
            ComposerPanelHeader(text: "Tuning")
            infoRow("Effort", (detail?.effort ?? "default").capitalized)
            infoRow("Permission Mode", detail?.permissionMode ?? "default")
            fixedAtStartFootnote
        case .worktree:
            ComposerPanelHeader(text: "Worktree")
            if let path = detail?.worktreePath {
                infoRow("Branch", detail?.branch ?? "—")
                infoRow("Path", path)
            } else {
                infoRow("Worktree", "Not used")
            }
            fixedAtStartFootnote
        case .more:
            ComposerPanelHeader(text: "Session")
            infoRow("Project", detail?.projectPath ?? session.projectPath ?? "General")
            infoRow("Status", sessionStatus.label)
        }
    }

    private func infoRow(_ label: String, _ value: String) -> some View {
        HStack(alignment: .firstTextBaseline) {
            Text(label)
                .font(.subheadline)
                .foregroundStyle(.secondary)
            Spacer()
            Text(value)
                .font(.subheadline)
                .multilineTextAlignment(.trailing)
                .lineLimit(2)
                .truncationMode(.middle)
        }
        .padding(.vertical, 6)
        .padding(.horizontal, 4)
    }

    private var fixedAtStartFootnote: some View {
        Text("Set when the session was created")
            .font(.caption2)
            .foregroundStyle(.tertiary)
            .padding(.top, 4)
            .padding(.horizontal, 4)
    }

    private func appendPhotos(_ items: [PhotosPickerItem]) async {
        for item in items {
            guard let data = try? await item.loadTransferable(type: Data.self),
                  let image = UIImage(data: data) else { continue }
            let resized = image.resizedIfNeeded(maxDimension: 1568)
            guard let jpeg = resized.jpegData(compressionQuality: 0.7) else { continue }
            attachments.append(AttachmentPayload(
                name: "photo-\(Int(Date().timeIntervalSince1970))-\(attachments.count + 1).jpg",
                mimeType: "image/jpeg",
                content: jpeg.base64EncodedString()
            ))
        }
        photoItems = []
    }

    private func loadDetail() async {
        if events.isEmpty, let cached = SessionCacheStore.shared.conversation(for: session.localId, runtime: client.runtime) {
            events = cached.events.compactMap(\.asLiveEvent)
            cachedPartial = cached.partial
            hasCachedHistory = !cached.events.isEmpty
        }
        do {
            detail = try await client.getSession(id: session.localId)
            applyAgents(detail?.agents ?? [])
            usageHolds = Dictionary(uniqueKeysWithValues: (detail?.usageLimitHolds ?? []).map { ($0.agentLocalId, $0) })
        } catch {
            self.error = error.localizedDescription
        }
        if let history = try? await client.getEvents(id: session.localId, limit: Self.pageSize) {
            events = history
            hasCachedHistory = !history.isEmpty
            // A full page back implies there may be more older history to pull.
            hasMoreOlder = history.count >= Self.pageSize
            cachedPartial = hasMoreOlder
            SessionCacheStore.shared.saveConversation(events, sessionID: session.localId, runtime: client.runtime, partial: hasMoreOlder)
        }
        await reloadQueue()
        await reloadPlan()
        await reloadCommands()
    }

    private func reloadPlan() async {
        if let plan = try? await client.sessionPlan(sessionId: session.localId) { sessionPlan = plan }
    }

    private var title: String { liveTitle ?? session.title ?? session.initialPrompt?.prefix(60).description ?? "Session" }

    private func refreshLatest() async {
        guard let latest = try? await client.getEvents(id: session.localId, limit: Self.pageSize * 2) else { return }
        var kept = events.filter { $0.uuid != nil }
        let known = Set(kept.map(\.id))
        kept.append(contentsOf: latest.filter { !known.contains($0.id) })
        events = kept
        cachedPartial = hasMoreOlder || events.count > SessionCacheStore.messageLimit
        SessionCacheStore.shared.saveConversation(events, sessionID: session.localId, runtime: client.runtime, partial: hasMoreOlder)
    }

    private func reloadApprovals() async {
        // Desktop builds without approvals answer 404; nothing is pending there.
        approvals = (try? await client.listApprovals(sessionId: session.localId)) ?? []
    }

    private func decideApproval(_ approval: Approval, option: ApprovalRequest.Option, reason: String) {
        guard wsState == .connected else { return }
        approvalBusyId = approval.id
        approvalError = nil
        Task {
            defer { approvalBusyId = nil }
            do {
                try await client.decideApproval(id: approval.id, optionId: option.id, message: option.isDeny ? reason : nil)
            } catch let error as APIError {
                if case .conflict = error {
                    // Answered on the desktop first.
                } else {
                    approvalError = error.localizedDescription
                }
            } catch {
                approvalError = error.localizedDescription
            }
            await reloadApprovals()
        }
    }

    private func reloadQueue() async {
        guard let all = try? await client.listQueued(sessionId: session.localId) else { return }
        queuesByAgent = Dictionary(grouping: all, by: \.agentLocalId)
    }

    private func reloadCommands() async {
        do {
            do {
                commands = try await client.listInvocables(sessionId: session.localId)
            } catch APIError.notFound {
                // Desktop predates per-harness invocables.
                commands = try await client.listCommands(sessionId: session.localId).map(\.asInvocable)
            }
        } catch {
            print("[Companion] listCommands failed: \(error)")
        }
    }

    private func loadOlder(_ proxy: ScrollViewProxy) async {
        guard !loadingOlder, hasMoreOlder else { return }
        // Oldest held event's uuid is the cursor; live (WS) events have no uuid but
        // only ever append at the bottom, so the head is always REST-sourced.
        guard let cursor = events.first?.uuid else { hasMoreOlder = false; return }
        loadingOlder = true
        defer { loadingOlder = false }
        // The event currently at the top stays put after we splice rows in above it.
        let anchorId = visibleEvents.first?.id
        guard let older = try? await client.getEvents(id: session.localId, limit: Self.pageSize, before: cursor) else {
            return
        }
        if older.count < Self.pageSize { hasMoreOlder = false }
        guard !older.isEmpty else { return }
        suppressBottomScroll = true
        events.insert(contentsOf: older, at: 0)
        cachedPartial = hasMoreOlder || events.count > SessionCacheStore.messageLimit
        SessionCacheStore.shared.saveConversation(events, sessionID: session.localId, runtime: client.runtime, partial: true)
        Task { @MainActor in
            if let anchorId { proxy.scrollTo(anchorId, anchor: .top) }
            // Hold the suppression until after onChange has had a chance to fire on
            // the count bump, then re-arm bottom-follow for future live appends.
            try? await Task.sleep(nanoseconds: 150_000_000)
            suppressBottomScroll = false
        }
    }

    private func startWebSocket() async {
        var backoff = Backoff()
        while !Task.isCancelled {
            do {
                wsState = .connecting
                await consume(try await client.sessionStream(id: session.localId)) { backoff.reset() }
            } catch let failure as APIError {
                wsState = .disconnected
                self.error = failure.errorDescription
                if !failure.isConnectionFailure { return }
            } catch {
                wsState = .disconnected
                self.error = error.localizedDescription
            }
            if Task.isCancelled { return }
            await backoff.wait()
        }
    }

    private func consume(_ stream: AsyncStream<SessionStreamItem>, connected: () -> Void) async {
        // Queue, plan and status changes made while disconnected never arrive as pushes.
        await reloadQueue()
        await reloadPlan()
        await reloadApprovals()
        if let fresh = try? await client.getSession(id: session.localId) {
            detail = fresh
            applyAgents(fresh.agents)
            usageHolds = Dictionary(uniqueKeysWithValues: (fresh.usageLimitHolds ?? []).map { ($0.agentLocalId, $0) })
            await reloadCommands()
        }
        for await item in stream {
            let event: LiveEvent
            switch item {
            case .connected:
                do { _ = try await client.getSession(id: session.localId) }
                catch { self.error = error.localizedDescription; wsState = .disconnected; return }
                await loadDetail()
                await reloadQueue()
                await reloadPlan()
                await reloadApprovals()
                await refreshLatest()
                wsState = .connected
                connected()
                self.error = nil
                continue
            case .queue(let update):
                queuesByAgent[update.agentLocalId] = update.messages.isEmpty ? nil : update.messages
                continue
            case .usageLimit(let update):
                usageHolds[update.agentLocalId] = update.hold
                continue
            case .plan:
                await reloadPlan()
                continue
            case .approvals:
                await reloadApprovals()
                continue
            case .activity(let update):
                liveActivity = update.label
                continue
            case .status(let update):
                if update.targetChanged == true {
                    await loadDetail()
                }
                if let title = update.title { liveTitle = title }
                let wasActive = sessionStatus.isActive
                defer {
                    // Live rows only carry prose; once the turn ends, history has
                    // the same turn with its tool calls grouped.
                    if wasActive && !sessionStatus.isActive {
                        liveActivity = nil
                        Task { await refreshLatest() }
                    }
                }
                if let agentId = update.agentLocalId, let raw = update.status {
                    let status = SessionStatus(raw: raw)
                    agentStatuses[agentId] = status
                    agentErrors[agentId] = status == .error ? update.error : nil
                    awaitingRunStart = false
                }
                continue
            case .event(let e):
                event = e
            }
            // Active sessions replay buffered events on subscribe, which overlap the
            // REST history we already loaded. Skip dupes so the count doesn't churn
            // (which would re-trigger scrolling and flicker rows).
            guard !event.displayText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { continue }
            // Replay envelopes have no speech. Two real turns can have identical prose.
            let entry = detail?.agents.first(where:{$0.isEntryPoint})?.localId ?? session.localId
            if (conversation || (autoRead && scenePhase == .active && !dictation.busy)), event.agentLocalId == entry,
               let chunks = event.speakable,!chunks.isEmpty {
                if isRunning {reply += chunks} else {speak(chunks)}
            }
            if events.contains(where: { $0.dedupKey == event.dedupKey }) { continue }
            events.append(event)
            cachedPartial = hasMoreOlder || events.count > SessionCacheStore.messageLimit
            SessionCacheStore.shared.saveConversation(events, sessionID: session.localId, runtime: client.runtime, partial: hasMoreOlder)
        }
        wsState = .disconnected
    }

    private func submitDraft() {
        guard hasDraft else { return }
        if isRunning {
            showingDeliveryChoices = true
        } else {
            sendInput()
        }
    }

    private func sendInput(delivery: InputDelivery = .queue) {
        guard wsState == .connected else { return }
        let text = inputText.trimmingCharacters(in: .whitespaces)
        guard !text.isEmpty || !attachments.isEmpty else { return }
        let toSend = attachments
        dictation.cancel()
        inputText = ""
        attachments = []
        if !isRunning { awaitingRunStart = true }
        Task {
            do {
                try await client.sendInput(
                    sessionId: session.localId,
                    text: text,
                    attachments: toSend,
                    delivery: delivery
                )
            } catch {
                awaitingRunStart = false
                self.error = error.localizedDescription
            }
        }
    }
}

private struct EventBubble: View {
    let event: LiveEvent

    private var isUser: Bool { event.message?.type == "user" }
    private var eventType: String { event.message?.type ?? "unknown" }
    private var displayText: String { event.message?.message?.textContent ?? "" }

    var body: some View {
        HStack {
            if isUser { Spacer(minLength: 40) }
            VStack(alignment: isUser ? .trailing : .leading, spacing: 2) {
                Text(eventType)
                    .font(.caption2)
                    .foregroundStyle(.secondary)
                if !event.imageDatas.isEmpty {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 8) {
                            ForEach(Array(event.imageDatas.enumerated()), id: \.offset) { _, data in
                                if let image = UIImage(data: data) {
                                    Image(uiImage: image)
                                        .resizable()
                                        .scaledToFill()
                                        .frame(width: 140, height: 140)
                                        .clipShape(RoundedRectangle(cornerRadius: 10))
                                }
                            }
                        }
                    }
                }
                if !displayText.isEmpty {
                    Text(displayText)
                        .font(.body)
                        .textSelection(.enabled)
                        .multilineTextAlignment(.leading)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 8)
            .background(isUser ? Color.blue.opacity(0.2) : Color.secondary.opacity(0.1))
            .clipShape(RoundedRectangle(cornerRadius: 12))
            if !isUser { Spacer(minLength: 40) }
        }
    }
}

private struct QueuedMessageRow: View {
    let message: QueuedMessage
    let busy: Bool
    let canChange: Bool
    let onEdit: () -> Void
    let onDelete: () -> Void

    private var summary: String {
        if !message.text.isEmpty { return message.text }
        return message.attachmentNames.joined(separator: ", ")
    }

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Image(systemName: message.isHeld ? "pause.circle" : "clock")
                .foregroundStyle(message.isHeld ? .orange : .secondary)
                .accessibilityLabel(message.isHeld ? "Held" : "Queued")
            VStack(alignment: .leading, spacing: 2) {
                Text(summary)
                    .font(.subheadline)
                    .lineLimit(2)
                if !message.text.isEmpty && !message.attachmentNames.isEmpty {
                    Label("\(message.attachmentNames.count)", systemImage: "paperclip")
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                }
            }
            Spacer()
            if busy {
                ProgressView().frame(width: 16, height: 16)
            } else if canChange {
                Menu {
                    Button("Edit", systemImage: "pencil", action: onEdit)
                    Button("Delete", systemImage: "trash", role: .destructive, action: onDelete)
                } label: {
                    Image(systemName: "ellipsis.circle")
                        .foregroundStyle(.secondary)
                }
                .accessibilityLabel("Queued message actions")
            }
        }
        .padding(.vertical, 4)
    }
}

enum UsageLimitFormat {
    static func clock(_ date: Date, now: Date = Date()) -> String {
        if Calendar.current.isDate(date, inSameDayAs: now) {
            return date.formatted(date: .omitted, time: .shortened)
        }
        return date.formatted(.dateTime.weekday(.abbreviated).hour().minute())
    }

    static func countdown(to date: Date, now: Date = Date()) -> String {
        let minutes = max(1, Int((date.timeIntervalSince(now) / 60).rounded()))
        if minutes < 60 { return "in \(minutes)m" }
        let hours = minutes / 60
        if hours < 48 { return "in \(hours)h \(minutes % 60)m" }
        return "in \(Int((Double(hours) / 24).rounded()))d"
    }

    static func resetLine(_ hold: UsageLimitHold, now: Date = Date()) -> String {
        if hold.uncertain == true { return "Check for completed work before retrying." }
        guard let reset = hold.resetDate else { return "Reset time unknown" }
        let what = hold.windowLabel.map { "\($0) limit resets" } ?? "Resets"
        return "\(what) \(clock(reset, now: now)) (\(countdown(to: reset, now: now)))"
    }

    static func shortResetLine(_ hold: UsageLimitHold) -> String {
        guard let reset = hold.resetDate else { return "Usage limit" }
        return "Usage limit · resets \(clock(reset))"
    }
}

private struct ApprovalCard: View {
    let approval: Approval
    let agentLabel: String?
    let busy: Bool
    let error: String?
    let canDecide: Bool
    // A reason is text for the agent, so it needs a session this phone may drive.
    let canExplain: Bool
    let onDecide: (ApprovalRequest.Option, String) -> Void
    @State private var reason = ""

    private var request: ApprovalRequest { approval.request }
    private var options: [ApprovalRequest.Option] { canDecide ? request.options.filter { $0.permitted != false } : [] }
    private var refusedReason: String? {
        if !canDecide { return "This phone can only watch. Answer on the computer or on a phone with control." }
        guard options.count < request.options.count else { return nil }
        return request.kind == "file-edit"
            ? "Some answers need more access than this phone has. Give them on the computer."
            : "This phone can deny this but not allow it. Allow it on the computer or on a phone with admin access."
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Label(request.kindLabel, systemImage: "hand.raised")
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(.orange)
            if let source {
                Text(source).font(.caption).foregroundStyle(.secondary)
            }
            Text(request.title).font(.subheadline.weight(.medium))
            if let command = request.command {
                Text(command)
                    .font(.system(.caption, design: .monospaced))
                    .padding(8)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(Color.secondary.opacity(0.1))
                    .textSelection(.enabled)
            }
            if let diff = request.diff {
                ScrollView(.horizontal) {
                    VStack(alignment: .leading, spacing: 0) {
                        ForEach(Array(diff.split(separator: "\n", omittingEmptySubsequences: false).prefix(80).enumerated()), id: \.offset) { _, line in
                            Text(String(line))
                                .font(.system(.caption2, design: .monospaced))
                                .foregroundStyle(line.hasPrefix("+") ? .green : line.hasPrefix("-") ? .red : .secondary)
                        }
                    }
                    .padding(8)
                }
                .frame(maxHeight: 220)
                .background(Color.secondary.opacity(0.1))
            }
            if let plan = request.plan {
                ScrollView { Text(plan).font(.caption).frame(maxWidth: .infinity, alignment: .leading) }
                    .frame(maxHeight: 220)
            }
            if canExplain, options.contains(where: \.isDeny) {
                TextField("Reason (sent when you deny)", text: $reason)
                    .font(.caption)
                    .textFieldStyle(.roundedBorder)
            }
            ForEach(options) { option in
                Button(role: option.isDeny ? .destructive : nil) {
                    onDecide(option, reason.trimmingCharacters(in: .whitespacesAndNewlines))
                } label: {
                    Text(option.label).frame(maxWidth: .infinity)
                }
                .buttonStyle(.bordered)
                .disabled(busy)
            }
            if let refusedReason { Label(refusedReason, systemImage: "lock").font(.caption).foregroundStyle(.secondary) }
            if busy { ProgressView().frame(maxWidth: .infinity) }
            if let error { Text(error).font(.caption).foregroundStyle(.red) }
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color.orange.opacity(0.08))
    }

    private var source: String? {
        let parts = [agentLabel, request.subagent.map { "Subagent: \($0.label)" }].compactMap { $0 }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }
}

private struct UsageLimitBanner: View {
    let holds: [UsageLimitHold]
    let agentLabel: (String) -> String?
    let canAct: Bool
    let onSwitch: ((UsageLimitHold) -> Void)?
    let busyAgent: String?
    let error: String?
    let onToggle: (UsageLimitHold, Bool) -> Void
    let onContinue: (UsageLimitHold) -> Void
    let onDismiss: (UsageLimitHold) -> Void

    var body: some View {
        // Countdowns only need minute precision.
        TimelineView(.periodic(from: .now, by: 30)) { context in
            VStack(alignment: .leading, spacing: 10) {
                Label(holds.contains { $0.uncertain == true } ? "Check interrupted work" : "Usage limit reached", systemImage: "hourglass")
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(.orange)
                ForEach(holds) { hold in
                    row(hold, now: context.date)
                }
                if let error {
                    Text(error).font(.caption).foregroundStyle(.red)
                }
            }
            .padding(12)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Color.orange.opacity(0.08))
        }
    }

    private func row(_ hold: UsageLimitHold, now: Date) -> some View {
        let busy = busyAgent == hold.agentLocalId
        return VStack(alignment: .leading, spacing: 6) {
            Group {
                if let label = agentLabel(hold.agentLocalId) {
                    Text("\(label) · ").fontWeight(.medium) + Text(UsageLimitFormat.resetLine(hold, now: now))
                } else {
                    Text(UsageLimitFormat.resetLine(hold, now: now))
                }
            }
            .font(.subheadline)
            Toggle(isOn: Binding(
                get: { hold.autoContinue },
                set: { onToggle(hold, $0) }
            )) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(hold.resetsAt == nil
                         ? "Retry automatically every 15 minutes"
                         : "Continue automatically when the limit resets")
                        .font(.caption)
                    if hold.autoContinue, let next = hold.nextAttemptDate {
                        Text("Next try \(UsageLimitFormat.clock(next, now: now))")
                            .font(.caption2)
                            .foregroundStyle(.secondary)
                    }
                }
            }
            .disabled(busy || hold.uncertain == true || !canAct)
            if canAct, let onSwitch { Button("Switch harness") { onSwitch(hold) }.disabled(busy) }
            if canAct { Button {
                onContinue(hold)
            } label: {
                if busy {
                    ProgressView().frame(maxWidth: .infinity)
                } else {
                    Text("Continue now").frame(maxWidth: .infinity)
                }
            }
            .buttonStyle(.bordered)
            .disabled(busy)
            Button { onDismiss(hold) } label: {
                Text("Dismiss").frame(maxWidth: .infinity)
            }
            .buttonStyle(.bordered)
            .tint(.primary)
            .disabled(busy)
            .accessibilityHint("Clears this notice without continuing") }
        }
    }
}

private struct SessionStatusLabel: View {
    let status: SessionStatus
    let held: Bool
    let computer: String

    var body: some View {
        HStack(spacing: 4) {
            Circle().fill(held ? Color.orange : status.color).frame(width: 6, height: 6)
            Text(held ? "Paused at usage limit" : status.label)
            Text("· \(computer)").lineLimit(1).truncationMode(.middle)
        }
        .font(.caption2)
        .foregroundStyle(.secondary)
    }
}

extension SessionStatus {
    var color: Color {
        switch self {
        case .running, .starting: return .green
        case .blocked: return .orange
        case .error: return .red
        case .idle, .suspended, .completed, .inactive: return .secondary
        }
    }
}

private struct ActivityRow: View {
    let activity: ActivityEntry
    @State private var expanded = false

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Button {
                withAnimation(.snappy(duration: 0.2)) { expanded.toggle() }
            } label: {
                HStack(spacing: 6) {
                    Image(systemName: activity.failed ? "exclamationmark.triangle" : "wrench.and.screwdriver")
                        .foregroundStyle(activity.failed ? .red : .secondary)
                    Text(activity.label)
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                        .truncationMode(.middle)
                    if activity.items.count > 1 {
                        Image(systemName: expanded ? "chevron.up" : "chevron.down")
                            .font(.caption2)
                            .foregroundStyle(.tertiary)
                    }
                    Spacer(minLength: 0)
                }
                .font(.caption)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .disabled(activity.items.count <= 1)
            .accessibilityHint(activity.items.count > 1 ? "Shows each step" : "")
            if expanded {
                ForEach(Array(activity.items.enumerated()), id: \.offset) { _, item in
                    Text(item.label)
                        .font(.caption2.monospaced())
                        .foregroundStyle(item.failed ? .red : .secondary)
                        .lineLimit(2)
                        .truncationMode(.middle)
                        .padding(.leading, 22)
                }
            }
        }
        .padding(.horizontal, 4)
        .padding(.vertical, 2)
    }
}

private struct SwitchHarnessView: View {
    let client: APIClient
    let sessionID: String
    let current: String?
    let switched: () async -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var options: [HarnessOption] = []
    @State private var preview: HandoffPreview?
    @State private var busy = false
    @State private var error: String?

    var body: some View {
        NavigationStack {
            List {
                if busy { ProgressView() }
                if let error { Text(error).foregroundStyle(.red) }
                if let preview {
                    Section("Destination") {
                        Text("\(preview.harnessId) · \(preview.model)")
                        Text("Permissions · \(preview.permission)")
                        if let mode = preview.agencyMode {
                            Text(mode == "solo" ? "Pause the team and continue solo as \(preview.role ?? "this role")." : "Enable team coordination for \(preview.role ?? "this role").")
                        }
                        if preview.held {
                            Text("Switching resumes the paused turn with its pending input and \(preview.pendingImages) images.")
                        }
                        if preview.search { Text("Session history search is enabled for supported project harnesses.") }
                        if !preview.images.isEmpty {
                            Text(preview.imageInput ? "Selected images · " + preview.images.joined(separator: ", ") : "Image descriptions only")
                        }
                        if preview.missing > 0 { Text("Some history is unavailable.").foregroundStyle(.orange) }
                    }
                    DisclosureGroup("Outgoing history") { Text(preview.history).font(.caption) }
                    Button(preview.held ? "Switch and continue" : "Switch harness") {
                        run {
                            try await client.confirmHandoff(id: sessionID, preview: preview)
                            await switched()
                            dismiss()
                        }
                    }
                    Button("Choose another model") { self.preview = nil; error = nil }
                } else {
                    ForEach(options) { harness in
                        Section(harness.name) {
                            if !harness.available {
                                Text(harness.unavailableReason ?? "Unavailable").foregroundStyle(.secondary)
                            } else {
                                ForEach(harness.models) { model in
                                    Button(model.label) {
                                        run {
                                            preview = try await client.previewHandoff(id: sessionID, harness: harness.id, model: model.value)
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
            .disabled(busy)
            .navigationTitle("Switch harness")
            .toolbar { Button("Cancel") { dismiss() }.disabled(busy) }
            .task {
                run {
                    let available = try await client.newSessionOptions()
                    options = (available.harnesses ?? []).filter { $0.id != current }
                }
            }
        }
    }

    private func run(_ action: @escaping () async throws -> Void) {
        guard !busy else { return }
        busy = true
        error = nil
        Task {
            defer { busy = false }
            do { try await action() } catch { self.error = error.localizedDescription }
        }
    }
}
