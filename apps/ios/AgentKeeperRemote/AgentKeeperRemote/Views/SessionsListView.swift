import SwiftUI

struct SessionsListView: View {
    @ObservedObject var config: AppConfig
    @ObservedObject private var draftStore = DraftStore.shared
    @State private var sessions: [SessionSummary] = []
    @State private var isLoading = false
    @State private var error: String? = nil
    @State private var connectionFailed = false
    @State private var showingSetup = false
    @State private var showingNewSession = false
    @State private var editingDraft: SessionDraft? = nil
    @State private var deleteError: String? = nil
    @State private var wsClient = WebSocketClient()
    @State private var showingHarnessUpdates = false
    @ObservedObject private var harnessUpdates = HarnessUpdatesStore.shared

    private var client: APIClient { APIClient(config: config) }

    private var isEmpty: Bool { sessions.isEmpty && draftStore.drafts.isEmpty }

    var body: some View {
        List {
            if connectionFailed && !isEmpty {
                Section {
                    Label("Can't reach the desktop app", systemImage: "wifi.slash")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                }
            }
            if !harnessUpdates.outdated.isEmpty || !harnessUpdates.updating.isEmpty {
                Section {
                    Button { showingHarnessUpdates = true } label: {
                        HarnessUpdatesBanner(store: harnessUpdates)
                    }
                    .buttonStyle(.plain)
                }
            }
            if !draftStore.drafts.isEmpty {
                Section("Drafts") {
                    ForEach(draftStore.drafts) { draft in
                        Button { editingDraft = draft } label: {
                            DraftRowView(draft: draft)
                        }
                        .buttonStyle(.plain)
                        .swipeActions(edge: .trailing, allowsFullSwipe: true) {
                            Button(role: .destructive) {
                                draftStore.delete(draft.id)
                            } label: {
                                Image(systemName: "trash")
                            }
                            .accessibilityLabel("Delete")
                        }
                    }
                }
            }
            Section(draftStore.drafts.isEmpty ? "" : "Sessions") {
                ForEach(sessions) { session in
                    NavigationLink(destination: SessionDetailView(session: session, config: config)) {
                        SessionRowView(session: session)
                    }
                    .swipeActions(edge: .trailing, allowsFullSwipe: true) {
                        Button(role: .destructive) {
                            Task { await deleteSession(session) }
                        } label: {
                            Image(systemName: "trash")
                        }
                        .accessibilityLabel("Delete")
                    }
                }
            }
        }
        .listStyle(.plain)
        .navigationTitle("Sessions")
        .toolbar {
            ToolbarItem(placement: .navigationBarTrailing) {
                Button { showingNewSession = true } label: {
                    Image(systemName: "plus")
                }
            }
            ToolbarItem(placement: .navigationBarTrailing) {
                NavigationLink {
                    UsageView(config: config)
                } label: {
                    Image(systemName: "gauge.with.needle")
                }
                .accessibilityLabel("Usage")
            }
            ToolbarItem(placement: .navigationBarLeading) {
                Menu("Settings") {
                    Button("Desktop Connection", systemImage: "desktopcomputer") { showingSetup = true }
                    Button("Harness Updates", systemImage: "arrow.up.circle") { showingHarnessUpdates = true }
                }
            }
        }
        .refreshable { await loadSessions() }
        .task { await loadSessions() }
        .task { await watchSessions() }
        .task { await OptionsStore.shared.syncIfStale(client: client) }
        .task { await harnessUpdates.load(client: client) }
        .task { await harnessUpdates.watch(config: config) }
        .navigationDestination(isPresented: $showingHarnessUpdates) {
            HarnessUpdatesView(config: config)
        }
        .overlay {
            if isLoading && isEmpty {
                ProgressView()
            } else if connectionFailed, isEmpty {
                ContentUnavailableView {
                    Label("Can't Reach Host", systemImage: "wifi.slash")
                } description: {
                    Text("Make sure AgentKeeper is running on your desktop and this device is on the same network.")
                } actions: {
                    Button("Retry") { Task { await loadSessions() } }
                }
            } else if let error, isEmpty {
                ContentUnavailableView {
                    Label("Error", systemImage: "exclamationmark.triangle")
                } description: {
                    Text(error)
                } actions: {
                    Button("Retry") { Task { await loadSessions() } }
                }
            } else if isEmpty {
                ContentUnavailableView("No Sessions", systemImage: "terminal", description: Text("Start a session in the desktop app."))
            }
        }
        .alert("Couldn't Delete Session", isPresented: Binding(
            get: { deleteError != nil },
            set: { if !$0 { deleteError = nil } }
        )) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(deleteError ?? "")
        }
        .sheet(isPresented: $showingSetup) {
            SetupView(config: config, onDismiss: { showingSetup = false })
        }
        .sheet(isPresented: $showingNewSession) {
            NewSessionView(
                config: config,
                onCreated: { _ in
                    showingNewSession = false
                    Task { await loadSessions() }
                },
                onDismiss: { showingNewSession = false }
            )
        }
        .sheet(item: $editingDraft) { draft in
            NewSessionView(
                config: config,
                draft: draft,
                onCreated: { _ in
                    editingDraft = nil
                    Task { await loadSessions() }
                },
                onDismiss: { editingDraft = nil }
            )
        }
    }

    private func deleteSession(_ session: SessionSummary) async {
        // Optimistic removal so the row animates out with the swipe; restore on failure.
        let removed = sessions
        withAnimation(.easeOut(duration: 0.2)) {
            sessions.removeAll { $0.localId == session.localId }
        }
        do {
            try await client.deleteSession(id: session.localId)
        } catch let e as APIError {
            sessions = removed
            if case .serverError(409) = e {
                deleteError = "Session is running — stop it before deleting."
            } else {
                deleteError = e.errorDescription
            }
        } catch {
            sessions = removed
            deleteError = error.localizedDescription
        }
    }

    private func loadSessions() async {
        isLoading = true
        error = nil
        do {
            sessions = try await client.listSessions()
            connectionFailed = false
        } catch let e as APIError {
            connectionFailed = e.isConnectionFailure
            self.error = e.errorDescription
        } catch {
            connectionFailed = false
            self.error = error.localizedDescription
        }
        isLoading = false
    }

    // Live list updates: the desktop pings this topic whenever any session's
    // status changes (created, started, completed). Reload on each ping.
    private func watchSessions() async {
        var backoff: UInt64 = 1
        while !Task.isCancelled {
            do {
                _ = try await client.health()
                await consumeSessions()
                if !Task.isCancelled {
                    connectionFailed = true
                    self.error = "Disconnected. Showing saved sessions; reconnecting…"
                }
            } catch let failure as APIError {
                self.error = failure.errorDescription
                connectionFailed = failure.isConnectionFailure
                if !failure.isConnectionFailure { return }
            } catch { self.error = error.localizedDescription }
            if Task.isCancelled { return }
            do { try await Task.sleep(nanoseconds: backoff * 1_000_000_000) } catch { return }
            backoff = min(30, backoff * 2)
        }
    }

    private func consumeSessions() async {
        let stream = await wsClient.connectSignals(
            baseURL: config.baseURL,
            secretKey: config.secretKey,
            topic: sessionsListTopic
        )
        for await _ in stream {
            await loadSessions()
        }
    }
}

