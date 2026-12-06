// Editable website pages (privacy, terms, help, about). The website ships default text for
// every page and language; these endpoints store the admin's edited version, which replaces
// the default for that page and language only. Responses follow the API convention
// (HTTP 200 with status_code in the body).
const SitePage = require("../../models/sitePageModel");
const { SITE_PAGE_SLUGS, SITE_PAGE_LANGS, MAX_TITLE_LENGTH, MAX_BODY_LENGTH } = SitePage;

const isValidSlug = (slug) => SITE_PAGE_SLUGS.includes(slug);
const isValidLang = (lang) => SITE_PAGE_LANGS.includes(lang);

const serialize = (page) => ({
    slug: page.slug,
    lang: page.lang,
    title: page.title,
    body: page.body,
    updated_at: page.updatedAt,
    updated_by: page.updatedBy || null,
});

const invalidPage = (res) =>
    res.status(200).json({ status_code: 400, error_code: "INVALID_PAGE", message: "Unknown page or language" });

const serverError = (res, error, where) => {
    console.error(`sitePage.${where} failed`, error);
    return res.status(200).json({ status_code: 500, message: res.__("Something went wrong") });
};

// GET /pages/:slug?lang=es (public). 404 means "no edited version": show the default text.
exports.getPage = async function (req, res) {
    const slug = String(req.params.slug || "");
    const lang = String(req.query.lang || "en").slice(0, 2).toLowerCase();
    if (!isValidSlug(slug) || !isValidLang(lang)) return invalidPage(res);
    try {
        const page = await SitePage.findOne({ slug, lang }).lean();
        if (!page) return res.status(200).json({ status_code: 404, error_code: "PAGE_NOT_CUSTOMIZED" });
        return res.status(200).json({ status_code: 200, page: serialize(page) });
    } catch (error) {
        return serverError(res, error, "getPage");
    }
};

// GET /admin/pages (admin): every edited page/language.
exports.adminList = async function (req, res) {
    try {
        const pages = await SitePage.find({}).sort({ slug: 1, lang: 1 }).lean();
        return res.status(200).json({
            status_code: 200,
            slugs: SITE_PAGE_SLUGS,
            langs: SITE_PAGE_LANGS,
            pages: pages.map(serialize),
        });
    } catch (error) {
        return serverError(res, error, "adminList");
    }
};

// PUT /admin/pages/:slug/:lang (admin) body { title, body }: create or replace the edited text.
exports.adminSave = async function (req, res) {
    const { slug, lang } = req.params;
    if (!isValidSlug(slug) || !isValidLang(lang)) return invalidPage(res);

    const title = typeof req.body.title === "string" ? req.body.title.trim() : "";
    const body = typeof req.body.body === "string" ? req.body.body.replace(/\r\n/g, "\n").trim() : "";
    if (!title || !body) {
        return res.status(200).json({ status_code: 400, error_code: "PAGE_TEXT_REQUIRED", message: "Title and text are required" });
    }
    if (title.length > MAX_TITLE_LENGTH || body.length > MAX_BODY_LENGTH) {
        return res.status(200).json({
            status_code: 400,
            error_code: "PAGE_TEXT_TOO_LONG",
            message: `Title max ${MAX_TITLE_LENGTH} and text max ${MAX_BODY_LENGTH} characters`,
            max_title: MAX_TITLE_LENGTH,
            max_body: MAX_BODY_LENGTH,
        });
    }

    try {
        const page = await SitePage.findOneAndUpdate(
            { slug, lang },
            { $set: { title, body, updatedBy: req.adminId || null } },
            { new: true, upsert: true, runValidators: true, setDefaultsOnInsert: true }
        ).lean();
        return res.status(200).json({ status_code: 200, page: serialize(page) });
    } catch (error) {
        return serverError(res, error, "adminSave");
    }
};

// DELETE /admin/pages/:slug/:lang (admin): drop the edited text so the default is shown again.
exports.adminReset = async function (req, res) {
    const { slug, lang } = req.params;
    if (!isValidSlug(slug) || !isValidLang(lang)) return invalidPage(res);
    try {
        await SitePage.deleteOne({ slug, lang });
        return res.status(200).json({ status_code: 200 });
    } catch (error) {
        return serverError(res, error, "adminReset");
    }
};
