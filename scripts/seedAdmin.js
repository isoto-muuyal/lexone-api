// Seeds a single admin User doc so the new admin panel has a login.
// Admin accounts are not self-serve (no public signup endpoint) — this
// script is the only way to create one.
// Run with: node scripts/seedAdmin.js (from node_api/)
require('dotenv').config();
const mongoose = require('mongoose');
const User = require('../src/models/userModel');

const ADMIN_ID = 'demo-admin-001';
const ADMIN_EMAIL = 'demo.admin@lexone.local';
const ADMIN_PASSWORD = 'LexOneAdmin123!';

async function run() {
    await mongoose.connect(process.env.MONGODB_URI, { useNewUrlParser: true, useUnifiedTopology: true });

    const existing = await User.findOne({ userId: ADMIN_ID });
    if (existing) {
        console.log(`Admin already exists: ${ADMIN_EMAIL}`);
        await mongoose.disconnect();
        return;
    }

    await User.create({
        userId: ADMIN_ID,
        name: 'Demo Admin',
        email: ADMIN_EMAIL,
        password: ADMIN_PASSWORD,
        role: 'admin',
        devicePlatform: 'web',
        deviceMode: 0,
        status: 1,
    });

    console.log('Admin seeded:');
    console.log(`  email=${ADMIN_EMAIL}`);
    console.log(`  password=${ADMIN_PASSWORD}`);

    await mongoose.disconnect();
}

run().catch((err) => {
    console.error(err);
    process.exit(1);
});
