const express = require("express");
const router = express.Router();

const authMiddleware = require("../middlewares/auth");
const clientDocumentController = require("../controllers/web/clientDocumentController");
const appConfigController = require("../controllers/web/appConfigController");

// Client "Mis documentos". See Endpoints.md "Client documents (Mis documentos)".
router.get("/user/documents", authMiddleware.clientJwt, clientDocumentController.list);
router.post("/user/documents", authMiddleware.clientJwt, clientDocumentController.upload.single("file"), clientDocumentController.create);
router.get("/user/documents/:document_id/download", authMiddleware.clientJwt, clientDocumentController.download);
router.delete("/user/documents/:document_id", authMiddleware.clientJwt, clientDocumentController.remove);
router.get("/user/cases/:case_id/documents/:doc_id/download", authMiddleware.clientJwt, clientDocumentController.downloadShared);

// App config: certification link on the login screens. See Endpoints.md "App config".
router.get("/app-config", appConfigController.getPublic);
router.post("/admin/app-config", authMiddleware.adminJwt, appConfigController.adminUpdate);

module.exports = router;
