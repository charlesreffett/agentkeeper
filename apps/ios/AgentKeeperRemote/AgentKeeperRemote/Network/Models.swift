import Foundation

struct SessionSummary: Codable, Identifiable {
    let localId: String
    let projectPath: String?
    let title: String?
    var initialPrompt: String?
    let model: String?
    let status: String
    let harnessId: String?
    let startedAt: Double
    let lastActivityAt: Double?
    let usageLimitHolds: [UsageLimitHold]?
    // Absent from desktop builds that predate approvals.
    let pendingApprovals: Int?
    // Sent only to devices with a session limit.
    let access: String?
    var id: String { localId }

    // Earliest known reset; holds with no reset time sort last.
    var nextUsageReset: UsageLimitHold? {
        (usageLimitHolds ?? []).min { ($0.resetsAt ?? .infinity) < ($1.resetsAt ?? .infinity) }
    }
}

struct NewSessionOptions: Codable {
    let projects: [RecentProject]
    let focusedProjectPath: String?
    let models: [ModelOption]
    let defaultModel: String
    let defaultEffort: String
    let defaultUseWorktree: Bool
    let efforts: [String]
    let permissionModes: [String]
    let roles: [RoleOption]?
    let agencies: [AgencyOption]?
    let commands: [SlashCommand]?
    // Optional so options cached before the harness picker still decode.
    let harnesses: [HarnessOption]?
    let defaultHarnessId: String?

    func harness(_ id: String) -> HarnessOption? {
        harnesses?.first { $0.id == id }
    }
}

struct HarnessOption: Codable, Identifiable {
    let id: String
    let name: String
    let available: Bool
    let unavailableReason: String?
    let effort: Bool
    let permissionModes: Bool
    // Optional so desktops that predate harness-reported modes still decode.
    let permissionModeOptions: [PermissionModeOption]?
    let agencies: Bool
    let models: [ModelOption]
    let defaultModel: String
}

struct RecentProject: Codable, Identifiable {
    let path: String
    let name: String
    let repo: String?
    var id: String { path }
}

struct PermissionModeOption: Codable, Identifiable {
    let value: String
    let label: String
    let isDefault: Bool
    // Optional so options cached before session limits still decode.
    var access: String? = nil
    var id: String { value }
}

struct ModelOption: Codable, Identifiable {
    let value: String
    let label: String
    // Optional so desktops that predate per-model effort still decode.
    let effortLevels: [String]?
    let defaultEffort: String?
    var id: String { value }
}

struct RoleOption: Codable, Identifiable {
    let id: String
    let scope: String
    let name: String
    let description: String
}

struct AgencyOption: Codable, Identifiable {
    let id: String
    let scope: String
    let name: String
    let description: String
    // 'scope:id' — the key the create endpoint expects.
    var key: String { "\(scope):\(id)" }
}

struct CreateSessionResponse: Codable {
    let sessionId: String
}

// Mirrors the desktop `Attachment` shape: base64 content for images.
struct AttachmentPayload: Codable, Identifiable, Equatable {
    var id: UUID = UUID()
    let name: String
    let mimeType: String
    let content: String

    enum CodingKeys: String, CodingKey { case name, mimeType, content }

    var asJSON: [String: Any] {
        ["name": name, "mimeType": mimeType, "content": content]
    }
}

struct SlashCommand: Codable, Identifiable {
    let id: String
    let scope: String
    let name: String
    let body: String
    let pluginName: String?
    let projectPath: String?
    let path: String?
    let locations: [String]?
    let harnessIds: [String]?
    let shared: Bool?
    let conflict: Bool?
}

// GET /api/sessions/:id returns the session row spread flat with `agents` added.
struct HandoffPreview: Decodable {
    let agencyMode: String?
    let role: String?
    let revision: String
    let harnessId: String
    let model: String
    let permission: String
    let history: String
    let held: Bool
    let missing: Int
    let images: [String]
    let pendingImages: Int
    let imageInput: Bool
    let search: Bool
}

struct SessionDetail: Codable {
    let supportsHandoff: Bool?
    let localId: String
    let projectPath: String?
    let title: String?
    let status: String
    let model: String?
    let harnessId: String?
    let effort: String?
    let permissionMode: String?
    let branch: String?
    let worktreePath: String?
    let agencyName: String?
    let agents: [AgentSummary]
    let usageLimitHolds: [UsageLimitHold]?
    let access: String?
}

