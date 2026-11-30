const express = require("express");
const router = express.Router();

const authMiddleware = require("../middlewares/auth");
const notificationController = require("../controllers/web/notificationController");

// Bell feed for any signed-in account. See Endpoints.md "Notifications feed".
router.get("/notifications", authMiddleware.identityJwt, notificationController.listMine);
router.post("/notifications/read", authMiddleware.identityJwt, notificationController.markRead);

module.exports = router;
