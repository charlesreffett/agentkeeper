PRAGMA foreign_keys=OFF;
BEGIN TRANSACTION;
CREATE TABLE app_migrations (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      checksum TEXT NOT NULL,
      applied_at INTEGER NOT NULL,
      duration_ms INTEGER NOT NULL,
      app_version TEXT
    );
INSERT INTO app_migrations VALUES(1,'current-schema-baseline','98391cf89e1716330c46947163779c3b95496c3c5686f38559793e7c55197902',1760000000000,0,'released-fixture');
INSERT INTO app_migrations VALUES(2,'plugin-work-item-boundary','7be2e65a6d72d5ecf9f5c8f8a0dd194f6470c165c48cfdbe3b200d2ec6107b1f',1760000000000,0,'released-fixture');
INSERT INTO app_migrations VALUES(3,'plugin-permission-grants','bc966178192b7f79600b52dc73cebf44250373ee7e738fab298c95532a16e028',1760000000000,0,'released-fixture');
INSERT INTO app_migrations VALUES(4,'provider-neutral-project-remotes','5f31e8728eb796eb0ddcdb62db59478ecc864003b14b3384001fb9b52e357155',1760000000000,0,'released-fixture');
INSERT INTO app_migrations VALUES(5,'plan-orchestration','7ea02c42981a5d212ec7e8c46c451967d4572d04657d4caf50e690938c48edbf',1760000000000,0,'released-fixture');
INSERT INTO app_migrations VALUES(6,'usage','79091d8839fe96555f59b5f63d258df0d9e47ae309b856e55e783425b391a7c1',1760000000000,0,'released-fixture');
INSERT INTO app_migrations VALUES(7,'queued-messages','210ade612520d3af361bc13fa659277fd24fce5cbf2d48da0cd828d30ae4e644',1760000000000,0,'released-fixture');
INSERT INTO app_migrations VALUES(8,'agent-harness','4614822ccf2a01787cbe080de0026ca1199fef2968249cbc4b32847a0eaaca00',1760000000000,0,'released-fixture');
CREATE TABLE projects (
  path TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  last_opened_at INTEGER NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0
, "remotes" TEXT NOT NULL DEFAULT '[]');
INSERT INTO projects VALUES('/work/alpha','alpha',1760000000000,0,'[{"name":"origin","url":"https://github.com/acme/alpha","provider":"github","repository":"acme/alpha"}]');
INSERT INTO projects VALUES('/work/beta','beta',1760000000001,1,'[]');
INSERT INTO projects VALUES('/work/gamma','gamma',1760000000002,2,'[{"name":"origin","url":"https://github.com/acme/gamma-\"quoted\"","provider":"github","repository":"acme/gamma-\"quoted\""}]');
INSERT INTO projects VALUES('/work/delta','delta',1760000000003,3,'[{"name":"origin","url":"git@gitlab.com:acme/delta.git","provider":"gitlab","repository":"acme/delta"}]');
CREATE TABLE sessions (
  local_id TEXT PRIMARY KEY NOT NULL,
  project_path TEXT,
  worktree_path TEXT,
  branch TEXT,
  model TEXT,
  effort TEXT,
  permission_mode TEXT,
  harness_id TEXT NOT NULL DEFAULT 'claude-code',
  initial_prompt TEXT NOT NULL DEFAULT '',
  agency_name TEXT,
  agency_id TEXT,
  agency_scope TEXT,
  title TEXT,
  work_item_title TEXT,
  plan_state TEXT,
  status TEXT NOT NULL DEFAULT 'idle',
  started_at INTEGER NOT NULL,
  last_activity_at INTEGER NOT NULL,
  last_user_message_at INTEGER
, "work_item_source_id" TEXT, "work_item_id" TEXT, "work_item_external_ref" TEXT);
INSERT INTO sessions VALUES('s-1','/work/alpha','/work/alpha--wt/a','feat/a','opus',NULL,NULL,'claude-code','build it',NULL,NULL,NULL,'First','Ticket one',NULL,'idle',1760000000000,1760000000010,1760000000005,NULL,NULL,NULL);
INSERT INTO sessions VALUES('s-2','/work/beta',NULL,NULL,NULL,NULL,NULL,'codex','','delivery-team',NULL,NULL,NULL,NULL,NULL,'running',1760000000020,1760000000030,NULL,'jira','ABC-2','https://acme/ABC-2');
INSERT INTO sessions VALUES('s-3',NULL,NULL,NULL,'sonnet',NULL,NULL,'claude-code','general',NULL,NULL,NULL,'General',NULL,NULL,'idle',1760000000040,1760000000041,NULL,NULL,NULL,NULL);
CREATE TABLE agents (
  local_id TEXT PRIMARY KEY NOT NULL,
  session_local_id TEXT NOT NULL REFERENCES sessions(local_id) ON DELETE CASCADE,
  sdk_session_id TEXT,
  role_id TEXT,
  role_name TEXT,
  role_instance_index INTEGER,
  initial_prompt TEXT NOT NULL DEFAULT '',
  is_entry_point INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'idle',
  started_at INTEGER NOT NULL,
  last_activity_at INTEGER NOT NULL
, harness_id TEXT, model TEXT);
INSERT INTO agents VALUES('a-1','s-1','sdk-1',NULL,NULL,NULL,'build it',1,'idle',1760000000000,1760000000010,NULL,NULL);
INSERT INTO agents VALUES('a-2','s-2','sdk-2','planner','Planner',0,'plan',1,'running',1760000000020,1760000000030,NULL,NULL);
INSERT INTO agents VALUES('a-3','s-2',NULL,'developer','Developer',1,'',0,'idle',1760000000021,1760000000029,'codex','gpt');
CREATE TABLE agency_handoffs (
  id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
  agency_instance_id TEXT NOT NULL,
  role_id TEXT NOT NULL,
  instance_index INTEGER NOT NULL,
  summary TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
INSERT INTO agency_handoffs VALUES(1,'s-2','planner',0,'handed off',1760000000025);
CREATE TABLE app_state (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL);
INSERT INTO app_state VALUES('focusedProjectPath','"/work/alpha"');
INSERT INTO app_state VALUES('legacyImportDone','true');
CREATE TABLE cost_entries (
  key TEXT PRIMARY KEY NOT NULL,
  date TEXT NOT NULL,
  model TEXT NOT NULL,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  cache_read_tokens INTEGER NOT NULL DEFAULT 0,
  cache_creation_tokens INTEGER NOT NULL DEFAULT 0,
  input_cost_usd REAL NOT NULL DEFAULT 0,
  output_cost_usd REAL NOT NULL DEFAULT 0,
  cache_read_cost_usd REAL NOT NULL DEFAULT 0,
  cache_creation_cost_usd REAL NOT NULL DEFAULT 0,
  cost_usd REAL NOT NULL DEFAULT 0,
  recorded_at TEXT NOT NULL
);
INSERT INTO cost_entries VALUES('2026-01-01|opus','2026-01-01','opus',1200,340,0,0,0.0,0.0,0.0,0.0,0.5125,'2026-01-01T00:00:00.000Z');
CREATE TABLE drafts (
  session_local_id TEXT PRIMARY KEY NOT NULL,
  text TEXT NOT NULL DEFAULT '',
  attachments TEXT NOT NULL DEFAULT '[]',
  updated_at INTEGER NOT NULL
);
INSERT INTO drafts VALUES('s-1','draft text','[{"name":"a.png"}]',1760000000011);
CREATE TABLE session_stats (
  session_local_id TEXT PRIMARY KEY NOT NULL,
  agent_local_id TEXT,
  total_tokens INTEGER NOT NULL DEFAULT 0,
  total_cost_usd REAL NOT NULL DEFAULT 0,
  turn_count INTEGER NOT NULL DEFAULT 0,
  in_progress_tokens INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);
INSERT INTO session_stats VALUES('s-1','a-1',1540,0.5125,3,0,1760000000012);
CREATE TABLE model_pricing (
  model_id TEXT PRIMARY KEY NOT NULL,
  input_per_m REAL NOT NULL,
  output_per_m REAL NOT NULL,
  cache_write_5m_per_m REAL NOT NULL,
  cache_write_1h_per_m REAL NOT NULL,
  cache_read_per_m REAL NOT NULL,
  source TEXT NOT NULL DEFAULT 'bundled',
  updated_at INTEGER NOT NULL
);
INSERT INTO model_pricing VALUES('opus',15.0,75.0,18.75,30.0,1.5,'bundled',1760000000000);
CREATE TABLE plans (
  id TEXT PRIMARY KEY NOT NULL,
  project_id TEXT NOT NULL REFERENCES projects(path) ON DELETE CASCADE,
  session_id TEXT REFERENCES sessions(local_id) ON DELETE SET NULL,
  work_item_id TEXT,
  plan_ref TEXT,
  title TEXT NOT NULL,
  prompt TEXT,
  status TEXT NOT NULL DEFAULT 'planned',
  planning_model TEXT,
  estimated_minutes INTEGER NOT NULL DEFAULT 0,
  agency_id TEXT,
  agency_scope TEXT,
  created_at INTEGER NOT NULL,
  started_at INTEGER,
  updated_at INTEGER NOT NULL,
  completed_at INTEGER
, "work_item_source_id" TEXT, "work_item_external_ref" TEXT, "work_item_title" TEXT, "brief" TEXT);
INSERT INTO plans VALUES('p-1','/work/alpha',NULL,NULL,'plans/p1.md','Linked plan','do it','in_progress','opus',30,NULL,NULL,1760000000000,1760000000001,1760000000050,NULL,NULL,NULL,NULL,'# Brief');
INSERT INTO plans VALUES('p-2','/work/beta',NULL,NULL,NULL,'Unlinked plan',NULL,'planned',NULL,0,NULL,NULL,1760000000002,NULL,1760000000060,NULL,NULL,NULL,NULL,NULL);
INSERT INTO plans VALUES('p-3','/work/delta',NULL,NULL,NULL,'Second linked plan',NULL,'planned',NULL,0,NULL,NULL,1760000000070,NULL,1760000000071,NULL,NULL,NULL,NULL,NULL);
CREATE TABLE plan_steps (
  id TEXT PRIMARY KEY NOT NULL,
  plan_id TEXT NOT NULL REFERENCES plans(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  title TEXT NOT NULL,
  summary TEXT,
  instructions TEXT,
  files_in_scope TEXT NOT NULL DEFAULT '[]',
  model TEXT NOT NULL,
  agent TEXT NOT NULL,
  estimated_minutes INTEGER NOT NULL DEFAULT 0,
  actual_minutes INTEGER,
  status TEXT NOT NULL DEFAULT 'pending',
  parallel INTEGER NOT NULL DEFAULT 0,
  requires_approval INTEGER NOT NULL DEFAULT 0,
  context TEXT,
  started_at INTEGER,
  completed_at INTEGER,
  failed_at INTEGER
);
INSERT INTO plan_steps VALUES('st-1','p-1',0,'Step one',NULL,NULL,'["a.ts"]','opus','developer',10,NULL,'done',0,0,NULL,NULL,NULL,NULL);
INSERT INTO plan_steps VALUES('st-2','p-1',1,'Step two',NULL,NULL,'[]','sonnet','reviewer',5,NULL,'pending',1,1,NULL,NULL,NULL,NULL);
CREATE TABLE plugin_storage (
  plugin_id TEXT NOT NULL,
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  PRIMARY KEY (plugin_id, key)
);
INSERT INTO plugin_storage VALUES('jira','site','"acme.atlassian.net"');
CREATE TABLE plugin_registry (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  version TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  manifest TEXT NOT NULL,
  source TEXT NOT NULL,
  installed_at INTEGER NOT NULL,
  dev_path TEXT
, "granted_authority" TEXT NOT NULL DEFAULT '{"permissions":[],"networkHosts":[],"environmentVariables":[]}', "action_required" INTEGER NOT NULL DEFAULT 0);
INSERT INTO plugin_registry VALUES('github','GitHub','0.2.0',1,'{"permissions":["shell","network","shell"],"network":{"hosts":["api.github.com"]},"environment":{"variables":["GH_TOKEN"]}}','bundled',1760000000000,NULL,'{"version":1,"permissions":["network","shell"],"networkHosts":["api.github.com"],"environmentVariables":["GH_TOKEN"]}',0);
INSERT INTO plugin_registry VALUES('jira','Jira','0.1.0',0,'{"permissions":["shell"]}','installed',1760000000001,NULL,'{"version":1,"permissions":[],"networkOrigins":[],"environmentNames":[]}',1);
INSERT INTO plugin_registry VALUES('broken','Broken','0.0.1',0,'{not json','bundled',1760000000002,'/dev/broken','{"version":1,"permissions":[],"networkOrigins":[],"environmentNames":[]}',1);
INSERT INTO plugin_registry VALUES('linear','Linear','1.0.0',1,'{"permissions":["network"]}','installed',1760000000004,NULL,'{"version":1,"permissions":["network"],"networkHosts":["api.linear.app"],"environmentVariables":[]}',0);
CREATE TABLE plan_sessions (
  plan_id TEXT NOT NULL REFERENCES plans(id) ON DELETE CASCADE,
  session_local_id TEXT NOT NULL REFERENCES sessions(local_id) ON DELETE CASCADE,
  step_id TEXT,
  added_at INTEGER NOT NULL,
  PRIMARY KEY (plan_id, session_local_id)
);
INSERT INTO plan_sessions VALUES('p-1','s-1',NULL,1760000000050);
INSERT INTO plan_sessions VALUES('p-3','s-3',NULL,1760000000071);
INSERT INTO plan_sessions VALUES('p-1','s-2','st-2',1760000000080);
CREATE TABLE progress_reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  plan_id TEXT REFERENCES plans(id) ON DELETE SET NULL,
  session_local_id TEXT NOT NULL REFERENCES sessions(local_id) ON DELETE CASCADE,
  agent_local_id TEXT NOT NULL,
  step_id TEXT,
  state TEXT NOT NULL,
  note TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
INSERT INTO progress_reports VALUES(1,'p-1','s-1','a-1','st-1','done','finished',1760000000081);
INSERT INTO progress_reports VALUES(2,NULL,'s-3','a-x',NULL,'working','general',1760000000082);
CREATE TABLE push_reviews (
  id TEXT PRIMARY KEY,
  session_local_id TEXT NOT NULL REFERENCES sessions(local_id) ON DELETE CASCADE,
  agent_local_id TEXT NOT NULL,
  plan_id TEXT REFERENCES plans(id) ON DELETE SET NULL,
  branch TEXT,
  base_sha TEXT NOT NULL,
  head_sha TEXT NOT NULL,
  verdict TEXT NOT NULL,
  summary TEXT NOT NULL,
  findings TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL
);
INSERT INTO push_reviews VALUES('r-1','s-1','a-1','p-1','feat/a','aaa','bbb','approve','ok','[]',1760000000083);
CREATE TABLE usage_scan_files (
  path TEXT PRIMARY KEY,
  harness_id TEXT NOT NULL,
  ino INTEGER NOT NULL,
  size INTEGER NOT NULL,
  mtime_ms INTEGER NOT NULL,
  offset INTEGER NOT NULL,
  state TEXT NOT NULL DEFAULT '{}',
  scanned_at INTEGER NOT NULL
);
INSERT INTO usage_scan_files VALUES('/home/.claude/projects/x/1.jsonl','claude-code',42,9000,1760000000000,8800,'{"lastModel":"opus"}',1760000000090);
CREATE TABLE usage_seen (
  key TEXT PRIMARY KEY,
  hour INTEGER NOT NULL,
  uncached_input INTEGER NOT NULL DEFAULT 0,
  cache_read INTEGER NOT NULL DEFAULT 0,
  cache_write_5m INTEGER NOT NULL DEFAULT 0,
  cache_write_1h INTEGER NOT NULL DEFAULT 0,
  output INTEGER NOT NULL DEFAULT 0,
  reasoning INTEGER NOT NULL DEFAULT 0
) WITHOUT ROWID;
INSERT INTO usage_seen VALUES('msg_1',488888,100,2000,0,0,50,0);
INSERT INTO usage_seen VALUES('msg_2',488889,10,0,0,0,5,0);
CREATE TABLE usage_hourly (
  hour INTEGER NOT NULL,
  harness_id TEXT NOT NULL,
  model TEXT NOT NULL,
  project_key TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL,
  role_key TEXT NOT NULL DEFAULT '',
  agency_key TEXT NOT NULL DEFAULT '',
  origin TEXT NOT NULL DEFAULT 'transcript',
  uncached_input INTEGER NOT NULL DEFAULT 0,
  cache_read INTEGER NOT NULL DEFAULT 0,
  cache_write_5m INTEGER NOT NULL DEFAULT 0,
  cache_write_1h INTEGER NOT NULL DEFAULT 0,
  output INTEGER NOT NULL DEFAULT 0,
  reasoning INTEGER NOT NULL DEFAULT 0,
  requests INTEGER NOT NULL DEFAULT 0,
  reported_cost_usd REAL NOT NULL DEFAULT 0,
  computed_cost_usd REAL NOT NULL DEFAULT 0,
  unpriced_tokens INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (hour, harness_id, model, project_key, source, role_key, agency_key, origin)
) WITHOUT ROWID;
INSERT INTO usage_hourly VALUES(488888,'claude-code','opus','/work/alpha','app','','','transcript',100,2000,0,0,50,0,1,0.0,0.01,0);
INSERT INTO usage_hourly VALUES(488889,'codex','gpt','','cli','developer','delivery-team','transcript',10,0,0,0,5,0,1,0.0,0.0,15);
CREATE TABLE usage_sessions (
  harness_id TEXT NOT NULL,
  session_id TEXT NOT NULL,
  model TEXT NOT NULL,
  project_key TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL,
  cwd TEXT,
  first_ts INTEGER NOT NULL,
  last_ts INTEGER NOT NULL,
  uncached_input INTEGER NOT NULL DEFAULT 0,
  cache_read INTEGER NOT NULL DEFAULT 0,
  cache_write_5m INTEGER NOT NULL DEFAULT 0,
  cache_write_1h INTEGER NOT NULL DEFAULT 0,
  output INTEGER NOT NULL DEFAULT 0,
  reasoning INTEGER NOT NULL DEFAULT 0,
  requests INTEGER NOT NULL DEFAULT 0,
  reported_cost_usd REAL NOT NULL DEFAULT 0,
  computed_cost_usd REAL NOT NULL DEFAULT 0,
  unpriced_tokens INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (harness_id, session_id, model)
) WITHOUT ROWID;
INSERT INTO usage_sessions VALUES('claude-code','sdk-1','opus','/work/alpha','app','/work/alpha',1760000000000,1760000000090,100,0,0,0,50,0,1,0.0,0.0,0);
CREATE TABLE queued_messages (
  id TEXT PRIMARY KEY,
  agent_local_id TEXT NOT NULL,
  session_local_id TEXT NOT NULL REFERENCES sessions(local_id) ON DELETE CASCADE,
  text TEXT NOT NULL,
  attachments TEXT NOT NULL DEFAULT '[]',
  position INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
INSERT INTO queued_messages VALUES('q-1','a-2','s-2','next please','[]',0,1760000000095);
INSERT INTO queued_messages VALUES('q-2','a-2','s-2','and then','[]',1,1760000000096);
PRAGMA writable_schema=ON;
CREATE TABLE IF NOT EXISTS sqlite_sequence(name,seq);
DELETE FROM sqlite_sequence;
INSERT INTO sqlite_sequence VALUES('agency_handoffs',1);
INSERT INTO sqlite_sequence VALUES('progress_reports',2);
CREATE INDEX plan_sessions_session_idx ON plan_sessions(session_local_id);
CREATE INDEX progress_reports_session_idx ON progress_reports(session_local_id, created_at);
CREATE INDEX progress_reports_plan_idx ON progress_reports(plan_id, created_at);
CREATE INDEX push_reviews_session_idx ON push_reviews(session_local_id, created_at);
CREATE INDEX usage_seen_hour_idx ON usage_seen(hour);
CREATE INDEX usage_hourly_model_idx ON usage_hourly(model, hour);
CREATE INDEX usage_sessions_last_idx ON usage_sessions(last_ts);
CREATE INDEX queued_messages_agent_idx ON queued_messages(agent_local_id, position);
PRAGMA writable_schema=OFF;
COMMIT;
