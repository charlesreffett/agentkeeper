import SwiftUI
import UIKit

struct HarnessUpdatesView: View {
    let client: APIClient
    @ObservedObject var store: HarnessUpdatesStore
    // Updating runs installers on the computer.
    private var canUpdate: Bool { client.access.isAdmin }


    var body: some View {
        List {
            if let error = store.error {
                Section {
                    Label(error, systemImage: "exclamationmark.triangle")
                        .font(.footnote)
                        .foregroundStyle(.red)
                }
            }

            if canUpdate, store.oneTapUpdatable.count > 1 {
                Section {
                    Button("Update All") {
                        Task { await store.update(store.oneTapUpdatable.map(\.harnessId), client: client) }
                    }
                }
            }

            Section {
                ForEach(store.harnesses) { harness in
                    HarnessUpdateRow(harness: harness, mayUpdate: canUpdate) {
                        Task { await store.update([harness.harnessId], client: client) }
                    }
                }
            } header: {
                Text("On \(client.runtime.name)")
            } footer: {
                Text(footerText)
            }
        }
        .navigationTitle("Harness Updates")
        .toolbar {
            ToolbarItem(placement: .navigationBarTrailing) {
                if store.isChecking {
                    ProgressView()
                } else if canUpdate {
                    Button("Check") { Task { await store.check(client: client) } }
                }
            }
        }
        .refreshable { if canUpdate { await store.check(client: client) } else { await store.load(client: client) } }
        .task { await store.load(client: client) }
        .task { await store.watch(client: client) }
        .overlay {
            if store.snapshot == nil && store.error == nil {
                ProgressView()
            } else if store.snapshot != nil && store.harnesses.isEmpty {
                ContentUnavailableView("No Harnesses", systemImage: "shippingbox", description: Text("The computer has no updatable harnesses."))
            }
        }
    }

    private var footerText: String {
        let base = "Each CLI updates through whatever installed it. Running turns finish on the version they started with."
        guard canUpdate else { return base + " This phone can see updates but not install them. Pair it with admin access to update from here." }
        guard let snapshot = store.snapshot else { return base }
        return snapshot.autoCheck
            ? base + " The computer checks for new releases every few hours."
            : base + " Automatic checks are off on the computer; pull to check now."
    }
}

private struct HarnessUpdateRow: View {
    let harness: HarnessVersionState
    let mayUpdate: Bool
    let onUpdate: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 10) {
                Circle()
                    .fill(dotColor)
                    .frame(width: 8, height: 8)
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 2) {
                    HStack(spacing: 6) {
                        Text(harness.harnessName)
                        if let version = harness.currentVersion {
                            Text(version).foregroundStyle(.secondary).monospacedDigit()
                        }
                    }
                    Text(statusLine)
                        .font(.caption)
                        .foregroundStyle(harness.isOutdated ? .primary : .secondary)
                }
                Spacer()
                trailing
            }

            if harness.status != "missing", !harness.canUpdate, let command = harness.updateCommand {
                Text(command)
                    .font(.caption.monospaced())
                    .padding(.horizontal, 6)
                    .padding(.vertical, 3)
                    .background(Color(.secondarySystemFill), in: RoundedRectangle(cornerRadius: 4))
                    .contextMenu {
                        Button("Copy Command", systemImage: "doc.on.doc") { UIPasteboard.general.string = command }
                    }
                Text("Run this on the computer.")
                    .font(.caption2)
                    .foregroundStyle(.secondary)
            }

            if let result = harness.lastResult, result.outcome == "failed" {
                Text("Last update failed: \(result.message)")
                    .font(.caption)
                    .foregroundStyle(.red)
            }
        }
        .padding(.vertical, 2)
    }

    @ViewBuilder private var trailing: some View {
        if harness.isUpdating {
            ProgressView()
                .accessibilityLabel("Updating")
        } else if !mayUpdate {
            EmptyView()
        } else if harness.canUpdate && harness.isOutdated {
            Button("Update", action: onUpdate)
                .buttonStyle(.borderedProminent)
                .controlSize(.small)
        } else if harness.canUpdate && harness.status == "unknown" && harness.source == "self" && harness.checkedAt != nil {
            Button("Run Updater", action: onUpdate)
                .buttonStyle(.bordered)
                .controlSize(.small)
        }
    }

    private var dotColor: Color {
        switch harness.status {
        case "outdated": return .accentColor
        case "current": return .green
        default: return .secondary.opacity(0.4)
        }
    }

    private var statusLine: String {
        if harness.isUpdating { return "Updating…" }
        switch harness.status {
        case "missing": return "Not installed"
        case "outdated": return "\(harness.sourceLabel) · \(harness.latestVersion ?? "") available"
        case "current": return "\(harness.sourceLabel) · Up to date"
        default:
            if let error = harness.checkError { return "Couldn’t check: \(error)" }
            if harness.canUpdate && harness.source == "self" && harness.checkedAt != nil {
                return "\(harness.sourceLabel) · No release feed"
            }
            return "\(harness.sourceLabel) · Not checked yet"
        }
    }
}
