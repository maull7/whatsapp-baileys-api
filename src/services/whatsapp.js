const {
  default: makeWASocket,
  DisconnectReason,
  fetchLatestBaileysVersion,
  Browsers,
} = require("@whiskeysockets/baileys");
const P = require("pino");
const { useDatabaseAuthState, clearAuthState } = require("../utils/authStateDb");

const sessions = new Map();

function normalizeTenantId(id) {
  const s = String(id || "").replace(/[^a-zA-Z0-9_-]/g, "").trim().toLowerCase();
  return s || "default";
}

const BLOCKED_MESSAGE = "Nomor WhatsApp pengirim diblokir oleh WhatsApp. Cek WhatsApp di HP pengirim.";
const RESTRICTED_MESSAGE = "Nomor WhatsApp pengirim sedang dibatasi oleh WhatsApp dan belum bisa memulai chat baru.";

/** Map Baileys disconnect reason code ke pesan singkat (untuk response status). */
function disconnectReasonMessage(statusCode) {
  const map = {
    401: "Sudah logout dari HP",
    403: BLOCKED_MESSAGE,
    405: "Versi WhatsApp Web tidak cocok / perlu reconnect",
    408: "Koneksi putus / timeout",
    411: "Multi-device belum diaktifkan di HP",
    428: "Koneksi ditutup",
    429: "Terlalu banyak percobaan koneksi, tunggu sebentar",
    440: "Device diganti (scan di HP lain)",
    500: "Sesi rusak, perlu scan QR lagi",
    503: "Layanan WhatsApp sibuk",
    515: "Perlu restart koneksi",
  };
  return map[statusCode] || `Koneksi terputus (kode ${statusCode})`;
}

/** Alasan putus yang berarti gagal total (logout/timeout/sesi rusak). Jangan clear auth untuk 428 (kadang normal setelah scan). */
function isTerminalDisconnectReason(reason) {
  if (reason == null) return false;
  const terminal = [401, 403, 408, 411, 440, 500, 503, 515];
  return terminal.includes(reason);
}

function getState(tenantId) {
  const tid = normalizeTenantId(tenantId);
  if (!sessions.has(tid)) {
    sessions.set(tid, {
      sock: null,
      currentQR: null,
      connectionStatus: "disconnected",
      hadOpenOnce: false, // true setelah connection === "open" (auth aman disimpan)
      blocked: false, // WhatsApp menolak nomor ini (403); bertahan sampai berhasil terhubung lagi
      restriction: null, // pembatasan sementara dari WhatsApp: { until: Date | undefined }
      lastDisconnectReason: null, // kode atau null
      lastDisconnectMessage: null, // pesan untuk user
      chatsMap: new Map(),
      groupsMap: new Map(),
      connectPromise: null,
      reconnectTimer: null,
      pendingClearAuthPromise: null, // saat 401: janji clearAuthState selesai sebelum start baru
      pendingCredsSave: null, // janji saveCreds() (pas scan, tunggu selesai sebelum reconnect)
      saveCredsFn: null, // referensi saveCreds() untuk paksa simpan setelah scan (close 428)
    });
  }
  return sessions.get(tid);
}

