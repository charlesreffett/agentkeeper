import SwiftUI

struct UsageView: View {
    @ObservedObject var config: AppConfig

    @State private var limits: [UsageLimitsEntry] = []
    @State private var summary: UsageSummary? = nil
    @State private var rangeDays = 7
    @State private var groupBy = "model"
    @State private var error: String? = nil
    @State private var isLoading = false

    private var client: APIClient { APIClient(config: config) }

    private static let ranges: [(Int, String)] = [(1, "24h"), (7, "7 days"), (30, "30 days")]
    private static let groupings: [(String, String)] = [("model", "Model"), ("harness", "Harness"), ("project", "Project")]
    private static let costLabel = "Estimated cost / API value"
    private static let costExplanation = "API-key sessions: estimated spend. Subscription sessions: API-equivalent value, not an additional charge. Amounts may differ from your bill."

    var body: some View {
        List {
            if let error {
                Section {
                    Label(error, systemImage: "exclamationmark.triangle")
                        .font(.footnote)
                        .foregroundStyle(.red)
                }
            }

            Section("Plan limits") {
                if limits.isEmpty && !isLoading {
                    Text("No harness reports plan limits.")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                }
                ForEach(limits) { entry in
                    LimitsEntryView(entry: entry)
                }
            }

            Section {
                Picker("Range", selection: $rangeDays) {
                    ForEach(Self.ranges, id: \.0) { Text($0.1).tag($0.0) }
                }
                .pickerStyle(.segmented)
                .listRowSeparator(.hidden)

                if let summary {
                    totalsView(summary)
                }
            } header: {
                Text("Spend")
            } footer: {
                Text(footerText)
            }

            if let summary, !summary.groups.isEmpty {
                Section {
                    Picker("Group by", selection: $groupBy) {
                        ForEach(Self.groupings, id: \.0) { Text($0.1).tag($0.0) }
                    }
                    .pickerStyle(.segmented)
                    .listRowSeparator(.hidden)
                    ForEach(summary.groups.sorted { $0.totals.costUsd > $1.totals.costUsd }.prefix(10)) { row in
                        HStack {
                            Text(row.label).lineLimit(1).truncationMode(.middle)
                            Spacer()
                            VStack(alignment: .trailing, spacing: 2) {
                                Text(UsageNumbers.cost(row.totals)).monospacedDigit()
                                Text("\(UsageNumbers.tokens(row.totals.processedTokens)) tokens")
                                    .font(.caption2)
                                    .foregroundStyle(.secondary)
                            }
                        }
                    }
                } header: {
                    Text("Breakdown")
                }
            }
        }
        .navigationTitle("Usage")
        .navigationBarTitleDisplayMode(.inline)
        .overlay { if isLoading && summary == nil && limits.isEmpty { ProgressView() } }
        .refreshable { await load(refresh: "force") }
        .task { await load(refresh: "ifStale") }
        .task(id: "\(rangeDays)|\(groupBy)") { await loadSummary() }
    }

    private var footerText: String {
        var parts = [Self.costExplanation]
        if let unpriced = summary?.totals.unpricedTokens, unpriced > 0 {
            parts.append("\(UsageNumbers.tokens(unpriced)) tokens are on models with no published price and are excluded from cost.")
        }
        return parts.joined(separator: " ")
    }

