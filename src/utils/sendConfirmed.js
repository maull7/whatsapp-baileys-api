const ACK_EVENT = "CB:ack,class:message";

/**
 * Kirim pesan lalu tunggu jawaban server WhatsApp. sendMessage() sendiri tetap "berhasil" walau WhatsApp menolak.
 * errorCode null = diterima, atau belum ada jawaban sampai batas waktu.
 */
async function sendConfirmed(sock, jid, content, timeoutMs = 5000) {
  const acks = new Map();
  let wake = () => {};
  const onAck = ({ attrs }) => {
    acks.set(attrs.id, attrs.error || null);
    wake();
  };
  sock.ws.on(ACK_EVENT, onAck);
  try {
    const sent = await sock.sendMessage(jid, content);
    const id = sent?.key?.id;
    const deadline = Date.now() + timeoutMs;
    while (id && !acks.has(id) && Date.now() < deadline) {
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, deadline - Date.now());
        wake = () => { clearTimeout(timer); resolve(); };
      });
    }
    const errorCode = acks.get(id) || null;
    if (errorCode) console.warn(`[kirim] WhatsApp menolak pesan, kode ${errorCode}`);
    return { sent, errorCode };
  } finally {
    sock.ws.off(ACK_EVENT, onAck);
  }
}

module.exports = { sendConfirmed };