async function startWhatsApp(tenantId) {
  const state = getState(tenantId);
  if (state.reconnectTimer) {
    clearTimeout(state.reconnectTimer);
    state.reconnectTimer = null;
  }
  state.pendingCredsSave = null;
  if (state.pendingClearAuthPromise) {
    await state.pendingClearAuthPromise;
    state.pendingClearAuthPromise = null;
  }
  // Setelah logout dari HP (401), pastikan auth kosong dulu supaya dapat QR baru
  if (state.lastDisconnectReason === 401) {
    try {
      await clearAuthState(tenantId);
    } catch (e) {
      console.error("clearAuthState before start (401):", e.message);
    }
    state.lastDisconnectReason = null;
    state.lastDisconnectMessage = null;
  }
  const { state: authState, saveCreds } = await useDatabaseAuthState(tenantId);
  state.saveCredsFn = saveCreds;

  let version;
  try {
    const latest = await fetchLatestBaileysVersion();
    version = latest.version;
  } catch (e) {
    // Fallback ke versi bawaan Baileys jika gagal fetch
  }

  const sock = makeWASocket({
    ...(version ? { version } : {}),
    browser: Browsers.ubuntu("Chrome"),
    logger: P({ level: "silent" }),
    auth: authState,
    printQRInTerminal: false,
    connectTimeoutMs: 60000,
  });
  state.sock = sock;
  require("./resultReplies").listenForReplies(sock, normalizeTenantId(tenantId));

  sock.ev.on("creds.update", () => {
    if (state.sock !== sock) return;
    state.pendingCredsSave = saveCreds();
  });

  state.sock.ev.on("chats.upsert", (chats) => {
    for (const c of chats || []) {
      if (!c) continue;
      const jid = c.id || c.jid;
      if (jid) {
        state.chatsMap.set(jid, {
          jid,
          name: c.name || (c.conversationTimestamp ? "Chat" : jid),
          isGroup: jid.endsWith("@g.us"),
        });
      }
    }
  });

  state.sock.ev.on("messaging-history.set", (data) => {
    for (const c of data.chats || []) {
      if (!c) continue;
      const jid = c.id || c.jid;
      if (jid) state.chatsMap.set(jid, { jid, name: c.name || jid, isGroup: jid.endsWith("@g.us") });
    }
    for (const g of data.messages || []) {
      if (!g || !g.key) continue;
      const jid = g.key.remoteJid;
      if (jid && jid.endsWith("@g.us") && !state.groupsMap.has(jid)) {
        state.groupsMap.set(jid, { id: jid, subject: jid });
      }
    }
  });

  state.sock.ev.on("groups.upsert", (groups) => {
    for (const g of groups || []) {
      if (!g) continue;
      const jid = g.id || g.jid;
      if (jid) {
        state.groupsMap.set(jid, {
          id: jid,
          jid,
          subject: g.subject || g.name || jid,
          participants: g.participants || [],
          size: g.participants?.length || 0,
        });
        state.chatsMap.set(jid, { jid, name: g.subject || g.name || jid, isGroup: true });
      }
    }
  });

  sock.ev.on("connection.update", async (update) => {
    // Abaikan event dari socket lama yang sudah diganti/ditutup manual
    if (state.sock !== sock) return;
    const { connection, qr, lastDisconnect, reachoutTimeLock } = update;

    if (reachoutTimeLock) {
      state.restriction = reachoutTimeLock.isActive ? { until: reachoutTimeLock.timeEnforcementEnds } : null;
      if (state.restriction) console.warn(`[WA:${normalizeTenantId(tenantId)}] nomor dibatasi WhatsApp`, state.restriction);
    }

    if (qr) {
      state.currentQR = qr;
      state.lastDisconnectReason = null;
      state.lastDisconnectMessage = null;
      state.connectionStatus = "connecting";
    }

    if (connection === "close") {
      const reason = lastDisconnect?.error?.output?.statusCode;
      const errMsg = lastDisconnect?.error?.message || "";
      console.warn(`[WA:${normalizeTenantId(tenantId)}] connection closed`, { reason, errMsg });
      const isLogout = reason === DisconnectReason.loggedOut;
      const isNormalCloseAfterScan = reason === 428 || reason == null;
      if (reason === DisconnectReason.forbidden) state.blocked = true;
      state.lastDisconnectReason = reason ?? null;
      state.lastDisconnectMessage = reason != null ? disconnectReasonMessage(reason) : null;
      state.currentQR = null;
      state.connectionStatus = "close";
      state.sock = null;
      state.connectionStatus = "disconnected";

      // Jangan tampilkan "Koneksi ditutup" ke user untuk 428 — itu alur normal setelah scan
      if (isNormalCloseAfterScan) {
        state.lastDisconnectMessage = null;
      }

      if (isLogout) {
        state.hadOpenOnce = false;
        const p = clearAuthState(tenantId).catch((e) => {
          console.error("clearAuthState on logout:", e.message);
        });
        state.pendingClearAuthPromise = p;
        await p;
        state.pendingClearAuthPromise = null;
      } else if (!state.hadOpenOnce && isTerminalDisconnectReason(reason)) {
        // Hanya clear auth kalau alasan putus terminal (timeout, sesi rusak, dll).
        // Jangan clear untuk 428 (connection closed) — itu sering bagian dari alur normal setelah scan.
        const p = clearAuthState(tenantId).catch((e) => {
          console.error("clearAuthState on failed connect:", e.message);
        });
        state.pendingClearAuthPromise = p;
        await p;
        state.pendingClearAuthPromise = null;
      }

      if (!isLogout) {
        // Setelah scan, "close" (428) sering datang SEBELUM creds.update. Beri waktu agar
        // Baileys sempat emit creds.update; lalu paksa simpan creds yang ada di memory.
        if (isNormalCloseAfterScan) {
          await new Promise((r) => setTimeout(r, 2500));
        }
        if (state.pendingCredsSave) {
          try {
            await state.pendingCredsSave;
          } catch (e) {
            console.error("pendingCredsSave on close:", e.message);
          }
          state.pendingCredsSave = null;
        }
        // Paksa simpan creds saat ini (Baileys sudah update in-memory pas pairing)
        if (state.saveCredsFn) {
          try {
            await state.saveCredsFn();
          } catch (e) {
            console.error("saveCredsFn on close:", e.message);
          }
        }
        const delayMs = isNormalCloseAfterScan ? 5000 : 2000;
        if (state.reconnectTimer) clearTimeout(state.reconnectTimer);
        state.reconnectTimer = setTimeout(() => {
          state.reconnectTimer = null;
          // Lewat ensureConnection supaya tidak membuka dua koneksi sekaligus (error 440 conflict).
          ensureConnection(tenantId).catch(console.error);
        }, delayMs);
      }
    } else if (connection === "open") {
      state.hadOpenOnce = true;
      state.lastDisconnectReason = null;
      state.lastDisconnectMessage = null;
      state.currentQR = null;
      state.connectionStatus = "open";
      state.blocked = false;
      // Hasilnya datang lewat connection.update (reachoutTimeLock).
      sock.fetchAccountReachoutTimelock().catch(() => console.warn("Status pembatasan WhatsApp belum bisa dicek"));
    }
  });

  return state.sock;
}

