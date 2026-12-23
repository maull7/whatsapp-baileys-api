const express = require("express");
const QRCode = require("qrcode");
const {
  getSocket,
  getQR,
  getConnectionStatus,
  getConnectionCode,
  getStatusMessage,
  getLastDisconnectMessage,
  getLastDisconnectReason,
  ensureConnection,
  logout: doLogout,
  resetSession,
  reconnect: doReconnect,
} = require("../services/whatsapp");
const { isSocketReady } = require("../middleware/requireSocket");
const { success, error } = require("../utils/response");
const config = require("../../config");

const router = express.Router();

router.get("/status", async (req, res) => {
  const tid = req.tenantId;
  await ensureConnection(tid);
  const sock = getSocket(tid);
  const status = getConnectionStatus(tid);
  let connected = isSocketReady(sock, status);
  const qr = getQR(tid);
  const lastReason = getLastDisconnectReason(tid);
  const lastMsg = getLastDisconnectMessage(tid);

  // Logout dari HP (401): anggap disconnected dan wajib QR baru
  const loggedOutFromPhone = lastReason === 401;
  if (loggedOutFromPhone) {
    connected = false;
  }

  const message = getStatusMessage(tid);
  const data = {
    tenantId: tid,
    code: getConnectionCode(tid),
    connected,
    status: connected ? "open" : status,
    message,
    needQR: !connected && (!!qr || status === "connecting" || loggedOutFromPhone),
    lastDisconnectMessage: connected ? null : lastMsg,
    qrUrl: qr ? `${config.baseUrl}/api/qr` : null,
    qrImageUrl: qr ? `${config.baseUrl}/api/qr/image` : null,
  };
  return success(res, data, message);
});

router.get("/qr", async (req, res) => {
  const tid = req.tenantId;
  await ensureConnection(tid);
  const qr = getQR(tid);
  const status = getConnectionStatus(tid);
  const connected = isSocketReady(getSocket(tid), status);
  if (connected) {
    return success(res, { qr: null, qrUrl: null, message: "Sudah terhubung, QR tidak diperlukan." }, "Sudah terhubung");
  }
  if (!qr) {
    return error(res, getStatusMessage(tid) || "QR belum tersedia. Tunggu beberapa detik lalu GET /api/status lagi.", 404);
  }
  return success(res, { qr, qrUrl: `${config.baseUrl}/api/qr/image`, message: getStatusMessage(tid) }, "Data QR");
});

router.get("/qr/image", async (req, res) => {
  const tid = req.tenantId;
  await ensureConnection(tid);
  let qr = getQR(tid);
  if (!qr) {
    const deadline = Date.now() + 12000;
    while (!qr && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 400));
      qr = getQR(tid);
    }
  }
  if (!qr) {
    res.status(404).set("Content-Type", "text/plain; charset=utf-8");
    return res.send("QR belum tersedia. Tunggu beberapa detik lalu refresh.");
  }
  try {
    const qrString = typeof qr === "string" ? qr : String(qr);
    const url = await QRCode.toDataURL(qrString, {
      type: "image/png",
      margin: 4,
      width: 400,
      errorCorrectionLevel: "L",
      color: { dark: "#000000", light: "#ffffff" },
    });
    const base64 = url.replace(/^data:image\/png;base64,/, "");
    const buf = Buffer.from(base64, "base64");
    res.set("Content-Type", "image/png");
    res.set("Cache-Control", "no-store, no-cache, must-revalidate");
    res.set("Pragma", "no-cache");
    res.send(buf);
  } catch (e) {
    console.error("QR image error:", e);
    res.status(500).send("Gagal generate gambar QR");
  }
});

