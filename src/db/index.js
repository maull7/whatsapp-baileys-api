const mysql = require("mysql2/promise");
const config = require("../../config");

/**
 * Wrapper DB utama menggunakan MySQL (mysql2).
 * API: query(text, params) -> { rows, rowCount }, initDb() -> buat DB & tabel jika belum ada.
 * Placeholder $1, $2, ... dikonversi ke ? untuk mysql2.
 */

const pool = mysql.createPool({
  host: config.dbHost,
  port: config.dbPort,
  user: config.dbUser,
  password: config.dbPassword,
  database: config.dbName,
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0,
});

function formatDbError(error) {
  if (!error) return "Unknown database error";
  if (error.code === "ECONNREFUSED") {
    return `Tidak bisa terhubung ke MySQL di ${config.dbHost}:${config.dbPort}. Pastikan service MySQL sudah berjalan (misal: sudo systemctl start mysql).`;
  }
  if (error.code === "ER_ACCESS_DENIED_ERROR") {
    return `Akses MySQL ditolak untuk user '${config.dbUser}'. Cek MYSQL_USER dan MYSQL_PASSWORD di file .env.`;
  }
  return error.message;
}

async function ensureDatabaseExists() {
  const safeDbName = String(config.dbName).replace(/[^a-zA-Z0-9_]/g, "");
  if (!safeDbName) {
    throw new Error("Nama database (MYSQL_DB) tidak valid.");
  }
  const conn = await mysql.createConnection({
    host: config.dbHost,
    port: config.dbPort,
    user: config.dbUser,
    password: config.dbPassword,
  });
  try {
    await conn.query(
      `CREATE DATABASE IF NOT EXISTS \`${safeDbName}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`
    );
  } finally {
    await conn.end();
  }
}

function mapPlaceholders(text) {
  return String(text || "").replace(/\$\d+/g, "?");
}

async function query(text, params) {
  const start = Date.now();
  const sql = mapPlaceholders(text);
  try {
    const [rows] = await pool.query(sql, params || []);
    const duration = Date.now() - start;
    if (duration > 1000) {
      console.warn("Slow query (MySQL):", { sql, duration, rows: rows.length });
    }
    return { rows, rowCount: rows.length };
  } catch (error) {
    console.error("Database query error (MySQL):", { sql, error: error.message });
    throw error;
  }
}

async function getClient() {
  return pool;
}

async function initDb() {
  try {
    await ensureDatabaseExists();

    await query(
      `
      CREATE TABLE IF NOT EXISTS api_keys (
        id BIGINT AUTO_INCREMENT PRIMARY KEY,
        api_key VARCHAR(255) NOT NULL UNIQUE,
        tenant_id VARCHAR(100) NOT NULL UNIQUE,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
      `
    );

    await query(
      `
      CREATE TABLE IF NOT EXISTS whitelist (
        id BIGINT AUTO_INCREMENT PRIMARY KEY,
        tenant_id VARCHAR(100) NOT NULL,
        phone_number VARCHAR(50) NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        UNIQUE KEY uniq_whitelist (tenant_id, phone_number)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
      `
    );

    await query(
      `
      CREATE TABLE IF NOT EXISTS daily_limits (
        id BIGINT AUTO_INCREMENT PRIMARY KEY,
        tenant_id VARCHAR(100) NOT NULL,
        phone_number VARCHAR(50) NOT NULL,
        date DATE NOT NULL,
        count INT DEFAULT 0,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        UNIQUE KEY uniq_daily_limits (tenant_id, phone_number, date)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
      `
    );

    await query(
      `
      CREATE TABLE IF NOT EXISTS auth_creds (
        tenant_id VARCHAR(100) PRIMARY KEY,
        data TEXT,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
      `
    );

    await query(
      `
      CREATE TABLE IF NOT EXISTS auth_keys (
        id BIGINT AUTO_INCREMENT PRIMARY KEY,
        tenant_id VARCHAR(100) NOT NULL,
        \`key\` VARCHAR(255) NOT NULL,
        value TEXT,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        UNIQUE KEY uniq_auth_keys (tenant_id, \`key\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
      `
    );

    const indexStatements = [
      "CREATE INDEX idx_auth_keys_tenant ON auth_keys(tenant_id)",
      "CREATE INDEX idx_api_keys_key ON api_keys(api_key)",
      "CREATE INDEX idx_api_keys_tenant ON api_keys(tenant_id)",
      "CREATE INDEX idx_whitelist_tenant ON whitelist(tenant_id)",
      "CREATE INDEX idx_whitelist_phone ON whitelist(tenant_id, phone_number)",
      "CREATE INDEX idx_daily_limits_lookup ON daily_limits(tenant_id, phone_number, date)",
    ];
    for (const sql of indexStatements) {
      try {
        await pool.query(sql);
      } catch (err) {
        // 1061 = ER_DUP_KEYNAME (index sudah ada) -> aman diabaikan
        if (err && err.errno !== 1061) {
          console.error("Gagal buat index MySQL:", sql, "-", err.message);
        }
      }
    }
  } catch (error) {
    throw new Error(formatDbError(error));
  }
}

module.exports = {
  query,
  getClient,
  initDb,
  pool,
};
