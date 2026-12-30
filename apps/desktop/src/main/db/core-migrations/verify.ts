import type { Schema } from './Schema'

const requiredSchema: Readonly<Record<string, readonly string[]>> = {
  review_notes: ['id', 'session_local_id', 'worktree_path', 'source', 'file', 'start_line', 'end_line', 'side', 'snippet', 'body', 'status', 'created_at', 'sent_at'],
  turn_snapshots: ['agent_local_id', 'turn', 'worktree_path', 'start_ref', 'end_ref', 'started_at', 'ended_at', 'other_writers_detected', 'skip_reason'],
  workflow_automation: ['project_path', 'workflow_id', 'state'],
  projects: ['path', 'name', 'remotes', 'last_opened_at', 'sort_order'],
  sessions: ['local_id', 'project_path', 'harness_id', 'initial_prompt', 'status', 'last_activity_at', 'last_user_message_at'],
  agents: ['local_id', 'session_local_id', 'sdk_session_id', 'transcript_history', 'handoff', 'harness_id', 'model', 'is_entry_point', 'status'],
  agency_handoffs: ['id', 'agency_instance_id', 'role_id', 'instance_index', 'summary', 'created_at'],
  session_context: ['agent_id', 'notes', 'checkpoint', 'pending', 'recovery'],
  session_images: ['agent_id', 'digest', 'name', 'mime', 'data', 'source', 'bytes'],
  app_state: ['key', 'value'],
  cost_entries: ['key', 'input_tokens', 'output_tokens', 'cost_usd', 'recorded_at'],
  drafts: ['session_local_id', 'text', 'attachments', 'updated_at'],
  queued_messages: ['id', 'agent_local_id', 'session_local_id', 'text', 'attachments', 'position', 'created_at', 'max_access'],
  session_stats: ['session_local_id', 'agent_local_id', 'total_tokens', 'total_cost_usd'],
  model_pricing: ['model_id', 'input_per_m', 'output_per_m', 'source', 'updated_at'],
  plans: ['id', 'project_id', 'session_id', 'agency_id', 'agency_scope', 'status', 'brief'],
  plan_sessions: ['plan_id', 'session_local_id', 'step_id', 'added_at'],
  progress_reports: ['id', 'plan_id', 'session_local_id', 'agent_local_id', 'step_id', 'state', 'note', 'created_at'],
  push_reviews: ['id', 'session_local_id', 'agent_local_id', 'plan_id', 'branch', 'base_sha', 'head_sha', 'verdict', 'summary', 'findings', 'created_at'],
  usage_scan_files: ['path', 'harness_id', 'ino', 'size', 'mtime_ms', 'offset', 'state'],
  usage_seen: ['key', 'hour'],
  usage_hourly: ['hour', 'harness_id', 'model', 'project_key', 'source', 'role_key', 'agency_key', 'origin', 'computed_cost_usd'],
  usage_sessions: ['harness_id', 'session_id', 'model', 'first_ts', 'last_ts'],
  plan_steps: ['id', 'plan_id', 'position', 'status', 'parallel', 'requires_approval'],
  plugin_storage: ['plugin_id', 'key', 'value'],
  project_trust: ['project_path', 'config_hash', 'trusted_at'],
  action_runs: ['id', 'project_path', 'worktree_path', 'action_id', 'trigger', 'status', 'started_at', 'output_tail'],
  worktree_ports: ['worktree_path', 'port_offset'],
  worktrees: ['path', 'project_path', 'branch', 'base_ref', 'head', 'created_by_session', 'created_at', 'owned', 'status', 'archived_tag', 'removed_at'],
  cleanup_runs: ['id', 'scope_kind', 'scope_id', 'project_path', 'status', 'plan', 'options', 'journal', 'report', 'started_at', 'ended_at'],
  remote_tokens: ['id', 'name', 'client', 'scopes', 'secret_hash', 'created_at', 'last_used_at', 'expires_at', 'revoked_at'],
  remote_audit: ['id', 'token_id', 'client', 'action', 'result', 'address', 'created_at', 'device_id'],
  remote_devices: ['id', 'name', 'public_key', 'scopes', 'max_access', 'paired_by', 'created_at', 'last_used_at', 'revoked_at'],
  runtime_events: ['seq', 'at', 'topic', 'payload'],
  runtime_event_log_state: ['singleton', 'last_seq', 'pruned_through'],
  plugin_registry: ['id', 'name', 'version', 'enabled', 'manifest', 'source', 'dev_path', 'granted_authority', 'action_required'],
}

export function verifyCurrentSchema(schema: Schema): void {
  for (const [table, columns] of Object.entries(requiredSchema)) {
    if (!schema.hasTable(table)) throw new Error(`Database schema is missing required table '${table}'`)
    for (const column of columns) {
      if (!schema.hasColumn(table, column)) {
        throw new Error(`Database schema is missing required column '${table}.${column}'`)
      }
    }
  }
}
