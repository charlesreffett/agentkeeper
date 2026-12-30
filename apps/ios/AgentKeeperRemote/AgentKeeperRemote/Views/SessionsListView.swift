import SwiftUI

struct SessionsListView: View {
    @ObservedObject var store: RuntimeStore
    let client: APIClient
    @ObservedObject private var draftStore = DraftStore.shared
    @State private var sessions: [SessionSummary] = []
    @State private var isLoading = false
    @State private var error: String? = nil
    @State private var connectionFailed = false
    @State private var isOnline = false
    @State private var showingSetup = false
    @State private var showingNewSession = false
    @State private var editingDraft: SessionDraft? = nil
    @State private var deleteError: String? = nil
    @State private var canUpgradePairing = false
    @State private var isScanning = false
    @AppStorage("dismissedPairingUpgrade") private var dismissedUpgrade = ""
    @State private var showingHarnessUpdates = false
    @StateObject private var harnessUpdates = HarnessUpdatesStore()
    private let sessionCache = SessionCacheStore.shared
    @State private var lastSync: Date?

    private var drafts: [SessionDraft] { client.access.canControl ? draftStore.drafts(for: client.runtime) : [] }
    private var isEmpty: Bool { sessions.isEmpty && drafts.isEmpty }

    var body: some View {
        List {
            if !isOnline && !isEmpty && (connectionFailed || lastSync != nil) {
                Section {
                    Label(connectionFailed ? "Can't reach \(client.runtime.name)" : "Showing saved sessions",
                          systemImage: connectionFailed ? "wifi.slash" : "clock")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                    if let synced = lastSync {
                        Text("Saved \(synced.formatted(date: .abbreviated, time: .shortened))")
                            .font(.caption).foregroundStyle(.secondary)
                    }
                }
            }
            if canUpgradePairing, dismissedUpgrade != client.runtime.id {
                Section {
                    VStack(alignment: .leading, spacing: 8) {
                        Text("Pair this phone again").font(.subheadline.weight(.medium))
                        Text("This phone connects with a shared access token. Pairing again gives it a key of its own that can't be copied. Until then, everything keeps working.")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                        HStack {
                            Button("Scan pairing code") { isScanning = true }.buttonStyle(.bordered)
                            Button("Not now") { dismissedUpgrade = client.runtime.id }.buttonStyle(.borderless)
                        }
                        .font(.footnote)
                    }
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
            if !drafts.isEmpty {
                Section("Drafts") {
                    ForEach(drafts) { draft in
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
            Section(drafts.isEmpty ? "" : "Sessions") {
                ForEach(sessions) { session in
                    NavigationLink(destination: SessionDetailView(session: session, client: client)) {
                        SessionRowView(session: session)
                    }
                    .swipeActions(edge: .trailing, allowsFullSwipe: true) {
                        if client.access.canDrive(session.access) && isOnline {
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
        }
        .listStyle(.plain)
        .navigationTitle("Sessions")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .principal) {
                RuntimeMenu(store: store, title: "Sessions") { showingSetup = true }
            }
            if client.access.canControl {
                ToolbarItem(placement: .navigationBarTrailing) {
                    Button { showingNewSession = true } label: {
                        Image(systemName: "plus")
                    }
                    .accessibilityLabel("New session")
                }
            }
            ToolbarItem(placement: .navigationBarTrailing) {
                NavigationLink {
                    UsageView(client: client)
                } label: {
                    Image(systemName: "gauge.with.needle")
                }
                .accessibilityLabel("Usage")
            }
            ToolbarItem(placement: .navigationBarLeading) {
                Menu {
                    Button("Computers & Voice", systemImage: "desktopcomputer") { showingSetup = true }
                    Button("Harness Updates", systemImage: "arrow.up.circle") { showingHarnessUpdates = true }
                } label: {
                    Image(systemName: "gearshape")
                }
                .accessibilityLabel("Settings")
            }
        }
        .refreshable { await loadSessions() }
        .task { await loadSessions() }
        .task { await watchSessions() }
        .task { await OptionsStore.shared.syncIfStale(client: client) }
        .task { await harnessUpdates.load(client: client) }
        .task { await harnessUpdates.watch(client: client) }
        .task { canUpgradePairing = await client.offersDevicePairing() }
        .scansPairingCode(store, isPresented: $isScanning)
        .navigationDestination(isPresented: $showingHarnessUpdates) {
            HarnessUpdatesView(client: client, store: harnessUpdates)
        }
        .overlay {
            if isLoading && isEmpty {
                ProgressView()
            } else if connectionFailed, isEmpty {
                ContentUnavailableView {
                    Label("Can't Reach \(client.runtime.name)", systemImage: "wifi.slash")
                } description: {
                    Text("Make sure AgentKeeper is running there and that this phone can reach its network.")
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
                ContentUnavailableView("No Sessions", systemImage: "terminal", description: Text(client.access.canControl ? "Start one here or on the computer." : "Sessions started on the computer appear here."))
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
            SetupView(store: store, onDismiss: { showingSetup = false })
        }
        .sheet(isPresented: $showingNewSession) {
            NewSessionView(
                client: client,
                onCreated: { _ in
                    showingNewSession = false
                    Task { await loadSessions() }
                },
                onDismiss: { showingNewSession = false }
            )
            .confirmsPairing(store)
        }
        .sheet(item: $editingDraft) { draft in
            NewSessionView(
                client: client,
                draft: draft,
                onCreated: { _ in
                    editingDraft = nil
                    Task { await loadSessions() }
                },
                onDismiss: { editingDraft = nil }
            )
            .confirmsPairing(store)
        }
    }

    private func deleteSession(_ session: SessionSummary) async {
        guard isOnline else { return }
        // Optimistic removal so the row animates out with the swipe; restore on failure.
        let removed = sessions
        withAnimation(.easeOut(duration: 0.2)) {
            sessions.removeAll { $0.localId == session.localId }
        }
        do {
            try await client.deleteSession(id: session.localId)
            SessionCacheStore.shared.removeSession(session.localId, for: client.runtime)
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
        if sessions.isEmpty, let cached = sessionCache.sessions(for: client.runtime) {
            sessions = cached.sessions
            lastSync = cached.savedAt
        }
        isLoading = true
        error = nil
        do {
            let authorized = try await client.listSessions()
            sessions = authorized
            let synced = Date()
            lastSync = synced
            sessionCache.saveSessions(authorized, for: client.runtime, at: synced)
            sessionCache.reconcileSessions(Set(authorized.map(\.localId)), runtime: client.runtime)
            connectionFailed = false
            isOnline = true
        } catch let e as APIError {
            connectionFailed = e.isConnectionFailure
            isOnline = false
            self.error = e.errorDescription
        } catch {
            connectionFailed = false
            isOnline = false
            self.error = error.localizedDescription
        }
        isLoading = false
    }

    // The runtime announces every change of any session's status. Updates missed
    // while disconnected are not repeated, so each connection starts with a reload.
    private func watchSessions() async {
        var backoff = Backoff()
        while !Task.isCancelled {
            do {
                for await _ in try await client.sessionListChanges() {
                    backoff.reset()
                    await loadSessions()
                }
                if Task.isCancelled { return }
                connectionFailed = true
                isOnline = false
                self.error = "Disconnected. Showing saved sessions; reconnecting…"
            } catch let failure as APIError {
                self.error = failure.errorDescription
                connectionFailed = failure.isConnectionFailure
                if failure.isConnectionFailure { isOnline = false }
                if !failure.isConnectionFailure { return }
            } catch { self.error = error.localizedDescription }
            await backoff.wait()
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
