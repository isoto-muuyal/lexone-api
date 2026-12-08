const express = require("express");
const router = express.Router();

const authMiddleware = require("../middlewares/auth");
const crmController = require("../controllers/web/crmController");

// Lawyer CRM ("Administración de clientes"). Controller: controllers/web/crmController.js.
// Middleware is per route (no router.use) so the public calendar feed stays public
// and this router never intercepts other routes.
router.get("/crm/calendar/feed/:token.ics", crmController.feed);

router.get("/crm/clients", authMiddleware.identityJwt, crmController.listClients);
router.get("/crm/clients/:crm_id", authMiddleware.identityJwt, crmController.getClient);
router.get("/crm/leads", authMiddleware.identityJwt, crmController.listLeads);
router.get("/crm/calendar", authMiddleware.identityJwt, crmController.calendar);
router.get("/crm/calendar/feed", authMiddleware.identityJwt, crmController.feedStatus);
router.post("/crm/calendar/feed", authMiddleware.identityJwt, crmController.createFeed);
router.delete("/crm/calendar/feed", authMiddleware.identityJwt, crmController.deleteFeed);

module.exports = router;
