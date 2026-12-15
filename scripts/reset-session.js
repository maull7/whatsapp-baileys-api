/**
 * Hapus semua sesi WhatsApp (auth_creds & auth_keys) di database MySQL
 * supaya saat server dijalankan, semua tenant langsung meminta scan QR baru.
 *
 * Jalankan: npm run reset-session
 */
const db = require("../src/db");

async function main() {
  try {
    await db.initDb();
    await db.query("DELETE FROM auth_keys");
    await db.query("DELETE FROM auth_creds");
    console.log("Semua sesi WhatsApp (auth_creds & auth_keys) berhasil dihapus.");
    console.log("Jalankan server (npm start) lalu buka /api/qr/page untuk scan QR baru.");
    await db.pool.end();
    process.exit(0);
  } catch (err) {
    console.error("Gagal menghapus sesi:", err.message);
    process.exit(1);
  }
}

main();