struct AgentSummary: Codable, Identifiable {
    struct Handoff: Codable { let solo: Bool }
    let handoff: Handoff?
    let harnessId: String?
    let model: String?
    let localId: String
    let roleName: String?
    let status: String
    let isEntryPoint: Bool
    var id: String { localId }
}

struct LiveEvent: Codable, Identifiable {
    let speakable:[String]?
    let uuid: String?
    let sessionId: String?
    let agentLocalId: String?
    let message: EventMessage?
    // History only: a collapsed run of tool calls instead of prose.
    let activity: ActivityEntry?

    // Live WS events have no transcript uuid; a per-instance fallback keeps ForEach
    // identity stable for them too.
    private let localId = UUID()

    enum CodingKeys: String, CodingKey { case uuid, sessionId, agentLocalId, message, activity, speakable }

    // Transcript uuid when present (also the pagination cursor); else the fallback.
    var id: String { uuid ?? localId.uuidString }
    var displayText: String { message?.message?.textContent ?? "" }
    var imageDatas: [Data] { message?.message?.imageDatas ?? [] }
    var isUser: Bool { message?.type == "user" }

    // Content-derived key for de-duping WS subscribe-replay against REST history.
    // Stays content-based (not uuid) so WS events without a uuid still match their
    // REST counterparts.
    var dedupKey: String { "\(message?.type ?? "")|\(displayText)" }
}

struct EventMessage: Codable {
    let type: String
    let message: MessageBody?
    let subtype: String?
}

struct MessageBody: Codable {
    let role: String?
    let content: ContentValue?

    enum CodingKeys: String, CodingKey { case role, content }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        role = try? c.decode(String.self, forKey: .role)
        if let s = try? c.decode(String.self, forKey: .content) {
            content = .text(s)
        } else if let blocks = try? c.decode([ContentBlock].self, forKey: .content) {
            content = .blocks(blocks)
        } else {
            content = nil
        }
    }

    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try? c.encode(role, forKey: .role)
        switch content {
        case .text(let s): try? c.encode(s, forKey: .content)
        case .blocks(let bs): try? c.encode(bs, forKey: .content)
        case nil: break
        }
    }

    enum ContentValue {
        case text(String)
        case blocks([ContentBlock])
    }

    var textContent: String {
        switch content {
        case .text(let s): return s
        case .blocks(let bs): return bs.compactMap { $0.text }.joined(separator: "\n")
        case nil: return ""
        }
    }

    // Base64 payloads of image blocks (attachments echoed back in the transcript).
    var imageDatas: [Data] {
        guard case .blocks(let bs) = content else { return [] }
        return bs.compactMap { block in
            guard block.type == "image", let b64 = block.source?.data else { return nil }
            return Data(base64Encoded: b64)
        }
    }

    var imageCount: Int {
        guard case .blocks(let blocks) = content else { return 0 }
        return blocks.filter { $0.type == "image" }.count
    }
}

struct ContentBlock: Codable {
    let type: String
    let text: String?
    let source: ImageSource?
}

struct ImageSource: Codable {
    let type: String?
    let mediaType: String?
    let data: String?

    enum CodingKeys: String, CodingKey {
        case type
        case mediaType = "media_type"
        case data
    }
}

struct ServerError: Codable {
    let error: String
}

// A message sent while its agent was busy. `held` messages were stopped by an
// interrupt and wait for "Send now" or the next message.
struct QueuedMessage: Codable, Identifiable, Equatable {
    let id: String
    let agentLocalId: String
    let sessionLocalId: String
    let text: String
    let attachmentNames: [String]
    let createdAt: Double
    let state: String

    var isHeld: Bool { state == "held" }
}

// WS push carrying one agent's full queue, oldest first.
struct QueueUpdate: Codable {
    let sessionLocalId: String
    let agentLocalId: String
    let messages: [QueuedMessage]
}

// Typed WS pushes carry a top-level `type`; transcript events don't.
struct StreamEnvelope: Codable {
    let type: String?
}

