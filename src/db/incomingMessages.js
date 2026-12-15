const db = require("./index");

/**
 * Simpan pesan masuk (tabel incoming_messages dibuat oleh initDb).
 * @param {Object} msg
 * @param {string} msg.tenantId
 * @param {string} msg.from
 * @param {string} msg.senderJid
 * @param {string} msg.chatJid
 * @param {string} msg.pushName
 * @param {string} msg.type
 * @param {string|null} msg.text
 * @param {number} msg.timestamp - epoch ms
 */
async function insertIncomingMessage(msg) {
  try {
    await db.query(
      `INSERT INTO incoming_messages
        (tenant_id, from_number, sender_jid, chat_jid, push_name, type, text, ts_ms)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        msg.tenantId || "default",
        msg.from || "",
        msg.senderJid || "",
        msg.chatJid || "",
        msg.pushName || null,
        msg.type || null,
        msg.text || null,
        Number.isFinite(msg.timestamp) ? Math.floor(msg.timestamp) : null,
      ]
    );
  } catch (err) {
    console.error("insertIncomingMessage error:", err.message);
  }
}

module.exports = { insertIncomingMessage };
