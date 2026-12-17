const { decryptPollVote, jidNormalizedUser, getAggregateVotesInPollMessage } = require("@whiskeysockets/baileys");
const db = require("../db");

async function rememberPoll(tenant, jid, sent, options) {
  const secret = sent?.message?.messageContextInfo?.messageSecret;
  if (!sent?.key?.id || !secret) throw new Error("Data polling tidak tersedia");
  await db.query(
    "INSERT INTO result_polls (tenant_id, poll_id, jid, secret, options) VALUES ($1, $2, $3, $4, $5)",
    [tenant, sent.key.id, jid, Buffer.from(secret), JSON.stringify(options)]
  );
}

async function readVote(sock, tenant, key, update, timestamp) {
  const pollId = update.pollCreationMessageKey?.id;
  if (!pollId || !update.vote) return;
  const { rows: [poll] } = await db.query(
    "SELECT jid, secret, options FROM result_polls WHERE tenant_id = $1 AND poll_id = $2", [tenant, pollId]
  );
  if (!poll) return;

  const voters = new Set([key.remoteJid, key.remoteJidAlt].filter(Boolean).map(jidNormalizedUser));
  if (!voters.has(poll.jid)) {
    const lid = [...voters].find(jid => jid.endsWith("@lid"));
    if (!lid || await sock.signalRepository.lidMapping.getPNForLID(lid) !== poll.jid) return;
    voters.add(poll.jid);
  }
  const creators = new Set([sock.user.id, sock.user.lid].filter(Boolean).map(jidNormalizedUser));
  // WhatsApp dapat memakai alamat LID atau nomor telepon untuk identitas pengirim dan pemilih.
  for (const pollCreatorJid of creators) {
    for (const voterJid of voters) {
      let vote;
      try {
        vote = decryptPollVote(update.vote, {
          pollCreatorJid, voterJid, pollMsgId: pollId, pollEncKey: Buffer.from(poll.secret),
        });
      } catch {
        continue;
      }
      const options = JSON.parse(poll.options).map(optionName => ({ optionName }));
      const choices = getAggregateVotesInPollMessage({
        message: { pollCreationMessage: { options } },
        pollUpdates: [{ pollUpdateMessageKey: key, vote }],
      }).filter(option => option.voters.length).map(option => option.name);
      return {
        poll_id: pollId, phone: poll.jid.split("@")[0], choices,
        timestamp_ms: Number(update.senderTimestampMs) || Number(timestamp) * 1000,
      };
    }
  }
  throw new Error("Suara polling tidak terbaca");
}

module.exports = { rememberPoll, readVote };
