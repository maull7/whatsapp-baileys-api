const {
  getSocket,
  getConnectionStatus,
  getConnectionCode,
  getStatusMessage,
  ensureConnection,
} = require("../services/whatsapp");

/**
 * Hanya anggap siap ketika Baileys sudah emit connection "open".
 * Jangan anggap siap hanya karena WebSocket terbuka (pas scan bisa masih "connecting").
 */
function isSocketReady(sock, status) {
  if (!sock) return false;
  return status === "open";
}

/**
 * Middleware untuk memastikan socket WhatsApp tenant sudah terhubung ("open").
 */
async function requireSocket(req, res, next) {
  const tid = req.tenantId;
  await ensureConnection(tid);
  let sock = getSocket(tid);
  let status = getConnectionStatus(tid);

  if (sock && !isSocketReady(sock, status)) {
    for (let i = 0; i < 12; i++) {
      await new Promise((r) => setTimeout(r, 1000));
      sock = getSocket(tid);
      status = getConnectionStatus(tid);
      if (isSocketReady(sock, status)) break;
    }
  }

  sock = getSocket(tid);
  status = getConnectionStatus(tid);
  if (!isSocketReady(sock, status)) {
    const code = getConnectionCode(tid) === "blocked" ? "blocked" : "disconnected";
    return res.status(503).json({
      status: false,
      code,
      message: code === "blocked" ? getStatusMessage(tid) : "WhatsApp belum terhubung. Scan QR dulu.",
      debug: {
        tenantId: tid,
        connectionStatus: status,
        hasSocket: !!sock,
        wsReady: sock ? !!(sock.ws && (sock.ws.isOpen || sock.ws.socket?.readyState === 1)) : false,
      },
    });
  }

  req.sock = sock;
  next();
}

module.exports = {
  isSocketReady,
  requireSocket,
};
