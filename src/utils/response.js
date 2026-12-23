function success(res, data = null, message = "OK") {
  return res.status(200).json({ status: true, message, data });
}

function error(res, message = "Error", code = 400, reason = undefined) {
  return res.status(code).json({ status: false, code: reason, message });
}

function toJid(number) {
  const raw = String(number || "").trim();
  if (raw.includes("@")) return raw;
  let clean = raw.replace(/\D/g, "");
  if (clean.startsWith("0")) {
    clean = "62" + clean.slice(1);
  } else if (clean.startsWith("8")) {
    clean = "62" + clean;
  }
  return clean + "@s.whatsapp.net";
}

module.exports = { success, error, toJid };
