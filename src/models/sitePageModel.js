const mongoose = require("mongoose");
const Schema = mongoose.Schema;

// Admin-edited text of the public website pages (privacy, terms, help, about), one document
// per page and language. When a page/language has no document the website shows its built-in
// default text, so deleting a document restores the default.
const SITE_PAGE_SLUGS = ["privacy", "terms", "help", "about"];
const SITE_PAGE_LANGS = ["en", "es", "fr"];
const MAX_TITLE_LENGTH = 200;
// Keeps a full page (accents are 2 bytes in UTF-8) under the API's 100 kb JSON body limit.
const MAX_BODY_LENGTH = 40000;

const sitePageSchema = new Schema({
    slug: { type: String, required: true, enum: SITE_PAGE_SLUGS },
    lang: { type: String, required: true, enum: SITE_PAGE_LANGS },
    title: { type: String, required: true, trim: true, maxlength: MAX_TITLE_LENGTH },
    body: { type: String, required: true, maxlength: MAX_BODY_LENGTH },
    updatedBy: { type: String, required: false },
}, { timestamps: true });

sitePageSchema.index({ slug: 1, lang: 1 }, { unique: true, name: "site_page_slug_lang_unique" });

const SitePage = mongoose.model("sitepages", sitePageSchema);

module.exports = SitePage;
module.exports.SITE_PAGE_SLUGS = SITE_PAGE_SLUGS;
module.exports.SITE_PAGE_LANGS = SITE_PAGE_LANGS;
module.exports.MAX_TITLE_LENGTH = MAX_TITLE_LENGTH;
module.exports.MAX_BODY_LENGTH = MAX_BODY_LENGTH;
