// "CRM" (Administración de clientes): one place where a lawyer sees their clients,
// leads, consolidated calendar and the calendar feed used to sync with Google Calendar.
// The lawyer always comes from the token (req.identity, authMiddleware.identityJwt).
// Routes: src/routes/crm.js. Tests: tests/crm.test.js.
const crypto = require("crypto");
const Client = require("../../models/clientModel");
const Case = require("../../models/caseModel");
const Appointment = require("../../models/appointmentModel");
const CalendarBlock = require("../../models/calendarBlockModel");
const Consultation = require("../../models/consultationModel");
const User = require("../../models/userModel");
const { getScopeTaskerIds } = require("../../utils/despachoScope");
const { decrypt } = require("../../utils/fieldEncrypt");

const CLOSED_CASE_STATUSES = ["completed", "settled"];
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_RANGE_DAYS = 366;
const FEED_PAST_DAYS = 30;
const FEED_FUTURE_DAYS = 365;

function sendError(res, statusCode, message) {
    return res.status(statusCode >= 500 ? 500 : 200).json({ status_code: statusCode, message });
}

/** Returns the lawyer id, or null after sending 403 when the caller is not a lawyer. */
function lawyerId(req, res) {
    if (!req.identity || req.identity.role !== "tasker") {
        sendError(res, 403, "Only lawyers can use the CRM");
        return null;
    }
    return req.identity.id;
}

function toDate(value) {
    if (!value) return null;
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
}

function plain(doc) {
    return doc && doc.toObject ? doc.toObject() : doc;
}

function decryptField(item, field) {
    const value = item[field] || "";
    if (!item.fields_encrypted || !value) return value;
    try {
        return decrypt(value);
    } catch (error) {
        return "";
    }
}

function latest(a, b) {
    if (!a) return b || null;
    if (!b) return a;
    return new Date(a) > new Date(b) ? a : b;
}

function caseOpen(cas) {
    return !CLOSED_CASE_STATUSES.includes(cas.status);
}

function serializeCaseSummary(cas) {
    return {
        case_id: String(cas._id),
        reference_id: cas.reference_id || "",
        description: cas.description || "",
        status: cas.status,
        created_date: cas.created_date || cas.created_at || null,
        closed_at: cas.closed_at || null,
        updated_at: cas.updated_at || null,
    };
}

function serializeAppointmentSummary(appt) {
    return {
        appointment_id: String(appt._id),
        title: appt.title || "",
        start_at: appt.start_at,
        end_at: appt.end_at,
        type: appt.type,
        status: appt.status,
        location: appt.location || null,
        link: appt.link || null,
        case_id: appt.case_id || null,
    };
}

/**
 * Builds the lawyer's client book: contacts saved by the lawyer (Clients, despacho scope) merged
 * with app users linked to the lawyer through cases. Returns { entries, linkedUserIds, appointments }.
 */