function ensureConnection(tenantId) {
  const state = getState(tenantId);
  if (state.sock !== null || state.connectionStatus === "connecting" || state.connectionStatus === "open") {
    return Promise.resolve();
  }
  if (state.connectPromise) return state.connectPromise;
  state.connectPromise = startWhatsApp(tenantId);
  state.connectPromise.finally(() => { state.connectPromise = null; });
  return state.connectPromise;
}

function getSocket(tenantId) {
  return getState(tenantId).sock;
}

function getQR(tenantId) {
  return getState(tenantId).currentQR;
}

function getConnectionStatus(tenantId) {
  return getState(tenantId).connectionStatus;
}

/** Kondisi nomor pengirim: "connected" | "restricted" | "blocked" | "disconnected". */
function getConnectionCode(tenantId) {
  const state = getState(tenantId);
  if (state.blocked) return "blocked";
  if (state.connectionStatus !== "open") return "disconnected";
  const { restriction } = state;
  return restriction && (!restriction.until || restriction.until > new Date()) ? "restricted" : "connected";
}

/** Pesan singkat untuk user (sudah terhubung / perlu scan QR / terputus + alasannya). */
function getStatusMessage(tenantId) {
  const state = getState(tenantId);
  const status = state.connectionStatus;
  if (state.blocked) return BLOCKED_MESSAGE;
  if (getConnectionCode(tenantId) === "restricted") return RESTRICTED_MESSAGE;
  if (status === "open" && (state.sock?.ws?.isOpen || state.sock?.user)) {
    return "Terhubung. WhatsApp siap dipakai.";
  }
  if (state.currentQR || status === "connecting") {
    return "Menunggu scan QR. Buka WhatsApp di HP → Linked devices → Link a device → scan QR.";
  }
  if (state.lastDisconnectMessage) {
    return state.lastDisconnectMessage;
  }
  if (status === "disconnected" || status === "close") {
    return "Menyambung ulang... Panggil GET /api/status untuk cek atau dapat QR baru.";
  }
  return "Memulai koneksi...";
}

function getLastDisconnectMessage(tenantId) {
  return getState(tenantId).lastDisconnectMessage || null;
}

function getLastDisconnectReason(tenantId) {
  return getState(tenantId).lastDisconnectReason ?? null;
}

async function logout(tenantId) {
  const state = getState(tenantId);
  if (!state.sock) return { ok: false, message: "Tidak ada koneksi aktif" };
  try {
    await state.sock.logout();
  } catch (e) {}

  // Hapus auth state di DB supaya QR baru bisa muncul lagi
  await clearAuthState(tenantId);

  state.sock = null;
  state.currentQR = null;
  state.connectionStatus = "disconnected";
  state.blocked = false;
  state.restriction = null;

  // Jangan auto-reconnect terus-menerus; biarkan user trigger lewat /status atau /qr
  // Kalau tetap ingin auto-start, bisa diaktifkan lagi nanti.
  // startWhatsApp(tenantId).catch(console.error);

  return { ok: true };
}

/**
 * Hapus sesi auth di DB untuk tenant ini dan mulai ulang koneksi agar QR baru langsung muncul.
 */
