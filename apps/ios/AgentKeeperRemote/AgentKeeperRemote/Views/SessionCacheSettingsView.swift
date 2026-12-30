import SwiftUI

struct SessionCacheSettingsView: View {
    @ObservedObject private var cache = SessionCacheStore.shared
    private let budgetOptions = [10, 25, 50]

    var body: some View {
        Form {
            Section {
                Toggle(
                    "Save conversations for offline reading",
                    isOn: Binding(
                        get: { cache.enabled }, set: { cache.setEnabled($0) }
                    ))
                HStack {
                    Text("Used")
                    Spacer()
                    Text(ByteCountFormatter.string(fromByteCount: Int64(cache.usage().bytes), countStyle: .file))
                        .foregroundStyle(.secondary)
                }
                HStack {
                    Text("Conversations")
                    Spacer()
                    Text("\(cache.usage().conversationCount) of \(SessionCacheStore.conversationLimit)")
                        .foregroundStyle(.secondary)
                }
                Picker(
                    "Storage limit",
                    selection: Binding(
                        get: { cache.totalBudget / (1024 * 1024) },
                        set: { cache.setBudget($0 * 1024 * 1024) }
                    )
                ) {
                    ForEach(budgetOptions, id: \.self) { Text("\($0) MB").tag($0) }
                }
                .disabled(!cache.enabled)
                Button("Clear conversation cache", role: .destructive) { cache.clearConversations() }
                    .disabled(cache.usage().conversationCount == 0)
            } header: {
                Text("Conversation cache")
            } footer: {
                Text("iOS may remove these files at any time. Drafts are kept when caches are cleared.")
            }
            Section {
                Button("Clear all session caches", role: .destructive) { cache.clearAllCaches() }
            } header: {
                Text("Session snapshots")
            }
        }
        .navigationTitle("Offline Storage")
        .navigationBarTitleDisplayMode(.inline)
    }
}