async function buildClientBook(taskerId) {
    const scope = await getScopeTaskerIds(taskerId);
    const [contacts, cases, appointments] = await Promise.all([
        Client.find({ tasker_id: { $in: scope } }).lean(),
        Case.find({ $or: [{ tasker_id: { $in: scope } }, { assigned_tasker_ids: taskerId }] }).lean(),
        Appointment.find({ tasker_id: taskerId }).sort({ start_at: 1 }).lean(),
    ]);

    const entries = new Map();
    const byContact = new Map();
    const byUser = new Map();

    const newEntry = (crmId, base) => ({
        crm_id: crmId,
        kind: base.kind,
        contact_id: base.contact_id || null,
        user_id: base.user_id || null,
        name: base.name || "",
        email: base.email || "",
        phone: base.phone || "",
        address: base.address || "",
        notes: base.notes || "",
        created_at: base.created_at || null,
        cases: [],
        appointments: [],
    });

    contacts.forEach((contact) => {
        const id = String(contact._id);
        const entry = newEntry(`c_${id}`, {
            kind: "contact",
            contact_id: id,
            name: contact.name,
            email: decryptField(contact, "email"),
            phone: decryptField(contact, "phone"),
            address: decryptField(contact, "address"),
            notes: decryptField(contact, "notes"),
            created_at: contact.created_at,
        });
        entries.set(entry.crm_id, entry);
        byContact.set(id, entry);
    });

    cases.forEach((cas) => {
        let entry = cas.client_id ? byContact.get(String(cas.client_id)) : null;
        if (!entry && cas.client_user_id) entry = byUser.get(cas.client_user_id);
        if (!entry && cas.client_user_id) {
            entry = newEntry(`u_${cas.client_user_id}`, { kind: "app_user", user_id: cas.client_user_id, name: cas.client_name });
            entries.set(entry.crm_id, entry);
        }
        if (!entry) return;
        if (cas.client_user_id && !entry.user_id) entry.user_id = cas.client_user_id;
        if (entry.user_id) byUser.set(entry.user_id, entry);
        if (!entry.name && cas.client_name) entry.name = cas.client_name;
        entry.cases.push(cas);
    });

    const caseOwner = new Map();
    entries.forEach((entry) => entry.cases.forEach((cas) => caseOwner.set(String(cas._id), entry)));

    appointments.forEach((appt) => {
        const entry = (appt.case_id && caseOwner.get(String(appt.case_id))) || (appt.client_id && byUser.get(appt.client_id));
        if (!entry) return;
        entry.appointments.push(appt);
        if (!entry.email && appt.client_email) entry.email = appt.client_email;
        if (!entry.phone && appt.client_phone) entry.phone = appt.client_phone;
    });

    // App users: fill name, email and phone from their account when the lawyer has not saved them.
    const userIds = [...byUser.keys()];
    if (userIds.length > 0) {
        const users = await User.find({ userId: { $in: userIds } }).select("userId name email mobile location").lean();
        users.forEach((user) => {
            const entry = byUser.get(user.userId);
            if (!entry) return;
            if (!entry.name) entry.name = user.name || "";
            if (!entry.email) entry.email = user.email || "";
            if (!entry.phone) entry.phone = user.mobile || "";
            if (!entry.address) entry.address = user.location || "";
        });
    }

    return { entries, linkedUserIds: new Set(userIds), appointments };
}

function summarize(entry, now) {
    const openCases = entry.cases.filter(caseOpen);
    const upcoming = entry.appointments.filter((a) => a.status === "scheduled" && new Date(a.end_at) >= now);
    let lastActivity = entry.created_at;
    entry.cases.forEach((cas) => { lastActivity = latest(lastActivity, cas.updated_at || cas.created_date); });
    entry.appointments.forEach((appt) => {
        if (new Date(appt.start_at) <= now) lastActivity = latest(lastActivity, appt.start_at);
    });
    const hasHistory = entry.cases.length > 0 || entry.appointments.length > 0;
    return {
        crm_id: entry.crm_id,
        kind: entry.kind,
        contact_id: entry.contact_id,
        user_id: entry.user_id,
        name: entry.name,
        email: entry.email,
        phone: entry.phone,
        address: entry.address,
        status: openCases.length > 0 || upcoming.length > 0 || !hasHistory ? "active" : "past",
        cases_count: entry.cases.length,
        open_cases_count: openCases.length,
        last_activity_at: lastActivity || null,
        next_appointment_at: upcoming.length > 0 ? upcoming[0].start_at : null,
    };
}

exports.listClients = async function (req, res) {
    const taskerId = lawyerId(req, res);
    if (!taskerId) return;
    try {
        const { entries } = await buildClientBook(taskerId);
        const now = new Date();
        let clients = [...entries.values()].map((entry) => summarize(entry, now));
        const status = req.query && req.query.status;
        if (status === "active" || status === "past") clients = clients.filter((c) => c.status === status);
        clients.sort((a, b) => (a.name || "").localeCompare(b.name || "", "es", { sensitivity: "base" }));
        return res.status(200).json({ status_code: 200, clients });
    } catch (error) {
        return sendError(res, 500, "Unable to load clients");
    }
};

