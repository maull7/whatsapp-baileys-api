require("dotenv").config();
const path = require("path");

module.exports = {
  port: Number(process.env.PORT) || 3000,
  baseUrl: (process.env.BASE_URL || "http://localhost:3000").replace(/\/+$/, ""),

  // Anti-block: delay (ms) sebelum kirim ke nomor yang TIDAK di kontak HP
  delayNotInContactsMs: Number(process.env.DELAY_NOT_IN_CONTACTS_MS) || 2000,
  // Batas harian per nomor: ada di kontak HP = 10, tidak ada = 10
  limitInContactsPerDay: Number(process.env.LIMIT_IN_CONTACTS_PER_DAY) || 10,
  limitNotInContactsPerDay: Number(process.env.LIMIT_NOT_IN_CONTACTS_PER_DAY) || 10,

  // Database SQLite (path relatif dihitung dari root project)
  dbPath: path.resolve(__dirname, "..", process.env.SQLITE_PATH || "data/whatsapp.sqlite"),
};