router.get("/qr/page", async (req, res) => {
  const tid = req.tenantId;
  if (req.query.reset === "1" || req.query.reset === "true") {
    await resetSession(tid);
  } else {
    await ensureConnection(tid);
  }

  const tenantEnc = tid !== "default" ? encodeURIComponent(tid) : "";
  const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Scan QR - ${tid}</title>
  <style>
    * { box-sizing: border-box; }
    body { font-family: system-ui, sans-serif; max-width: 440px; margin: 24px auto; padding: 16px; text-align: center; color: #222; }
    h1 { font-size: 1.25rem; margin-bottom: 8px; }
    .sub { color: #555; font-size: 0.9rem; margin-bottom: 16px; }
    .box { min-height: 320px; display: flex; align-items: center; justify-content: center; border: 2px dashed #ddd; border-radius: 10px; padding: 12px; background: #fafafa; }
    .box.ready { border-style: solid; border-color: #25d366; background: #fff; }
    img { max-width: 100%; height: auto; display: none; border-radius: 6px; }
    .status { font-size: 0.95rem; font-weight: 500; color: #444; }
    .connected { color: #128c7e; font-size: 1.1rem; font-weight: 600; }
    .time { color: #666; font-size: 0.85rem; margin-top: 12px; }
    button { margin-top: 14px; padding: 10px 16px; font-size: 0.9rem; border: none; border-radius: 6px; background: #ef4444; color: #fff; cursor: pointer; }
    button:hover { background: #dc2626; }
    button:disabled { opacity: 0.6; cursor: wait; }
  </style>
</head>
<body data-base="${config.baseUrl}" data-tenant="${tenantEnc}">
  <h1>Scan QR WhatsApp (${tid})</h1>
  <p class="sub">Buka WhatsApp di HP &rarr; Linked devices &rarr; Link a device &rarr; scan QR di bawah.</p>
  <div id="box" class="box">
    <div id="statusText" class="status">Menyiapkan QR Code...</div>
    <img id="qrimg" alt="QR Code" width="360">
  </div>
  <p class="time">QR otomatis diperbarui. Berlaku ~60 detik &mdash; scan segera.</p>
  <button id="resetBtn" onclick="handleReset()">Hapus Sesi Lama &amp; Buat QR Baru</button>
  <script>
    var base = document.body.dataset.base;
    var tenant = document.body.dataset.tenant;
    var tq = tenant ? "tenant_id=" + tenant : "";
    var lastQrRefresh = 0;

    function withParam(url, extra) {
      var sep = url.indexOf("?") === -1 ? "?" : "&";
      var parts = [];
      if (tq) parts.push(tq);
      if (extra) parts.push(extra);
      return parts.length ? url + sep + parts.join("&") : url;
    }

    async function checkStatus() {
      try {
        var res = await fetch(withParam(base + "/api/status", "t=" + Date.now()));
        var json = await res.json();
        var data = json.data || {};
        var box = document.getElementById("box");
        var img = document.getElementById("qrimg");
        var statusEl = document.getElementById("statusText");

        if (data.connected) {
          box.classList.add("ready");
          img.style.display = "none";
          statusEl.style.display = "block";
          statusEl.className = "connected";
          statusEl.textContent = "WhatsApp sudah terhubung!";
          return;
        }

        if (data.qrImageUrl) {
          var now = Date.now();
          if (img.style.display === "none" || now - lastQrRefresh > 20000) {
            lastQrRefresh = now;
            img.src = withParam(base + "/api/qr/image", "t=" + now);
            img.onload = function () {
              box.classList.add("ready");
              statusEl.style.display = "none";
              img.style.display = "block";
            };
          }
        } else {
          box.classList.remove("ready");
          img.style.display = "none";
          statusEl.style.display = "block";
          statusEl.className = "status";
          statusEl.textContent = data.message || "Menunggu QR Code...";
        }
      } catch (e) {
        document.getElementById("statusText").textContent = "Menghubungkan ke server...";
      }
    }

    async function handleReset() {
      var btn = document.getElementById("resetBtn");
      btn.disabled = true;
      btn.textContent = "Mereset sesi...";
      document.getElementById("qrimg").style.display = "none";
      document.getElementById("statusText").style.display = "block";
      document.getElementById("statusText").className = "status";
      document.getElementById("statusText").textContent = "Menghapus sesi lama & membuat QR baru...";
      lastQrRefresh = 0;
      try {
        await fetch(withParam(base + "/api/reset-session"), { method: "POST" });
      } catch (e) {}
      btn.disabled = false;
      btn.textContent = "Hapus Sesi Lama & Buat QR Baru";
      checkStatus();
    }

    checkStatus();
    setInterval(checkStatus, 2000);
  </script>
</body>
</html>`;
  res.set("Content-Type", "text/html; charset=utf-8");
  res.set("Cache-Control", "no-store");
  res.send(html);
});

router.post("/reset-session", async (req, res) => {
  try {
    const result = await resetSession(req.tenantId);
    return success(res, null, result.message);
  } catch (err) {
    console.error(err);
    return error(res, "Gagal reset sesi", 500);
  }
});

router.post("/logout", async (req, res) => {
  try {
    const result = await doLogout(req.tenantId);
    if (!result.ok) return error(res, result.message, 400);
    return success(res, null, "Logout berhasil");
  } catch (err) {
    console.error(err);
    return error(res, "Gagal logout", 500);
  }
});

router.post("/reconnect", async (req, res) => {
  try {
    const result = doReconnect(req.tenantId);
    return success(res, null, result.message);
  } catch (err) {
    console.error(err);
    return error(res, "Gagal reconnect", 500);
  }
});

module.exports = router;
