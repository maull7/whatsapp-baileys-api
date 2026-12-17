const express = require("express");
const path = require("path");
const multer = require("multer");
const config = require("./config");
const db = require("./src/db");
const tenantContext = require("./src/middleware/tenantContext");
const routes = require("./src/routes");

const app = express();

app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use("/docs", express.static(path.join(__dirname, "docs")));

// Health check (tanpa API key, untuk monitoring / load balancer)
app.get("/health", async (req, res) => {
  try {
    await db.query("SELECT 1");
    res.json({ status: true, message: "OK", database: "connected" });
  } catch (err) {
    res.status(503).json({ status: false, message: "Database tidak terhubung", database: "disconnected" });
  }
});

// Info API root
app.get("/", (req, res) => {
  res.json({
    name: "WhatsApp Baileys API",
    docs: `${config.baseUrl}/docs/openapi.yaml`,
    health: `${config.baseUrl}/health`,
    info: "Siap pakai tanpa API key (default tenant: 'default'). Opsional: kirim header X-Tenant-ID jika ingin multi-akun WhatsApp.",
    endpoints: {
      status: "GET /api/status",
      qr: "GET /api/qr",
      qrImage: "GET /api/qr/image",
      qrPage: "GET /api/qr/page",
      contacts: "GET /api/contacts",
      chats: "GET /api/chats",
      groups: "GET /api/groups",
      whitelist: "GET/POST/DELETE /api/whitelist",
      quota: "GET /api/quota/:number",
      logout: "POST /api/logout",
      reconnect: "POST /api/reconnect",
      sendMessage: "POST /api/send-message",
      sendImage: "POST /api/send-image",
      sendDocument: "POST /api/send-document",
      sendAudio: "POST /api/send-audio",
      sendVideo: "POST /api/send-video",
    },
  });
});

// Semua /api langsung bisa diakses tanpa API key (default tenant: "default")
app.use("/api", tenantContext, routes);

// 404 handler
app.use((req, res) => {
  res.status(404).json({ status: false, message: `Endpoint ${req.method} ${req.originalUrl} tidak ditemukan.` });
});

// Global error handler (termasuk error upload Multer & JSON parse)
app.use((err, req, res, next) => {
  if (err instanceof multer.MulterError) {
    const msg = err.code === "LIMIT_FILE_SIZE" ? "Ukuran file melebihi batas maksimal 50MB." : err.message;
    return res.status(400).json({ status: false, message: msg });
  }
  if (err?.type === "entity.parse.failed") {
    return res.status(400).json({ status: false, message: "Format JSON pada body request tidak valid." });
  }
  console.error("Unhandled error:", err);
  res.status(500).json({ status: false, message: err.message || "Terjadi kesalahan pada server." });
});

let server;

db.initDb()
  .then(() => {
    server = app.listen(config.port, process.env.WA_BIND_HOST || undefined, () => {
      if (process.env.WA_REPLY_URL && process.env.WA_REPLY_TOKEN) {
        require("./src/services/whatsapp").ensureConnection(process.env.WA_REPLY_TENANT || "default")
          .catch(() => console.warn("Koneksi WhatsApp untuk respon belum siap"));
      }
      console.log("WhatsApp Baileys API berjalan:");
      console.log(`  Server  : ${config.baseUrl}`);
      console.log(`  Health  : ${config.baseUrl}/health`);
      console.log(`  QR Page : ${config.baseUrl}/api/qr/page`);
      console.log(`  Docs    : ${config.baseUrl}/docs/openapi.yaml`);
    });
  })
  .catch((error) => {
    console.error("Gagal inisialisasi database:", error.message);
    process.exit(1);
  });

function shutdown(signal) {
  console.log(`\nMenerima ${signal}, menutup server...`);
  const closePool = () => {
    db.close();
    process.exit(0);
  };

  if (server) {
    server.close(closePool);
  } else {
    closePool();
  }
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
