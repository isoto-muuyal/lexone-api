const fs = require("fs");
const path = require("path");
const multer = require("multer");

const BANNERS_DIR = path.join(__dirname, "..", "public", "banners");
fs.mkdirSync(BANNERS_DIR, { recursive: true });

const storage = multer.diskStorage({
    destination: function (req, file, cb) {
        cb(null, BANNERS_DIR);
    },
    filename: function (req, file, cb) {
        const safeName = file.originalname.replace(/[^a-zA-Z0-9.\-_]/g, "_");
        cb(null, `${Date.now()}_${safeName}`);
    },
});

module.exports = multer({
    storage,
    limits: { fileSize: 5 * 1024 * 1024 },
    fileFilter: function (req, file, cb) {
        if (/^image\//.test(file.mimetype)) cb(null, true);
        else cb(new Error("Images only"));
    },
});