exports.getClient = async function (req, res) {
    const taskerId = lawyerId(req, res);
    if (!taskerId) return;
    try {
        const { entries } = await buildClientBook(taskerId);
        const entry = entries.get(req.params.crm_id);
        if (!entry) return sendError(res, 404, "Client not found");
        const client = Object.assign(summarize(entry, new Date()), {
            notes: entry.notes,
            cases: entry.cases
                .slice()
                .sort((a, b) => new Date(b.created_date || 0) - new Date(a.created_date || 0))
                .map(serializeCaseSummary),
            appointments: entry.appointments
                .slice()
                .sort((a, b) => new Date(b.start_at) - new Date(a.start_at))
                .map(serializeAppointmentSummary),
        });
        return res.status(200).json({ status_code: 200, client });
    } catch (error) {
        return sendError(res, 500, "Unable to load client");
    }
};

exports.listLeads = async function (req, res) {
    const taskerId = lawyerId(req, res);
    if (!taskerId) return;
    try {
        const [{ linkedUserIds, appointments }, consultations] = await Promise.all([
            buildClientBook(taskerId),
            Consultation.find({ tasker_id: taskerId }).sort({ last_message_at: -1 }).lean(),
        ]);

        const leads = new Map();
        const leadFor = (userId) => {
            if (!leads.has(userId)) {
                leads.set(userId, {
                    lead_id: `u_${userId}`,
                    user_id: userId,
                    name: "",
                    email: "",
                    phone: "",
                    sources: [],
                    subject: "",
                    last_contact_at: null,
                    consultation_id: null,
                    open_consultations_count: 0,
                    next_appointment_at: null,
                });
            }
            return leads.get(userId);
        };
        const addSource = (lead, source) => { if (!lead.sources.includes(source)) lead.sources.push(source); };

        consultations.forEach((c) => {
            if (!c.client_id || linkedUserIds.has(c.client_id)) return;
            const lead = leadFor(c.client_id);
            addSource(lead, "consultation");
            if (!lead.consultation_id) {
                lead.consultation_id = String(c._id);
                lead.subject = c.subject || c.last_message_preview || "";
            }
            if (c.status === "open") lead.open_consultations_count += 1;
            lead.last_contact_at = latest(lead.last_contact_at, c.last_message_at || c.created_at);
        });

        const now = new Date();
        appointments.forEach((appt) => {
            if (!appt.client_id || linkedUserIds.has(appt.client_id) || appt.case_id) return;
            const lead = leadFor(appt.client_id);
            addSource(lead, "appointment");
            if (!lead.subject) lead.subject = appt.title || "";
            // Contact details the person gave while booking with this lawyer.
            if (appt.client_name && !lead.name) lead.name = appt.client_name;
            if (appt.client_email) lead.email = appt.client_email;
            if (appt.client_phone) lead.phone = appt.client_phone;
            lead.last_contact_at = latest(lead.last_contact_at, appt.created_at || appt.start_at);
            if (appt.status === "scheduled" && new Date(appt.end_at) >= now && !lead.next_appointment_at) {
                lead.next_appointment_at = appt.start_at;
            }
        });

        const ids = [...leads.keys()];
        if (ids.length > 0) {
            const users = await User.find({ userId: { $in: ids } }).select("userId name").lean();
            users.forEach((u) => { const lead = leads.get(u.userId); if (lead && u.name) lead.name = u.name; });
        }

        const list = [...leads.values()].sort((a, b) => new Date(b.last_contact_at || 0) - new Date(a.last_contact_at || 0));
        return res.status(200).json({ status_code: 200, leads: list });
    } catch (error) {
        return sendError(res, 500, "Unable to load leads");
    }
};

