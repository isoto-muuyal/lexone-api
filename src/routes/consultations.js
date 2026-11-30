const express = require("express");
const router = express.Router();

const authMiddleware = require("../middlewares/auth");
const consultationController = require("../controllers/web/consultationController");

// Client ↔ lawyer written consultations. See Endpoints.md "Consultations".
router.get("/consultations", authMiddleware.identityJwt, consultationController.list);
router.post("/consultations", authMiddleware.identityJwt, consultationController.create);
router.get("/consultations/:consultation_id/messages", authMiddleware.identityJwt, consultationController.messages);
router.post("/consultations/:consultation_id/messages", authMiddleware.identityJwt, consultationController.send);
router.put("/consultations/:consultation_id/close", authMiddleware.identityJwt, consultationController.close);

module.exports = router;
