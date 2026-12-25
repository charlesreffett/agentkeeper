import Foundation

enum DeviceScope: String, Codable, CaseIterable {
    case read, control, admin

    var explanation: String {
        switch self {
        case .read: return "See sessions, transcripts, and usage"
        case .control: return "Start sessions, send messages, and answer approvals"
        case .admin: return "Change settings, updates, and paired devices, and do anything this account can"
        }
    }
}

/// How much a session may do on its own, least first. Mirrors the runtime's AccessLevel.
enum AccessLevel: Int, Codable, Comparable {
    case read, ask, edit, full

    init?(name: String) {
        switch name {
        case "read": self = .read
        case "ask": self = .ask
        case "edit": self = .edit
        case "full": self = .full
        default: return nil
        }
    }

    static func < (a: AccessLevel, b: AccessLevel) -> Bool { a.rawValue < b.rawValue }

    var explanation: String {
        switch self {
        case .read: return "Only sessions that read and change nothing"
        case .ask: return "Sessions that ask before every edit and command"
        case .edit: return "Sessions that edit project files on their own and ask before commands"
        case .full: return "Any session, including full access"
        }
    }
}

/// What this phone may do on one runtime. The runtime enforces it; the app
/// uses it to hide or explain what would be refused.
struct DeviceAccess: Codable, Equatable {
    var scopes: Set<DeviceScope>
    var maximum: AccessLevel

    /// Access tokens have no session limit, and the app can't see their scopes.
    static let token = DeviceAccess(scopes: Set(DeviceScope.allCases), maximum: .full)

    var canControl: Bool { scopes.contains(.control) }
    var isAdmin: Bool { scopes.contains(.admin) }

    /// `level` is absent when the runtime puts no limit on this caller. One the
    /// app doesn't know counts as full access.
    func allows(_ level: String?) -> Bool {
        guard let level else { return true }
        return (AccessLevel(name: level) ?? .full) <= maximum
    }

    func canDrive(_ level: String?) -> Bool { canControl && allows(level) }

    /// Why a session can only be watched, or nil when this phone may drive it.
    func watchOnlyReason(_ level: String?) -> String? {
        if !canControl { return "This phone can only watch. Pair it again with control to send messages." }
        if !allows(level) { return "This session has more access than this phone may use, so you can only watch it here." }
        return nil
    }
}