private struct HarnessUpdatesBanner: View {
    @ObservedObject var store: HarnessUpdatesStore

    private var title: String {
        if let first = store.updating.first { return "Updating \(first.harnessName)…" }
        let outdated = store.outdated
        if outdated.count == 1, let only = outdated.first {
            return "\(only.harnessName) \(only.latestVersion ?? "") available"
        }
        return "\(outdated.count) harness updates available"
    }

    private var subtitle: String {
        if !store.updating.isEmpty { return "New turns use the new version when it finishes." }
        return store.outdated.map { "\($0.harnessName) \($0.currentVersion ?? "?") → \($0.latestVersion ?? "?")" }.joined(separator: ", ")
    }

    var body: some View {
        HStack(spacing: 12) {
            if store.updating.isEmpty {
                Image(systemName: "arrow.up.circle.fill")
                    .foregroundStyle(.tint)
                    .font(.title3)
            } else {
                ProgressView()
            }
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(.subheadline.weight(.medium))
                Text(subtitle)
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .lineLimit(2)
            }
            Spacer()
            Image(systemName: "chevron.right")
                .font(.caption)
                .foregroundStyle(.tertiary)
        }
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
        .accessibilityHint("Opens harness updates")
    }
}

private struct DraftRowView: View {
    let draft: SessionDraft

