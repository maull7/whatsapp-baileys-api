const express = require("express");
const { isInContacts } = require("../services/whatsapp");
const { requireSocket } = require("../middleware/requireSocket");
const { success, error, toJid } = require("../utils/response");
const whitelist = require("../utils/whitelistDb");
const { getRemaining } = require("../utils/dailyLimitDb");

const router = express.Router();

router.get("/whitelist", async (req, res) => {
  try {
    const list = await whitelist.loadWhitelist(req.tenantId);
    return success(res, { numbers: list }, "Daftar nomor whitelist");
  } catch (err) {
    console.error(err);
    return error(res, "Gagal ambil whitelist", 500);
  }
});

router.post("/whitelist", async (req, res) => {
  try {
    const number = req.body?.number;
    if (!number) return error(res, "number wajib", 400);
    await whitelist.addToWhitelist(number, req.tenantId);
    const list = await whitelist.loadWhitelist(req.tenantId);
    return success(res, { numbers: list }, "Nomor ditambah ke whitelist");
  } catch (err) {
    console.error(err);
    return error(res, "Gagal tambah whitelist", 500);
  }
});

router.delete("/whitelist", async (req, res) => {
  try {
    const number = req.body?.number || req.query?.number;
    if (!number) return error(res, "number wajib (body atau query)", 400);
    await whitelist.removeFromWhitelist(number, req.tenantId);
    const list = await whitelist.loadWhitelist(req.tenantId);
    return success(res, { numbers: list }, "Nomor dihapus dari whitelist");
  } catch (err) {
    console.error(err);
    return error(res, "Gagal hapus whitelist", 500);
  }
});

router.get("/quota/:number", requireSocket, async (req, res) => {
  try {
    const jid = toJid(req.params.number);
    const inContactsHP = await isInContacts(jid, req.tenantId);
    const info = await getRemaining(jid, req.tenantId);
    return success(
      res,
      {
        limit: info.limit,
        used: info.used,
        remaining: info.remaining,
        isInContacts: inContactsHP,
      },
      "Kuota harian"
    );
  } catch (err) {
    console.error(err);
    return error(res, "Gagal cek kuota", 500);
  }
});

module.exports = router;