    private func totalsView(_ summary: UsageSummary) -> some View {
        let t = summary.totals
        let prior = summary.previousTotals
        return VStack(alignment: .leading, spacing: 10) {
            VStack(alignment: .leading, spacing: 2) {
                Text(Self.costLabel).font(.caption).foregroundStyle(.secondary)
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text(UsageNumbers.cost(t)).font(.title2.weight(.semibold)).monospacedDigit()
                    if let delta = UsageNumbers.delta(t.costUsd, prior?.costUsd) {
                        Text(delta).font(.caption).foregroundStyle(.secondary)
                    }
                }
            }
            HStack(spacing: 24) {
                stat("Tokens", UsageNumbers.tokens(t.processedTokens), UsageNumbers.delta(t.processedTokens, prior?.processedTokens))
                stat("Requests", Int(t.requests).formatted(), UsageNumbers.delta(t.requests, prior?.requests))
            }
        }
        .padding(.vertical, 4)
    }

    private func stat(_ label: String, _ value: String, _ delta: String?) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(label).font(.caption).foregroundStyle(.secondary)
            Text(value).font(.headline).monospacedDigit()
            if let delta { Text(delta).font(.caption2).foregroundStyle(.secondary) }
        }
    }

    private func load(refresh: String) async {
        isLoading = true
        error = nil
        async let limitsTask: Void = loadLimits(refresh: refresh)
        async let summaryTask: Void = loadSummary()
        _ = await (limitsTask, summaryTask)
        isLoading = false
    }

    private func loadLimits(refresh: String) async {
        do {
            limits = try await client.usageLimits(refresh: refresh)
            // Background refreshes finish on the desktop; pick them up shortly.
            var attempts = 0
            while limits.contains(where: { $0.refreshing }) && attempts < 5 {
                attempts += 1
                try await Task.sleep(nanoseconds: 2_000_000_000)
                limits = try await client.usageLimits(refresh: "cached")
            }
        } catch is CancellationError {
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func loadSummary() async {
        do {
            summary = try await client.usageSummary(rangeDays: rangeDays, groupBy: groupBy)
        } catch is CancellationError {
        } catch {
            self.error = error.localizedDescription
        }
    }
}

private struct LimitsEntryView: View {
    let entry: UsageLimitsEntry

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text(entry.harnessName).font(.subheadline.weight(.semibold))
                if let plan = entry.snapshot?.plan {
                    Text(plan).font(.caption).foregroundStyle(.secondary)
                }
                Spacer()
                if entry.refreshing { ProgressView().controlSize(.small) }
            }
            if let snapshot = entry.snapshot {
                if !snapshot.available {
                    Text(snapshot.reason ?? "Limits aren't available for this account.")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                } else {
                    ForEach(snapshot.windows) { window in
                        LimitWindowRow(window: window)
                    }
                }
            } else {
                Text("Not read yet").font(.caption).foregroundStyle(.secondary)
            }
        }
        .padding(.vertical, 4)
    }
}

private struct LimitWindowRow: View {
    let window: LimitWindow

    private var tint: Color {
        window.usedPercent >= 90 ? .red : window.usedPercent >= 70 ? .orange : .green
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack {
                Text(window.label).font(.caption)
                Spacer()
                Text("\(Int(window.usedPercent.rounded()))%").font(.caption.monospacedDigit())
            }
            ProgressView(value: min(max(window.usedPercent, 0), 100), total: 100)
                .tint(tint)
                .accessibilityLabel("\(window.label) used")
                .accessibilityValue("\(Int(window.usedPercent.rounded())) percent")
            if let reset = window.resetDate {
                Text("Resets \(UsageLimitFormat.clock(reset)) (\(UsageLimitFormat.countdown(to: reset)))")
                    .font(.caption2)
                    .foregroundStyle(.secondary)
            }
        }
    }
}

enum UsageNumbers {
    static func cost(_ totals: UsageTotals) -> String {
        if totals.costUsd == 0 && totals.unpricedTokens > 0 { return "—" }
        return totals.costUsd.formatted(.currency(code: "USD").precision(.fractionLength(2)))
    }

    static func tokens(_ value: Double) -> String {
        value.formatted(.number.notation(.compactName).precision(.significantDigits(3)))
    }

    static func delta(_ current: Double, _ previous: Double?) -> String? {
        guard let previous, previous > 0 else { return nil }
        let change = (current - previous) / previous
        return "\(change >= 0 ? "+" : "")\(change.formatted(.percent.precision(.fractionLength(0)))) vs prior"
    }
}
