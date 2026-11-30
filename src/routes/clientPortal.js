const express = require("express");
const router = express.Router();

const authMiddleware = require("../middlewares/auth");
const clientPortalController = require("../controllers/web/clientPortalController");

// Client (role "user") portal. See Endpoints.md "Client portal (Mis citas / Mis casos)".
router.get("/user/appointments", authMiddleware.clientJwt, clientPortalController.listMyAppointments);
router.put("/user/appointments/:appointment_id/cancel", authMiddleware.clientJwt, clientPortalController.cancelMyAppointment);
router.get("/user/cases", authMiddleware.clientJwt, clientPortalController.listMyCases);
router.get("/user/cases/:case_id", authMiddleware.clientJwt, clientPortalController.getMyCase);

module.exports = router;