async function resetSession(tenantId) {
  const state = getState(tenantId);
  if (state.reconnectTimer) {
    clearTimeout(state.reconnectTimer);
    state.reconnectTimer = null;
  }
  const oldSock = state.sock;
  state.sock = null;
  if (oldSock) {
    try {
      oldSock.end(undefined);
    } catch (e) {}
  }
  state.currentQR = null;
  state.connectionStatus = "disconnected";
  state.blocked = false;
  state.restriction = null;
  state.hadOpenOnce = false;
  state.lastDisconnectReason = null;
  state.lastDisconnectMessage = null;
  state.connectPromise = null;

  await clearAuthState(tenantId);
  await ensureConnection(tenantId);
  return { ok: true, message: "Sesi lama dihapus. QR baru sedang dibuat." };
}

function reconnect(tenantId) {
  const state = getState(tenantId);
  if (state.reconnectTimer) {
    clearTimeout(state.reconnectTimer);
    state.reconnectTimer = null;
  }
  const oldSock = state.sock;
  state.sock = null;
  state.connectionStatus = "disconnected";
  if (oldSock) {
    try {
      oldSock.end(undefined);
    } catch (e) {}
  }
  startWhatsApp(tenantId);
  return { ok: true, message: "Reconnect dimulai" };
}

function getChatsList(tenantId) {
  const state = getState(tenantId);
  const list = [];
  for (const [, v] of state.chatsMap) {
    if (!v) continue;
    list.push({ jid: v.jid, name: v.name || v.jid, isGroup: !!v.isGroup });
  }
  return list.sort((a, b) => (a.jid > b.jid ? 1 : -1));
}

async function getGroupsList(tenantId) {
  const state = getState(tenantId);
  if (state.sock && (state.connectionStatus === "open" || state.sock.ws?.isOpen)) {
    try {
      const all = await state.sock.groupFetchAllParticipating();
      for (const [jid, meta] of Object.entries(all || {})) {
        if (!jid) continue;
        const m = meta || {};
        state.groupsMap.set(jid, {
          id: jid,
          jid,
          subject: m.subject || m.name || jid,
          participants: m.participants || [],
          size: (m.participants && m.participants.length) || 0,
        });
      }
    } catch (e) {
      console.error("groupFetchAllParticipating error:", e.message);
    }
  }
  const list = [];
  for (const [, v] of state.groupsMap) {
    if (!v) continue;
    list.push({
      jid: v.jid || v.id,
      subject: v.subject || v.jid,
      size: v.size || (v.participants && v.participants.length) || 0,
    });
  }
  return list.sort((a, b) => (a.jid > b.jid ? 1 : -1));
}

async function getContactsList(tenantId) {
  const state = getState(tenantId);
  if (!state.sock || (!state.sock.ws?.isOpen && state.connectionStatus !== "open")) {
    return [];
  }
  try {
    const contacts = await state.sock.store?.contacts || {};
    const list = [];
    for (const [jid, contact] of Object.entries(contacts)) {
      if (!jid || jid.endsWith("@g.us") || jid.endsWith("@broadcast")) continue;
      list.push({
        jid,
        name: contact.name || contact.notify || contact.verifiedName || jid.split("@")[0],
        notify: contact.notify || null,
        verifiedName: contact.verifiedName || null,
      });
    }
    return list.sort((a, b) => (a.name || a.jid).localeCompare(b.name || b.jid));
  } catch (e) {
    console.error("getContactsList error:", e.message);
    return [];
  }
}

/** Cek apakah JID ada di kontak tersimpan HP (bukan whitelist file). */
async function isInContacts(jid, tenantId) {
  const state = getState(tenantId);
  if (!state.sock || (!state.sock.ws?.isOpen && state.connectionStatus !== "open")) {
    return false;
  }
  try {
    const normalizedJid = jid.replace(/\D/g, "");
    const contacts = await state.sock.store?.contacts || {};
    for (const contactJid of Object.keys(contacts)) {
      const normalized = contactJid.replace(/\D/g, "");
      if (normalized === normalizedJid) return true;
    }
    return false;
  } catch (e) {
    return false;
  }
}

module.exports = {
  normalizeTenantId,
  ensureConnection,
  getSocket,
  getQR,
  getConnectionStatus,
  getConnectionCode,
  RESTRICTED_MESSAGE,
  getStatusMessage,
  getLastDisconnectMessage,
  getLastDisconnectReason,
  logout,
  resetSession,
  reconnect,
  getChatsList,
  getGroupsList,
  getContactsList,
  isInContacts,
};