enum SessionStreamItem {
    case connected
    case event(LiveEvent)
    case queue(QueueUpdate)
    case usageLimit(UsageLimitUpdate)
    case status(StatusUpdate)
    case activity(LiveActivity)
    // Something in the session's plan changed; refetch it.
    case plan
    // An approval was requested or settled; refetch the pending list.
    case approvals
}

// A harness asking permission before running a command, editing a file or
// calling a tool. Times are epoch milliseconds.
struct Approval: Codable, Identifiable, Equatable {
    let id: String
    let agentLocalId: String
    let sessionLocalId: String
    let agentLabel: String?
    let request: ApprovalRequest
    let status: String
    let createdAt: Double
}

struct ApprovalRequest: Codable, Equatable {
    struct Option: Codable, Identifiable, Equatable {
        let id: String
        let label: String
        let decision: String
        let scope: String
        // Absent when this phone may give any answer.
        let permitted: Bool?
        var isDeny: Bool { decision == "deny" }
    }
    struct Subagent: Codable, Equatable {
        let label: String
    }
    let kind: String
    let title: String
    let toolName: String?
    let command: String?
    let cwd: String?
    let diff: String?
    let filePath: String?
    let plan: String?
    let subagent: Subagent?
    let options: [Option]

    var kindLabel: String {
        switch kind {
        case "command": return "Run command"
        case "file-edit": return "Edit file"
        case "plan": return "Approve plan"
        case "network": return "Network access"
        default: return "Use tool"
        }
    }
}

// An agent stopped by a plan usage limit. Times are epoch milliseconds.
struct UsageLimitHold: Codable, Identifiable, Equatable {
    let uncertain: Bool?
    let sessionId: String
    let agentLocalId: String
    let resetsAt: Double?
    let windowLabel: String?
    let autoContinue: Bool
    let nextAttemptAt: Double?
    var id: String { agentLocalId }

    var resetDate: Date? { resetsAt.map { Date(timeIntervalSince1970: $0 / 1000) } }
    var nextAttemptDate: Date? { nextAttemptAt.map { Date(timeIntervalSince1970: $0 / 1000) } }
}

// `hold` is null once the agent continues or the hold is dropped.
struct UsageLimitUpdate: Codable {
    let sessionId: String
    let agentLocalId: String
    let hold: UsageLimitHold?
}

// Agent-level when `agentLocalId` is set; otherwise a session-level change
// such as a generated title.
struct StatusUpdate: Codable {
    let targetChanged: Bool?
    let sessionId: String
    let agentLocalId: String?
    let status: String?
    let error: String?
    let title: String?
}

// Mirrors the desktop's LiveSessionStatus and its session roll-up rules.
enum SessionStatus: String {
    case starting, running, idle, blocked, suspended, completed, inactive, error

    init(raw: String?) {
        self = raw.flatMap(SessionStatus.init(rawValue:)) ?? .idle
    }

    static func rollUp(_ agentStatuses: [SessionStatus]) -> SessionStatus {
        if agentStatuses.isEmpty { return .idle }
        if agentStatuses.contains(where: { $0 == .running || $0 == .starting }) { return .running }
        if agentStatuses.contains(.blocked) { return .blocked }
        if agentStatuses.allSatisfy({ $0 == .completed }) { return .completed }
        if agentStatuses.allSatisfy({ $0 == .inactive }) { return .inactive }
        if agentStatuses.contains(.error) { return .error }
        return .idle
    }

    var isActive: Bool { self == .running || self == .starting }

    var label: String {
        switch self {
        case .starting: return "Starting"
        case .running: return "Running"
        case .idle: return "Idle"
        case .blocked: return "Waiting"
        case .suspended: return "Suspended"
        case .completed: return "Completed"
        case .inactive: return "Inactive"
        case .error: return "Error"
        }
    }
}

// One entry in the composer's `/` menu for a harness: a command, or a skill
// the harness invokes natively. `name` is what follows the slash.
struct Invocable: Codable, Identifiable, Equatable {
    let kind: String
    let name: String
    let description: String
    let argumentHint: String?
    let source: String
    let pluginName: String?
    var id: String { "\(kind):\(name)" }

    var isSkill: Bool { kind == "skill" }
    var sourceLabel: String { pluginName ?? source }
}