/** Appointments, manual blocks and dated case activities of the lawyer between from and to. */
async function collectEvents(taskerId, from, to, includeActivities) {
    const [appointments, blocks, cases] = await Promise.all([
        Appointment.find({ tasker_id: taskerId, start_at: { $lte: to }, end_at: { $gte: from } }).sort({ start_at: 1 }).lean(),
        CalendarBlock.find({ tasker_id: taskerId, source: "manual", start_at: { $lte: to }, end_at: { $gte: from } }).lean(),
        includeActivities
            ? Case.find({
                $or: [{ tasker_id: taskerId }, { assigned_tasker_ids: taskerId }],
                "activities.date": { $gte: from, $lte: to },
            }).lean()
            : Promise.resolve([]),
    ]);

    const events = [];
    appointments.forEach((appt) => {
        events.push({
            event_id: `a_${appt._id}`,
            kind: "appointment",
            title: appt.title || "Consulta",
            client_name: appt.client_name || "",
            start_at: appt.start_at,
            end_at: appt.end_at,
            all_day: false,
            status: appt.status,
            type: appt.type,
            location: appt.location || null,
            link: appt.link || null,
            case_id: appt.case_id || null,
            appointment_id: String(appt._id),
        });
    });
    blocks.forEach((block) => {
        events.push({
            event_id: `b_${block._id}`,
            kind: "block",
            title: block.reason || "Bloqueado",
            client_name: "",
            start_at: block.start_at,
            end_at: block.end_at,
            all_day: false,
            status: "scheduled",
        });
    });
    cases.forEach((cas) => {
        (cas.activities || []).forEach((activity) => {
            const date = toDate(activity.date);
            if (!date || date < from || date > to) return;
            events.push({
                event_id: `t_${cas._id}_${activity._id}`,
                kind: "case_activity",
                title: activity.description || "Actividad del caso",
                client_name: cas.client_name || "",
                start_at: date,
                end_at: new Date(date.getTime() + 60 * 60 * 1000),
                all_day: true,
                status: activity.status,
                case_id: String(cas._id),
                case_reference: cas.reference_id || "",
            });
        });
    });
    events.sort((a, b) => new Date(a.start_at) - new Date(b.start_at));
    return events;
}

exports.calendar = async function (req, res) {
    const taskerId = lawyerId(req, res);
    if (!taskerId) return;
    try {
        const now = Date.now();
        const from = toDate(req.query && req.query.from) || new Date(now - 7 * DAY_MS);
        const to = toDate(req.query && req.query.to) || new Date(now + 60 * DAY_MS);
        if (from > to) return sendError(res, 400, "Invalid date range");
        if (to - from > MAX_RANGE_DAYS * DAY_MS) return sendError(res, 400, "Date range is too long");
        const events = await collectEvents(taskerId, from, to, true);
        return res.status(200).json({ status_code: 200, from, to, events });
    } catch (error) {
        return sendError(res, 500, "Unable to load calendar");
    }
};

// ---- Calendar feed (Google Calendar, Apple Calendar, Outlook: "subscribe from URL") ----

function hashToken(token) {
    return crypto.createHash("sha256").update(token).digest("hex");
}

