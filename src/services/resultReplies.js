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
    if (!msg.message && msg.messageStubType) console.warn("[balasan] pesan masuk belum bisa didekripsi, menunggu kirim ulang dari WhatsApp");
    if (!text?.trim()) return;
    let pn = [jid, alt].find(value => value?.endsWith("@s.whatsapp.net"));
    if (!pn) pn = await sock.signalRepository.lidMapping.getPNForLID(jid);
    const phone = pn?.match(/^(\d+)(?::\d+)?@s\.whatsapp\.net$/)?.[1];
    if (!phone) return console.warn("[balasan] nomor pengirim tidak dikenali (LID belum terpetakan)");
    metadata = { id, phone, timestamp: Number(msg.messageTimestamp) };
    if (context?.stanzaId) metadata.quoted_id = context.stanzaId;
  }
  const send = (fields) => post(url, {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(8000),
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ ...metadata, ...fields }),
  }).catch(() => null);

  // Verifikasi ID pesan, nomor, dan waktu sebelum meneruskan teks, apa pun kalimat template.
  // Laravel menolak (403) nomor yang belum di-chat admin dan pesan yang lebih lama dari chat itu.
  let failure = "";
  const note = (result) => { failure = result ? `HTTP ${result.status}` : `tidak bisa menghubungi ${url}`; };
  for (const delay of [0, 2000, 10000, 60000]) {
    if (delay) await new Promise(resolve => setTimeout(resolve, delay));
    if (metadata.poll_id) {
      const result = await send({});
      if (result?.ok) return;
      note(result);
      if (result && result.status < 500 && ![409, 429].includes(result.status)) break;
      continue;
    }
    const check = await send({ check_only: true });
    if (check?.status === 403 || (check?.status === 409 && delay >= 2000)) {
      return console.log(`[balasan] dilewati: nomor ...${metadata.phone.slice(-4)}, pesan ${new Date(metadata.timestamp * 1000).toLocaleString("id-ID")}: belum di-chat dari web, atau lebih lama dari chat itu (HTTP ${check.status})`);
    }
    const response = check?.ok ? await send({ text }) : check;
    if (response?.ok) return console.log(`[balasan] masuk ke web dari nomor ...${metadata.phone.slice(-4)}`);
    note(response);
    if (response && response.status < 500 && ![409, 429].includes(response.status)) break;
  }
  console.warn(`[balasan] gagal diteruskan ke web: ${failure}`);
}

function listenForReplies(sock, tenant) {
  if (tenant !== (process.env.WA_REPLY_TENANT || "default") || !process.env.WA_REPLY_URL) return;
  let backlog = 0;
  sock.ev.on("messages.upsert", ({ messages, type }) => {
    if (type === "append") {
      if (Math.floor((backlog + messages.length) / 100) > Math.floor(backlog / 100)) {
        console.log(`[antrean] ${backlog + messages.length} pesan tertunda diproses, sampai ${new Date(Number(messages.at(-1).messageTimestamp) * 1000).toLocaleString("id-ID")}`);
      }
      backlog += messages.length;
    }
    // "append" = pesan yang datang saat server ini mati. Pesan ganda disaring Laravel lewat ID pesan.
    if (type !== "notify" && type !== "append") return;
    for (const message of messages) {
      // Antrean lama langsung dilewati supaya balasan terbaru tidak menunggu.
      if (type === "append" && Number(message.messageTimestamp) < Date.now() / 1000 - 86400) continue;
      forwardReply(sock, message).catch(() => console.warn("Gagal membaca respon hasil TO"));
    }
  });
}

module.exports = { listenForReplies, forwardReply };
