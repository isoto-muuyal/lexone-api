const User = require("../../models/userModel");
const Category = require("../../models/categoryModel");

const GEMINI_URL = (model) => `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${process.env.GEMINI_KEY}`;

const PLAN_RANK = { pro: 3, basic: 2, trial: 1 };

const INTENT_SCHEMA = {
    type: "OBJECT",
    properties: {
        needs_clarification: { type: "BOOLEAN" },
        clarifying_question: { type: "STRING" },
        category_names: { type: "ARRAY", items: { type: "STRING" } },
        tags: { type: "ARRAY", items: { type: "STRING" } },
    },
    required: ["needs_clarification", "category_names", "tags"],
};

async function callGemini({ systemInstruction, history, message, responseSchema }) {
    const model = process.env.GEMINI_MODEL || "gemini-2.0-flash";
    const contents = [
        ...(history || []).map((turn) => ({ role: turn.role === "model" ? "model" : "user", parts: [{ text: turn.text }] })),
        { role: "user", parts: [{ text: message }] },
    ];

    const body = {
        contents,
        systemInstruction: { parts: [{ text: systemInstruction }] },
        generationConfig: responseSchema
            ? { responseMimeType: "application/json", responseSchema }
            : {},
    };

    const response = await fetch(GEMINI_URL(model), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
    });

    if (!response.ok) {
        throw new Error(`Gemini error ${response.status}: ${await response.text()}`);
    }

    const data = await response.json();
    const text = data && data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts && data.candidates[0].content.parts[0] && data.candidates[0].content.parts[0].text;
    if (!text) {
        throw new Error("Gemini response missing text");
    }
    return text;
}

