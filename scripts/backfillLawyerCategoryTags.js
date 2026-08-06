// One-time migration: derive categoryIds + tags on tasker (lawyer) Users from
// their existing free-text areasOfExpertise, so the "Find Lawyers" AI agent
// has real category refs and keywords to match against.
// Run once after deploying the categoryIds/tags schema change:
//   node scripts/backfillLawyerCategoryTags.js
require('dotenv').config();
const mongoose = require('mongoose');
const User = require('../src/models/userModel');
const Category = require('../src/models/categoryModel');

const normalize = (s) => (s || '').toLowerCase().trim().replace(/[^a-z0-9]+/g, ' ').trim();

function matchCategories(areasOfExpertise, categories) {
    const matched = [];
    for (const area of areasOfExpertise) {
        const normArea = normalize(area);
        if (!normArea) continue;
        for (const cat of categories) {
            const names = [cat.name, cat.frenchName, cat.arabicName].filter(Boolean).map(normalize);
            const isMatch = names.some((n) => n === normArea || n.includes(normArea) || normArea.includes(n));
            if (isMatch) matched.push(cat._id);
        }
    }
    return [...new Set(matched.map((id) => id.toString()))].map((id) => new mongoose.Types.ObjectId(id));
}

async function run() {
    await mongoose.connect(process.env.MONGODB_URI, { useNewUrlParser: true, useUnifiedTopology: true });
    console.log('Connected to MongoDB');

    const categories = await Category.find({}).select('name frenchName arabicName').lean();
    console.log(`Loaded ${categories.length} categories`);

    const cursor = User.find({ role: 'tasker' }).cursor();
    let total = 0;
    let updated = 0;

    for await (const tasker of cursor) {
        total++;
        const areas = tasker.areasOfExpertise || [];
        const categoryIds = matchCategories(areas, categories);
        const tags = [...new Set(areas.map((a) => normalize(a)).filter(Boolean))];

        if (categoryIds.length === 0 && tags.length === 0) continue;

        await User.updateOne({ _id: tasker._id }, { $set: { categoryIds, tags } });
        updated++;
        if (updated % 50 === 0) console.log(`  updated ${updated} taskers...`);
    }

    console.log(`Done. Scanned ${total} taskers, updated ${updated}.`);
    await mongoose.disconnect();
}

run().catch((err) => {
    console.error(err);
    process.exit(1);
});
