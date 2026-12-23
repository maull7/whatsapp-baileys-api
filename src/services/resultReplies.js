const { normalizeMessageContent } = require("@whiskeysockets/baileys");

const { readVote } = require("./resultPolls");

async function forwardReply(sock, msg, env = process.env, post = fetch) {
  const { WA_REPLY_URL: url, WA_REPLY_TOKEN: token } = env;
  const { remoteJid: jid, remoteJidAlt: alt, id, fromMe } = msg.key || {};
  if (!url || !token || fromMe || !id || !/@(s\.whatsapp\.net|lid)$/.test(jid)) return;

  const message = normalizeMessageContent(msg.message);
  const content = message?.extendedTextMessage;
  const context = content?.contextInfo;
  // Pesan biasa (tanpa fitur Balas) ada di conversation atau extendedTextMessage tanpa stanzaId.
  const text = content?.text || message?.conversation;
  let metadata;
  if (message?.pollUpdateMessage) {
    metadata = await readVote(sock, env.WA_REPLY_TENANT || "default", msg.key, message.pollUpdateMessage, msg.messageTimestamp);
    if (!metadata) return;
  } else {
    if (!text?.trim()) return;
    let pn = [jid, alt].find(value => value?.endsWith("@s.whatsapp.net"));
    if (!pn) pn = await sock.signalRepository.lidMapping.getPNForLID(jid);
    const phone = pn?.match(/^(\d+)(?::\d+)?@s\.whatsapp\.net$/)?.[1];
    if (!phone) return;
    metadata = { id, phone, timestamp: Number(msg.messageTimestamp) };
    if (context?.stanzaId) metadata.quoted_id = context.stanzaId;
  }
  const send = (fields) => post(url, {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(8000),
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ ...metadata, ...fields }),
  }).catch(() => null);

  // Verifikasi ID pesan dan nomor sebelum meneruskan teks, apa pun kalimat template.
  // Laravel menjawab 403 untuk nomor yang belum pernah di-chat admin, jadi isi pesannya tidak ikut terkirim.
  for (const delay of [0, 2000, 10000, 60000]) {
    if (delay) await new Promise(resolve => setTimeout(resolve, delay));
    if (metadata.poll_id) {
      const result = await send({});
      if (result?.ok) return;
      if (result && result.status < 500 && ![409, 429].includes(result.status)) break;
      continue;
    }
    const check = await send({ check_only: true });
    if (check?.status === 403 || (check?.status === 409 && delay >= 2000)) return;
    const response = check?.ok ? await send({ text }) : check;
    if (response?.ok) return;
    if (response && response.status < 500 && ![409, 429].includes(response.status)) break;
  }
  console.warn("Gagal meneruskan respon hasil TO");
}

function listenForReplies(sock, tenant) {
  if (tenant !== (process.env.WA_REPLY_TENANT || "default") || !process.env.WA_REPLY_URL) return;
  sock.ev.on("messages.upsert", ({ messages, type }) => {
    if (type !== "notify") return;
    for (const message of messages) {
      forwardReply(sock, message).catch(() => console.warn("Gagal membaca respon hasil TO"));
    }
  });
}

module.exports = { listenForReplies, forwardReply };