function feedUrls(req, token) {
    const base = (process.env.BASE_URL || `${req.protocol}://${req.get("host")}`).replace(/\/+$/, "");
    const httpsUrl = `${base}/web/api/v1/crm/calendar/feed/${token}.ics`;
    const webcalUrl = httpsUrl.replace(/^https?:\/\//, "webcal://");
    return {
        feed_url: httpsUrl,
        webcal_url: webcalUrl,
        google_calendar_url: `https://calendar.google.com/calendar/r?cid=${encodeURIComponent(webcalUrl)}`,
    };
}

exports.feedStatus = async function (req, res) {
    const taskerId = lawyerId(req, res);
    if (!taskerId) return;
    try {
        const user = await User.findOne({ userId: taskerId }).select("calendarFeedTokenHash calendarFeedCreatedAt").lean();
        return res.status(200).json({
            status_code: 200,
            enabled: Boolean(user && user.calendarFeedTokenHash),
            created_at: (user && user.calendarFeedCreatedAt) || null,
        });
    } catch (error) {
        return sendError(res, 500, "Unable to load calendar feed");
    }
};

/** Creates a new secret feed URL. Any previous URL stops working. The URL is only returned here. */
exports.createFeed = async function (req, res) {
    const taskerId = lawyerId(req, res);
    if (!taskerId) return;
    try {
        const token = crypto.randomBytes(32).toString("hex");
        const createdAt = new Date();
        await User.updateOne(
            { userId: taskerId },
            { $set: { calendarFeedTokenHash: hashToken(token), calendarFeedCreatedAt: createdAt } }
        );
        return res.status(200).json(Object.assign({ status_code: 200, enabled: true, created_at: createdAt }, feedUrls(req, token)));
    } catch (error) {
        return sendError(res, 500, "Unable to create calendar feed");
    }
};

exports.deleteFeed = async function (req, res) {
    const taskerId = lawyerId(req, res);
    if (!taskerId) return;
    try {
        await User.updateOne({ userId: taskerId }, { $unset: { calendarFeedTokenHash: 1, calendarFeedCreatedAt: 1 } });
        return res.status(200).json({ status_code: 200, enabled: false });
    } catch (error) {
        return sendError(res, 500, "Unable to disable calendar feed");
    }
};

function icsDate(date) {
    return new Date(date).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
}

function icsText(value) {
    return String(value || "")
        .replace(/\\/g, "\\\\")
        .replace(/;/g, "\\;")
        .replace(/,/g, "\\,")
        .replace(/\r?\n/g, "\\n");
}

/** Folds lines longer than 75 octets (RFC 5545 §3.1). */
function icsFold(line) {
    const out = [];
    let rest = line;
    while (Buffer.byteLength(rest, "utf8") > 75) {
        let cut = 75;
        while (Buffer.byteLength(rest.slice(0, cut), "utf8") > 75) cut -= 1;
        out.push(rest.slice(0, cut));
        rest = " " + rest.slice(cut);
    }
    out.push(rest);
    return out.join("\r\n");
}

function buildIcs(events, now) {
    const lines = [
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        "PRODID:-//LexOne//CRM Calendar//ES",
        "CALSCALE:GREGORIAN",
        "METHOD:PUBLISH",
        "X-WR-CALNAME:LexOne",
        "REFRESH-INTERVAL;VALUE=DURATION:PT1H",
        "X-PUBLISHED-TTL:PT1H",
    ];
    events.forEach((event) => {
        if (event.status === "cancelled") return;
        const summary = event.kind === "block"
            ? `LexOne: ${event.title}`
            : event.client_name ? `${event.title} – ${event.client_name}` : event.title;
        const description = [
            event.type ? `Tipo: ${event.type === "online" ? "En línea" : "Presencial"}` : "",
            event.link ? `Enlace: ${event.link}` : "",
        ].filter(Boolean).join("\n");
        lines.push("BEGIN:VEVENT");
        lines.push(`UID:${event.event_id}@lexone`);
        lines.push(`DTSTAMP:${icsDate(now)}`);
        lines.push(`DTSTART:${icsDate(event.start_at)}`);
        lines.push(`DTEND:${icsDate(event.end_at)}`);
        lines.push(`SUMMARY:${icsText(summary)}`);
        if (description) lines.push(`DESCRIPTION:${icsText(description)}`);
        if (event.location) lines.push(`LOCATION:${icsText(event.location)}`);
        if (event.link) lines.push(`URL:${icsText(event.link)}`);
        lines.push(`STATUS:${event.kind === "block" ? "TENTATIVE" : "CONFIRMED"}`);
        lines.push("END:VEVENT");
    });
    lines.push("END:VCALENDAR");
    return lines.map(icsFold).join("\r\n") + "\r\n";
}

/** Public: calendar apps fetch this without a session. The secret token in the URL is the credential. */
exports.feed = async function (req, res) {
    try {
        const token = String(req.params.token || "");
        if (!/^[a-f0-9]{64}$/.test(token)) return res.status(404).send("Not found");
        const user = await User.findOne({ calendarFeedTokenHash: hashToken(token), role: "tasker" }).select("userId status").lean();
        if (!user || user.status === 0 || user.status === 2) return res.status(404).send("Not found");
        const now = new Date();
        const events = await collectEvents(
            user.userId,
            new Date(now.getTime() - FEED_PAST_DAYS * DAY_MS),
            new Date(now.getTime() + FEED_FUTURE_DAYS * DAY_MS),
            false
        );
        res.set("Content-Type", "text/calendar; charset=utf-8");
        res.set("Cache-Control", "private, max-age=300");
        return res.status(200).send(buildIcs(events, now));
    } catch (error) {
        return res.status(500).send("Unable to build calendar");
    }
};

exports._buildIcs = buildIcs;
