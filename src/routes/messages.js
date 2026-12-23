const express = require("express");
const multer = require("multer");
const { requireSocket } = require("../middleware/requireSocket");
const { success, error, toJid } = require("../utils/response");
const { beforeSend } = require("../utils/sendGuard");
const { RESTRICTED_MESSAGE } = require("../services/whatsapp");
const { sendConfirmed } = require("../utils/sendConfirmed");
const { incrementCounter } = require("../utils/dailyLimitDb");

const { rememberPoll } = require("../services/resultPolls");
const router = express.Router();
const MAX_FILE_SIZE = 50 * 1024 * 1024; // 50MB

function createUploader(fieldName) {
  return multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_FILE_SIZE } }).fields([
    { name: "file", maxCount: 1 },
    { name: fieldName, maxCount: 1 },
  ]);
}

function getUploadedFile(req) {
  if (!req.files) return req.file || null;
  const keys = ["file", "image", "document", "audio", "video"];
  for (const k of keys) {
    const arr = req.files[k];
    if (Array.isArray(arr) && arr[0]?.buffer) return arr[0];
  }
  return null;
}

/**
 * Helper untuk menjalankan sendGuard, kirim pesan via Baileys, dan increment counter harian.
 */
async function sendWithGuard(req, res, number, content, successMessage, failMessage) {
  const jid = toJid(number);
  // Nomor yang tidak terdaftar di WhatsApp: tolak dengan 404 (klien menampilkan "Nomor tidak ditemukan").
  if (!jid.endsWith("@g.us")) {
    const [found] = (await req.sock.onWhatsApp(jid)) || [];
    if (!found?.exists) return error(res, "Nomor tidak terdaftar di WhatsApp", 404);
  }
  const guard = await beforeSend(jid, req.tenantId);
  if (!guard.ok) return error(res, guard.message, 429);

  const { sent, errorCode } = await sendConfirmed(req.sock, jid, content);
  // 463 = WhatsApp menolak karena nomor pengirim dibatasi. Sengaja 403, bukan 5xx: mengulang memperberat pembatasan.
  if (errorCode === "463") return error(res, RESTRICTED_MESSAGE, 403, "restricted");
  await incrementCounter(jid, req.tenantId);
  if (content.poll) await rememberPoll(req.tenantId, jid, sent, content.poll.values);
  return success(res, { messageId: sent?.key?.id }, successMessage);
}

router.post("/send-message", requireSocket, async (req, res) => {
  try {
    const { number, message } = req.body || {};
    if (!number || message == null) return error(res, "number dan message wajib", 400);
    return await sendWithGuard(req, res, number, { text: String(message) }, "Pesan terkirim");
  } catch (err) {
    console.error(err);
    return error(res, err.message || "Gagal kirim pesan", 500);
  }
});

router.post("/send-poll", requireSocket, async (req, res) => {
  const { number, question, options } = req.body || {};
  if (!/^[0-9]{7,15}$/.test(String(number)) || typeof question !== "string" || !question.trim()
      || !Array.isArray(options) || options.length < 2 || options.length > 12
      || options.some(value => typeof value !== "string" || !value.trim()) || new Set(options).size !== options.length) {
    return error(res, "Nomor, pertanyaan, atau pilihan polling tidak valid", 400);
  }
  try {
    return await sendWithGuard(req, res, number, {
      poll: { name: question, values: options, selectableCount: 1 },
    }, "Polling terkirim");
  } catch {
    return error(res, "Gagal mengirim polling", 500);
  }
});

router.post("/send-image", requireSocket, createUploader("image"), async (req, res) => {
  try {
    const number = req.body?.number;
    const caption = req.body?.caption || "";
    const file = getUploadedFile(req);
    if (!number) return error(res, "number wajib", 400);
    if (!file) return error(res, "Gunakan form-data: number, dan file/image (file upload), caption opsional", 400);
    return await sendWithGuard(
      req,
      res,
      number,
      { image: file.buffer, caption: caption || undefined },
      "Gambar terkirim"
    );
  } catch (err) {
    console.error(err);
    return error(res, err.message || "Gagal kirim gambar", 500);
  }
});

router.post("/send-document", requireSocket, createUploader("document"), async (req, res) => {
  try {
    const number = req.body?.number;
    const caption = req.body?.caption || "";
    const file = getUploadedFile(req);
    if (!number) return error(res, "number wajib", 400);
    if (!file) return error(res, "Gunakan form-data: number, dan file/document (file upload)", 400);
    const fileName = req.body?.fileName || file.originalname || "document";
    const mimetype = file.mimetype || "application/octet-stream";
    return await sendWithGuard(
      req,
      res,
      number,
      { document: file.buffer, mimetype, fileName, caption: caption || undefined },
      "Dokumen terkirim"
    );
  } catch (err) {
    console.error(err);
    return error(res, err.message || "Gagal kirim dokumen", 500);
  }
});

router.post("/send-audio", requireSocket, createUploader("audio"), async (req, res) => {
  try {
    const number = req.body?.number;
    const ptt = req.body?.ptt === true || req.body?.ptt === "true";
    const file = getUploadedFile(req);
    if (!number) return error(res, "number wajib", 400);
    if (!file) return error(res, "Gunakan form-data: number, dan file/audio (file upload)", 400);
    const mimetype = file.mimetype || "audio/mpeg";
    return await sendWithGuard(
      req,
      res,
      number,
      { audio: file.buffer, ptt, mimetype },
      "Audio terkirim"
    );
  } catch (err) {
    console.error(err);
    return error(res, err.message || "Gagal kirim audio", 500);
  }
});

router.post("/send-video", requireSocket, createUploader("video"), async (req, res) => {
  try {
    const number = req.body?.number;
    const caption = req.body?.caption || "";
    const ptv = req.body?.ptv === true || req.body?.ptv === "true";
    const file = getUploadedFile(req);
    if (!number) return error(res, "number wajib", 400);
    if (!file) return error(res, "Gunakan form-data: number, dan file/video (file upload)", 400);
    const mimetype = file.mimetype || "video/mp4";
    return await sendWithGuard(
      req,
      res,
      number,
      { video: file.buffer, caption: caption || undefined, ptv, mimetype },
      "Video terkirim"
    );
  } catch (err) {
    console.error(err);
    return error(res, err.message || "Gagal kirim video", 500);
  }
});

module.exports = router;
