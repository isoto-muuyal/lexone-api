const express = require("express");
const router = express.Router();

const authMiddleware = require("../middlewares/auth");
const caseController = require("../controllers/web/caseController");

router.use(authMiddleware.commonJwt);

router.post("/tasker/cases", caseController.createCase);
router.put("/tasker/cases/:case_id", caseController.updateCase);
router.get("/tasker/cases/:tasker_id/colleagues", caseController.listColleagues);
router.get("/tasker/cases/:tasker_id", caseController.listCases);
router.get("/tasker/cases/:tasker_id/:case_id", caseController.getCase);
router.get("/tasker/cases/:case_id/documents", caseController.listDocuments);
router.post("/tasker/cases/:case_id/documents", caseController.docUpload.single("file"), caseController.uploadDocument);
router.get("/tasker/cases/:case_id/documents/:doc_id/download", caseController.downloadDocument);
router.put("/tasker/cases/:case_id/documents/:doc_id/share", caseController.shareDocument);
router.post("/tasker/cases/:case_id/assign", caseController.assignCase);
router.get("/tasker/cases/:case_id/activities", caseController.listActivities);
router.post("/tasker/cases/:case_id/activities", caseController.createActivity);
router.put("/tasker/cases/:case_id/activities/:activity_id", caseController.updateActivity);
router.delete("/tasker/cases/:case_id/activities/:activity_id", caseController.deleteActivity);

module.exports = router;
