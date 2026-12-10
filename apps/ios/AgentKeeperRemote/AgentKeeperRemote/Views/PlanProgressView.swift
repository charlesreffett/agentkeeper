import SwiftUI

// One-line plan summary pinned above the transcript; tapping opens the detail.
struct PlanProgressStrip: View {
    let plan: SessionPlan
    let action: () -> Void

    private var summary: String {
        if !plan.todos.isEmpty {
            let done = plan.todos.filter { $0.status == "completed" }.count
            let current = plan.todos.first { $0.status == "in_progress" }
            let head = "\(done)/\(plan.todos.count) done"
            guard let current else { return head }
            return "\(head) · \(current.activeForm ?? current.content)"
        }
        if let linked = plan.plan {
            let done = linked.steps.filter { $0.status == "complete" }.count
            return "\(linked.planRef.map { "\($0) · " } ?? "")\(linked.title) · \(done)/\(linked.steps.count) steps"
        }
        return plan.progress.first?.note ?? "Plan"
    }

    var body: some View {
        Button(action: action) {
            HStack(spacing: 8) {
                Image(systemName: "checklist")
                    .foregroundStyle(Color.accentColor)
                Text(summary)
                    .lineLimit(1)
                    .truncationMode(.tail)
                    .foregroundStyle(.primary)
                Spacer(minLength: 4)
                Image(systemName: "chevron.right")
                    .font(.caption2)
                    .foregroundStyle(.tertiary)
            }
            .font(.caption)
            .padding(.horizontal, 12)
            .padding(.vertical, 8)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .background(Color(.secondarySystemBackground))
        .accessibilityLabel("Plan progress: \(summary)")
    }
}

struct PlanProgressSheet: View {
    let plan: SessionPlan
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            List {
                if !plan.todos.isEmpty {
                    Section("Agent checklist") {
                        ForEach(Array(plan.todos.enumerated()), id: \.offset) { _, todo in
                            StatusRow(text: todo.content, icon: Self.todoIcon(todo.status), tint: Self.todoTint(todo.status))
                        }
                    }
                }
                if let linked = plan.plan {
                    Section {
                        ForEach(linked.steps) { step in
                            StatusRow(text: step.title, icon: Self.stepIcon(step.status), tint: Self.stepTint(step.status))
                        }
                    } header: {
                        Text([linked.planRef, linked.title].compactMap { $0 }.joined(separator: " · "))
                    } footer: {
                        Text("Plan status: \(linked.status.capitalized)")
                    }
                }
                if let review = plan.latestReview {
                    Section("Latest push review") {
                        Label(
                            review.verdict == "approved" ? "Approved" : "Changes requested",
                            systemImage: review.verdict == "approved" ? "checkmark.seal" : "exclamationmark.bubble"
                        )
                        .foregroundStyle(review.verdict == "approved" ? .green : .orange)
                        if !review.summary.isEmpty {
                            Text(review.summary).font(.subheadline)
                        }
                        if review.findings > 0 {
                            Text("\(review.findings) finding\(review.findings == 1 ? "" : "s") — open on desktop for details")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                        }
                    }
                }
                if !plan.progress.isEmpty {
                    Section("Progress reports") {
                        ForEach(plan.progress) { entry in
                            VStack(alignment: .leading, spacing: 2) {
                                HStack {
                                    Text(entry.state.capitalized)
                                        .font(.caption.weight(.semibold))
                                        .foregroundStyle(Self.progressTint(entry.state))
                                    Spacer()
                                    if let date = Self.parseDate(entry.createdAt) {
                                        Text(date.formatted(.relative(presentation: .named)))
                                            .font(.caption2)
                                            .foregroundStyle(.secondary)
                                    }
                                }
                                Text(entry.note).font(.subheadline)
                            }
                        }
                    }
                }
            }
            .navigationTitle("Plan")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } }
            }
        }
    }

    private static func parseDate(_ iso: String) -> Date? {
        let withFraction = ISO8601DateFormatter()
        withFraction.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return withFraction.date(from: iso) ?? ISO8601DateFormatter().date(from: iso)
    }

    private static func todoIcon(_ status: String) -> String {
        switch status {
        case "completed": return "checkmark.circle.fill"
        case "in_progress": return "circle.dotted.circle"
        case "partial": return "circle.lefthalf.filled"
        default: return "circle"
        }
    }

    private static func todoTint(_ status: String) -> Color {
        switch status {
        case "completed": return .green
        case "in_progress": return .accentColor
        case "partial": return .orange
        default: return .secondary
        }
    }

    private static func stepIcon(_ status: String) -> String {
        switch status {
        case "complete": return "checkmark.circle.fill"
        case "running": return "circle.dotted.circle"
        case "failed": return "xmark.circle.fill"
        case "skipped": return "arrow.uturn.right.circle"
        case "replanning": return "arrow.triangle.2.circlepath.circle"
        default: return "circle"
        }
    }

    private static func stepTint(_ status: String) -> Color {
        switch status {
        case "complete": return .green
        case "running", "replanning": return .accentColor
        case "failed": return .red
        default: return .secondary
        }
    }

    private static func progressTint(_ state: String) -> Color {
        switch state {
        case "done": return .green
        case "blocked": return .orange
        default: return .accentColor
        }
    }
}

private struct StatusRow: View {
    let text: String
    let icon: String
    let tint: Color

    var body: some View {
        Label {
            Text(text).font(.subheadline)
        } icon: {
            Image(systemName: icon).foregroundStyle(tint)
        }
    }
}
