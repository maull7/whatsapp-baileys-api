const fs = require("fs");
const path = require("path");
const { DatabaseSync } = require("node:sqlite");
const config = require("../../config");

/**
 * Database SQLite (node:sqlite bawaan Node >= 22.13, tanpa dependency tambahan).
 * API: query(text, params) -> { rows, rowCount }, initDb() -> buat tabel jika belum ada.
 * Placeholder $1, $2, ... dikonversi ke ?1, ?2, ...
 */

let database = null;

function getDb() {
  if (database) return database;
  fs.mkdirSync(path.dirname(config.dbPath), { recursive: true });
  database = new DatabaseSync(config.dbPath);
  // WAL: baca & tulis tidak saling blok; busy_timeout: tunggu kalau file sedang dikunci script lain.
  database.exec("PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000; PRAGMA synchronous = NORMAL;");
  return database;
}

function mapPlaceholders(text) {
  return String(text || "").replace(/\$(\d+)/g, "?$1");
}

function normalizeParam(value) {
  if (value === undefined) return null;
  if (typeof value === "boolean") return value ? 1 : 0;
  return value;
}

/** Query yang mengembalikan baris: SELECT/WITH/PRAGMA, atau apa pun yang memakai RETURNING. */
function returnsRows(sql) {
  return /^\s*(select|with|pragma)\b/i.test(sql) || /\breturning\b/i.test(sql);
}

async function query(text, params) {
  const sql = mapPlaceholders(text);
  try {
    const stmt = getDb().prepare(sql);
    const args = (params || []).map(normalizeParam);
    if (returnsRows(sql)) {
      const rows = stmt.all(...args);
      return { rows, rowCount: rows.length };
    }
    const info = stmt.run(...args);
    return { rows: [], rowCount: Number(info.changes) };
  } catch (error) {
    console.error("Database query error (SQLite):", { sql, error: error.message });
    throw error;
  }
}

async function initDb() {
  getDb().exec(`
    CREATE TABLE IF NOT EXISTS api_keys (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      api_key TEXT NOT NULL UNIQUE,
      tenant_id TEXT NOT NULL UNIQUE,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS whitelist (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id TEXT NOT NULL,
      phone_number TEXT NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      UNIQUE (tenant_id, phone_number)
    );

    CREATE TABLE IF NOT EXISTS daily_limits (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id TEXT NOT NULL,
      phone_number TEXT NOT NULL,
      date TEXT NOT NULL,
      count INTEGER DEFAULT 0,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
      UNIQUE (tenant_id, phone_number, date)
    );

    CREATE TABLE IF NOT EXISTS auth_creds (
      tenant_id TEXT PRIMARY KEY,
      data TEXT,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS auth_keys (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id TEXT NOT NULL,
      \`key\` TEXT NOT NULL,
      value TEXT,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
      UNIQUE (tenant_id, \`key\`)
    );

    CREATE TABLE IF NOT EXISTS result_polls (
      tenant_id TEXT NOT NULL,
      poll_id TEXT NOT NULL,
      jid TEXT NOT NULL,
      secret BLOB NOT NULL,
      options TEXT NOT NULL,
      PRIMARY KEY (tenant_id, poll_id)
    );

    CREATE TABLE IF NOT EXISTS incoming_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id TEXT NOT NULL,
      from_number TEXT NOT NULL,
      sender_jid TEXT NOT NULL,
      chat_jid TEXT NOT NULL,
      push_name TEXT NULL,
      type TEXT NULL,
      text TEXT NULL,
      ts_ms INTEGER NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );

    CREATE INDEX IF NOT EXISTS idx_auth_keys_tenant ON auth_keys(tenant_id);
    CREATE INDEX IF NOT EXISTS idx_whitelist_tenant ON whitelist(tenant_id);
  `);
}

function close() {
  if (!database) return;
  try {
    database.close();
  } catch (_) {}
  database = null;
}

module.exports = {
  query,
  initDb,
  close,
};