function escapeRegex(s) {
    return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function resolveCategoryIds(categoryNames, categories) {
    const normalize = (s) => (s || "").toLowerCase().trim();
    const wanted = (categoryNames || []).map(normalize);
    return categories
        .filter((cat) => {
            const names = [cat.name, cat.frenchName, cat.arabicName].filter(Boolean).map(normalize);
            return names.some((n) => wanted.some((w) => n === w || n.includes(w) || w.includes(n)));
        })
        .map((cat) => cat._id);
}

async function findRankedLawyers({ categoryIds, tags, userLocation }) {
    const orConditions = [];
    if (categoryIds.length > 0) orConditions.push({ categoryIds: { $in: categoryIds } });
    if (tags.length > 0) orConditions.push({ tags: { $in: tags.map((t) => t.toLowerCase()) } });

    const match = { role: "tasker", status: 1 };
    if (orConditions.length > 0) match.$or = orConditions;

    // City match is a soft ranking boost, not a hard filter — with few lawyers
    // per city, excluding non-matching ones outright would often return nothing.
    const cityRegex = userLocation ? new RegExp(escapeRegex(userLocation), "i") : null;
    const locationMatchField = {
        locationMatch: cityRegex ? { $cond: [{ $regexMatch: { input: { $ifNull: ["$location", ""] }, regex: cityRegex } }, 1, 0] } : { $literal: 0 },
    };

    const pipeline = [
        { $match: match },
        {
            $lookup: {
                from: "cases",
                let: { userId: "$userId" },
                pipeline: [
                    { $match: { $expr: { $and: [{ $eq: ["$tasker_id", "$$userId"] }, { $ne: ["$status", "started"] }] } } },
                    { $count: "count" },
                ],
                as: "caseStats",
            },
        },
        {
            $addFields: {
                caseCount: { $ifNull: [{ $arrayElemAt: ["$caseStats.count", 0] }, 0] },
                planRank: { $switch: { branches: [{ case: { $eq: ["$plan", "pro"] }, then: 3 }, { case: { $eq: ["$plan", "basic"] }, then: 2 }], default: 1 } },
                experience: { $size: { $ifNull: ["$credentialDocuments", []] } },
                ratingNum: { $convert: { input: "$rating", to: "double", onError: 0, onNull: 0 } },
                ...locationMatchField,
            },
        },
        { $sort: { planRank: -1, locationMatch: -1, experience: -1, ratingNum: -1, caseCount: -1 } },
        { $limit: 5 },
        { $project: { userId: 1, name: 1, about: 1, rating: 1, location: 1, image: 1, plan: 1 } },
    ];

    let lawyers = await User.aggregate(pipeline);

    if (lawyers.length === 0) {
        // Fallback: no category/tag match — surface top-rated active taskers overall
        lawyers = await User.aggregate([
            { $match: { role: "tasker", status: 1 } },
            {
                $addFields: {
                    planRank: { $switch: { branches: [{ case: { $eq: ["$plan", "pro"] }, then: 3 }, { case: { $eq: ["$plan", "basic"] }, then: 2 }], default: 1 } },
                    ratingNum: { $convert: { input: "$rating", to: "double", onError: 0, onNull: 0 } },
                    ...locationMatchField,
                },
            },
            { $sort: { planRank: -1, locationMatch: -1, ratingNum: -1 } },
            { $limit: 5 },
            { $project: { userId: 1, name: 1, about: 1, rating: 1, location: 1, image: 1, plan: 1 } },
        ]);
    }

    return lawyers;
}

function formatLawyers(lawyers) {
    return lawyers.map((l) => ({
        user_id: l.userId,
        name: l.name,
        about: l.about || "",
        rating: l.rating || "0",
        location: l.location || "",
        user_image: l.image || "",
        plan: l.plan || "trial",
    }));
}

exports.chat = async function (req, res) {
    try {
        const message = (req.body.message || "").trim();
        const history = Array.isArray(req.body.history) ? req.body.history : [];
        const userLocation = (req.body.location || "").trim();

        if (!message) {
            return res.status(200).json({ status_code: 400, message: res.__("Invalid Params") });
        }

        const categories = await Category.find({ status: 1 }).select("name frenchName arabicName").lean();
        const categoryList = categories.map((c) => c.name).join(", ");

        const intentSystemPrompt = `Eres un asistente conversacional en español que ayuda a personas a encontrar el abogado adecuado en la plataforma LexOne.
Categorías legales disponibles: ${categoryList}.
Analiza el mensaje del usuario (y el historial de la conversación) y responde ÚNICAMENTE con un objeto JSON que siga el esquema dado.
Si la necesidad legal del usuario no es clara o es demasiado genérica (por ejemplo "necesito un abogado"), pon needs_clarification en true y haz UNA pregunta corta y concreta en español en clarifying_question para entender mejor su caso.
Si la necesidad es clara, pon needs_clarification en false, deja clarifying_question vacío, y en category_names incluye solo nombres que existan EXACTAMENTE en la lista de categorías disponibles que mejor apliquen. En tags incluye palabras clave relevantes en español extraídas del mensaje del usuario.`;

        let intent;
        try {
            const intentText = await callGemini({
                systemInstruction: intentSystemPrompt,
                history,
                message,
                responseSchema: INTENT_SCHEMA,
            });
            intent = JSON.parse(intentText);
        } catch (err) {
            console.log("Gemini intent extraction failed:", err.message);
            return res.status(200).json({
                status_code: 200,
                type: "question",
                reply: "Disculpa, no pude procesar tu mensaje en este momento. ¿Podrías intentarlo de nuevo?",
            });
        }

        if (intent.needs_clarification) {
            return res.status(200).json({
                status_code: 200,
                type: "question",
                reply: intent.clarifying_question || "¿Podrías contarme un poco más sobre tu situación legal?",
            });
        }

        const categoryIds = resolveCategoryIds(intent.category_names, categories);
        const tags = intent.tags || [];
        const lawyers = await findRankedLawyers({ categoryIds, tags, userLocation });
        const formatted = formatLawyers(lawyers);

        let reply;
        try {
            const summarySystemPrompt = `Eres un asistente conversacional en español para LexOne. A continuación tienes una lista de abogados encontrados en la base de datos (formato JSON). Escribe un mensaje breve y amable en español presentando estos resultados al usuario.
Reglas estrictas: SOLO puedes mencionar abogados que aparecen en la lista proporcionada. No inventes nombres, especialidades ni datos que no estén en la lista. Si la lista está vacía, dilo con honestidad.
Lista de abogados: ${JSON.stringify(formatted)}`;
            reply = await callGemini({
                systemInstruction: summarySystemPrompt,
                history,
                message,
                responseSchema: null,
            });
        } catch (err) {
            console.log("Gemini summary generation failed:", err.message);
            reply = formatted.length > 0
                ? `Encontré ${formatted.length} abogado(s) que podrían ayudarte con tu situación.`
                : "No encontré abogados disponibles en este momento para tu situación específica.";
        }

        return res.status(200).json({ status_code: 200, type: "results", reply, lawyers: formatted });
    } catch (err) {
        console.log(err);
        return res.status(200).json({ status_code: 500, message: res.__("Something went wrong") });
    }
};
