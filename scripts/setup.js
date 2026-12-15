/**
 * Setup awal project:
 * 1. Membuat file .env dari .env.example jika belum ada
 * 2. Membuat database & tabel MySQL secara otomatis
 *
 * Jalankan: npm run setup
 */
const fs = require("fs");
const path = require("path");

const rootDir = path.join(__dirname, "..");
const envPath = path.join(rootDir, ".env");
const envExamplePath = path.join(rootDir, ".env.example");

if (!fs.existsSync(envPath) && fs.existsSync(envExamplePath)) {
  fs.copyFileSync(envExamplePath, envPath);
  console.log("[1/2] File .env dibuat dari .env.example (silakan sesuaikan jika perlu).");
} else {
  console.log("[1/2] File .env sudah tersedia.");
}

const config = require("../config");
const db = require("../src/db");

async function main() {
  try {
    console.log(`[2/2] Menghubungkan ke MySQL (${config.dbHost}:${config.dbPort}/${config.dbName})...`);
    await db.initDb();
    console.log("      Database & tabel MySQL siap.");
    console.log("");
    console.log("Setup selesai! Langkah berikutnya:");
    console.log("  1. Jalankan server : npm start");
    console.log(`  2. Scan QR di      : ${config.baseUrl}/api/qr/page`);
    console.log(`  3. Cek status      : curl ${config.baseUrl}/api/status`);

    await db.pool.end();
    process.exit(0);
  } catch (err) {
    console.error("\nSetup gagal:", err.message);
    process.exit(1);
  }
}

main();