extension SlashCommand {
    // Offline and older-desktop fallback: commands only, no skills.
    var asInvocable: Invocable {
        Invocable(kind: "command", name: id, description: "", argumentHint: nil, source: scope, pluginName: pluginName)
    }
}

struct ActivityEntry: Codable {
    let label: String
    let failed: Bool
    let items: [ActivityItemEntry]
}

struct ActivityItemEntry: Codable {
    let label: String
    let failed: Bool
}

// Present-tense label for the tool call an agent just started.
struct LiveActivity: Codable {
    let sessionId: String
    let agentLocalId: String?
    let label: String
}

// MARK: - Usage

struct UsageLimitsEntry: Codable, Identifiable {
    let harnessId: String
    let harnessName: String
    // Nil until the harness has been read once.
    let snapshot: LimitSnapshot?
    let refreshing: Bool
    var id: String { harnessId }
}

struct LimitSnapshot: Codable {
    let available: Bool
    let reason: String?
    let plan: String?
    let windows: [LimitWindow]
    let capturedAt: Double
}

struct LimitWindow: Codable, Identifiable {
    let id: String
    let label: String
    // 0–100; above 100 when a plan allows overage.
    let usedPercent: Double
    let windowMinutes: Double?
    let resetsAt: Double?

    var resetDate: Date? { resetsAt.map { Date(timeIntervalSince1970: $0 / 1000) } }
}

struct UsageTotals: Codable {
    let processedTokens: Double
    let requests: Double
    let costUsd: Double
    let unpricedTokens: Double
    let cacheRead: Double
    let uncachedInput: Double
    let cacheWrite: Double
}

struct UsageGroupRow: Codable, Identifiable {
    let key: String
    let label: String
    let totals: UsageTotals
    var id: String { key }
}

struct UsageSummary: Codable {
    let totals: UsageTotals
    let previousTotals: UsageTotals?
    let groups: [UsageGroupRow]
}

// MARK: - Plan progress

struct SessionPlan: Codable {
    let todos: [PlanTodo]
    let plan: PlanSummary?
    let progress: [ProgressEntry]
    let latestReview: ReviewSummary?

    var isEmpty: Bool { todos.isEmpty && plan == nil && progress.isEmpty && latestReview == nil }
}

struct PlanTodo: Codable {
    let content: String
    let status: String
    let activeForm: String?
}

struct PlanSummary: Codable {
    let id: String
    let planRef: String?
    let title: String
    let status: String
    let steps: [PlanStepSummary]
}

struct PlanStepSummary: Codable, Identifiable {
    let id: String
    let title: String
    let status: String
}

struct ProgressEntry: Codable, Identifiable {
    let id: Int
    let state: String
    let note: String
    let stepId: String?
    let createdAt: String
}

struct ReviewSummary: Codable {
    let verdict: String
    let summary: String
    let findings: Int
    let createdAt: String
}


// MARK: - Harness updates

struct HarnessUpdateResult: Codable {
    // updated | unchanged | failed
    let outcome: String
    let fromVersion: String?
    let toVersion: String?
    let message: String
    let output: String?
    let finishedAt: Double
}

struct HarnessVersionState: Codable, Identifiable {
    let harnessId: String
    let harnessName: String
    // missing | current | outdated | unknown
    let status: String
    // idle | checking | updating
    let activity: String
    let currentVersion: String?
    let latestVersion: String?
    // self | npm | pnpm | bun | homebrew | unknown
    let source: String
    let updateCommand: String?
    let canUpdate: Bool
    let checkedAt: Double?
    let checkError: String?
    let lastResult: HarnessUpdateResult?
    var id: String { harnessId }

    var isOutdated: Bool { status == "outdated" }
    var isUpdating: Bool { activity == "updating" }

    var sourceLabel: String {
        switch source {
        case "self": return "Native installer"
        case "npm": return "npm global"
        case "pnpm": return "pnpm global"
        case "bun": return "Bun global"
        case "homebrew": return "Homebrew"
        default: return "Unrecognized install"
        }
    }
}

struct HarnessUpdatesSnapshot: Codable {
    let harnesses: [HarnessVersionState]
    let autoCheck: Bool
}
