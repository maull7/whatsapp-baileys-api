const express = require("express");
const sessionRoutes = require("./session");
const chatsRoutes = require("./chats");
const whitelistRoutes = require("./whitelist");
const messageRoutes = require("./messages");

const router = express.Router();

router.use("/", sessionRoutes);
router.use("/", chatsRoutes);
router.use("/", whitelistRoutes);
router.use("/", messageRoutes);

module.exports = router;
