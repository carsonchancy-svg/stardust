import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    CREATE TABLE IF NOT EXISTS bot_workbench_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    )
  `;

  yield* sql`
    CREATE TABLE IF NOT EXISTS bot_profiles (
      id TEXT PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      title TEXT NOT NULL DEFAULT '',
      avatar TEXT NOT NULL,
      accent_color TEXT NOT NULL,
      role TEXT NOT NULL,
      system_prompt TEXT NOT NULL DEFAULT '',
      model_selection_json TEXT,
      project_id TEXT,
      cwd TEXT,
      runtime_mode TEXT NOT NULL DEFAULT 'approval-required',
      enabled_skills_json TEXT NOT NULL DEFAULT '[]',
      status TEXT NOT NULL DEFAULT 'idle',
      last_error TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `;

  yield* sql`
    CREATE TABLE IF NOT EXISTS bot_rooms (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      avatar TEXT NOT NULL,
      admin_bot_id TEXT,
      member_bot_ids_json TEXT NOT NULL DEFAULT '[]',
      max_handoff_depth INTEGER NOT NULL DEFAULT 3,
      linked_thread_id TEXT,
      last_message_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `;

  yield* sql`
    CREATE TABLE IF NOT EXISTS bot_messages (
      id TEXT PRIMARY KEY,
      room_id TEXT NOT NULL,
      sender_json TEXT NOT NULL,
      text TEXT NOT NULL DEFAULT '',
      reasoning TEXT,
      status TEXT NOT NULL,
      mentions_json TEXT NOT NULL DEFAULT '[]',
      handoff_from_bot_id TEXT,
      handoff_depth INTEGER NOT NULL DEFAULT 0,
      error_message TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `;

  yield* sql`
    CREATE INDEX IF NOT EXISTS bot_messages_room_created_idx
    ON bot_messages (room_id, created_at ASC)
  `;

  yield* sql`
    CREATE TABLE IF NOT EXISTS bot_memories (
      id TEXT PRIMARY KEY,
      scope_kind TEXT NOT NULL,
      scope_target_id TEXT,
      title TEXT NOT NULL,
      content TEXT NOT NULL,
      pinned INTEGER NOT NULL DEFAULT 0,
      source TEXT NOT NULL DEFAULT 'user',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `;

  yield* sql`
    CREATE INDEX IF NOT EXISTS bot_memories_scope_idx
    ON bot_memories (scope_kind, scope_target_id, pinned DESC, updated_at DESC)
  `;

  yield* sql`
    CREATE TABLE IF NOT EXISTS bot_goals (
      id TEXT PRIMARY KEY,
      room_id TEXT NOT NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'active',
      stages_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `;

  yield* sql`
    CREATE INDEX IF NOT EXISTS bot_goals_room_idx
    ON bot_goals (room_id, updated_at DESC)
  `;

  yield* sql`
    CREATE TABLE IF NOT EXISTS bot_routines (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      room_id TEXT NOT NULL,
      target_bot_id TEXT,
      prompt TEXT NOT NULL,
      schedule_json TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      last_run_at TEXT,
      next_run_at TEXT,
      last_status TEXT,
      last_error TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `;

  yield* sql`
    CREATE INDEX IF NOT EXISTS bot_routines_due_idx
    ON bot_routines (enabled, next_run_at)
  `;
});