    var body: some View {
        HStack(spacing: 12) {
            Image(systemName: "doc.text")
                .foregroundStyle(.secondary)
            VStack(alignment: .leading, spacing: 2) {
                Text(draft.prompt.prefix(60))
                    .font(.body)
                    .lineLimit(1)
                Text(draft.projectName)
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
            Spacer()
            Image(systemName: "chevron.right")
                .font(.caption)
                .foregroundStyle(.tertiary)
        }
        .padding(.vertical, 2)
        .contentShape(Rectangle())
    }
}

private struct SessionRowView: View {
    let session: SessionSummary

    private var harnessAndModel: String? {
        let parts = [session.harnessId.map { OptionsStore.shared.harnessName($0) }, session.model].compactMap { $0 }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }

    var body: some View {
        HStack(spacing: 12) {
            if session.nextUsageReset != nil {
                Image(systemName: "hourglass")
                    .font(.caption)
                    .foregroundStyle(.orange)
                    .frame(width: 8)
                    .accessibilityLabel("Paused at usage limit")
            } else {
                Circle()
                    .fill(SessionStatus(raw: session.status).color)
                    .frame(width: 8, height: 8)
                    .accessibilityLabel(SessionStatus(raw: session.status).label)
            }
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 6) {
                    Text(session.title ?? session.initialPrompt?.prefix(60).description ?? session.localId)
                        .font(.body)
                        .lineLimit(1)
                    if let pending = session.pendingApprovals, pending > 0 {
                        Text("\(pending)")
                            .font(.caption2.weight(.semibold))
                            .padding(.horizontal, 6)
                            .padding(.vertical, 1)
                            .background(Color.orange.opacity(0.2), in: Capsule())
                            .foregroundStyle(.orange)
                            .accessibilityLabel(pending == 1 ? "1 approval waiting" : "\(pending) approvals waiting")
                    }
                }
                HStack {
                    if let hold = session.nextUsageReset {
                        Text(UsageLimitFormat.shortResetLine(hold))
                            .font(.caption)
                            .foregroundStyle(.orange)
                    } else if let label = harnessAndModel {
                        Text(label).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                    }
                    Spacer()
                    Text(relativeTime(from: (session.lastActivityAt ?? session.startedAt) / 1000))
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
            }
        }
        .padding(.vertical, 2)
    }

    private func relativeTime(from epochSeconds: Double, now: Date = Date()) -> String {
        let diff = now.timeIntervalSince1970 - epochSeconds
        let minute = 60.0
        let hour = 3600.0
        let day = 86400.0
        let week = 604800.0
        if diff < minute { return "just now" }
        if diff < hour { return "\(Int((diff / minute).rounded()))m ago" }
        if diff < day { return "\(Int((diff / hour).rounded()))h ago" }
        if diff < week { return "\(Int((diff / day).rounded()))d ago" }
        let formatter = DateFormatter()
        formatter.dateStyle = .short
        formatter.timeStyle = .none
        return formatter.string(from: Date(timeIntervalSince1970: epochSeconds))
    }
}
