// Migration: cédula profesional verification (STORY-040).
// MongoDB has no SQL schema; this script applies the database changes for the feature:
//   1. users.cedula (sub-document) and users.memberType ("lawyer" | "staff") - schema only,
//      no data needed: existing lawyers simply have no cedula until they verify.
//   2. Unique index "cedula_numero_unique" on users.cedula.numero (one account per cédula).
//   3. Backfill memberType = "lawyer" on existing law-office members (they were all lawyers).
//   4. Report lawyers without a verified cédula (they keep working; see CedulaVerification.md).
//
// Idempotent. Run once per database after deploying the API:
//   node scripts/migrations/20261203_cedulaVerification.js            (apply)
//   node scripts/migrations/20261203_cedulaVerification.js --dry-run  (only report)
require('dotenv').config();
const mongoose = require('mongoose');
const User = require('../../src/models/userModel');

const DRY_RUN = process.argv.includes('--dry-run');
const INDEX_NAME = 'cedula_numero_unique';

async function run() {
    if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is not set');
    await mongoose.connect(process.env.MONGODB_URI, { useNewUrlParser: true, useUnifiedTopology: true });
    console.log(`Connected to MongoDB${DRY_RUN ? ' (dry run)' : ''}`);
    const users = User.collection;

    // 1. duplicates would make the unique index fail
    const duplicates = await users.aggregate([
        { $match: { 'cedula.numero': { $exists: true } } },
        { $group: { _id: '$cedula.numero', count: { $sum: 1 }, userIds: { $push: '$userId' } } },
        { $match: { count: { $gt: 1 } } },
    ]).toArray();
    if (duplicates.length) {
        console.log('Duplicate cédulas, fix them before creating the index:', JSON.stringify(duplicates));
        throw new Error('duplicate cedula.numero values');
    }

    // 2. unique partial index
    const indexes = await users.indexes();
    if (indexes.some((i) => i.name === INDEX_NAME)) {
        console.log(`Index ${INDEX_NAME} already exists`);
    } else if (DRY_RUN) {
        console.log(`Would create index ${INDEX_NAME}`);
    } else {
        await users.createIndex(
            { 'cedula.numero': 1 },
            { unique: true, partialFilterExpression: { 'cedula.numero': { $exists: true } }, name: INDEX_NAME }
        );
        console.log(`Created index ${INDEX_NAME}`);
    }

    // 3. existing office members are lawyers
    const memberFilter = { role: 'tasker', despachoId: { $exists: true, $ne: null }, memberType: { $exists: false } };
    const members = await users.countDocuments(memberFilter);
    if (DRY_RUN) {
        console.log(`Would set memberType="lawyer" on ${members} law-office members`);
    } else {
        const result = await users.updateMany(memberFilter, { $set: { memberType: 'lawyer' } });
        console.log(`Set memberType="lawyer" on ${result.modifiedCount} law-office members`);
    }

    // 4. report
    const unverified = await users.countDocuments({
        role: 'tasker',
        status: { $ne: 2 },
        memberType: { $ne: 'staff' },
        'cedula.numero': { $exists: false },
    });
    console.log(`Lawyers without a verified cédula: ${unverified}`);

    await mongoose.disconnect();
}

run().catch(async (error) => {
    console.error('Migration failed:', error.message);
    try { await mongoose.disconnect(); } catch (disconnectError) { console.error(disconnectError.message); }
    process.exit(1);
});
