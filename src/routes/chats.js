const express = require("express");
const { getChatsList, getGroupsList, getContactsList } = require("../services/whatsapp");
const { requireSocket } = require("../middleware/requireSocket");
const { success, error } = require("../utils/response");

const router = express.Router();

router.get("/contacts", requireSocket, async (req, res) => {
  try {
    const list = await getContactsList(req.tenantId);
    return success(res, { contacts: list, total: list.length }, "Daftar kontak tersimpan");
  } catch (err) {
    console.error(err);
    return error(res, "Gagal ambil kontak", 500);
  }
});

router.get("/chats", requireSocket, (req, res) => {
  try {
    const list = getChatsList(req.tenantId);
    return success(res, { chats: list, total: list.length }, "Daftar chat");
  } catch (err) {
    console.error(err);
    return error(res, "Gagal ambil daftar chat", 500);
  }
});

router.get("/groups", requireSocket, async (req, res) => {
  try {
    const list = await getGroupsList(req.tenantId);
    return success(res, { groups: list, total: list.length }, "Daftar grup");
  } catch (err) {
    console.error(err);
    return error(res, "Gagal ambil daftar grup", 500);
  }
});

module.exports = router;
