/**
 * One-time migration: encrypt PII fields on all existing Client documents.
 * Run once after deploying the encryption changes:
 *   FIELD_ENCRYPTION_KEY=<key> FIELD_HMAC_KEY=<key> node scripts/encryptClients.js
 */
require('dotenv').config({ path: require('path').join(__dirname, '../.env') });
const mongoose = require('mongoose');
const Client = require('../src/models/clientModel');
const { encrypt } = require('../src/utils/fieldEncrypt');

const PII = ['email', 'phone', 'address', 'notes'];

async function run() {
    await mongoose.connect(process.env.MONGO_URL, { useNewUrlParser: true, useUnifiedTopology: true });
    console.log('Connected to MongoDB');

    const cursor = Client.find({ fields_encrypted: { $ne: true } }).cursor();
    let total = 0;
    let errors = 0;

    for await (const client of cursor) {
        try {
            const update = { fields_encrypted: true };
            PII.forEach(f => { update[f] = encrypt(client[f] || ''); });
            await Client.updateOne({ _id: client._id }, { $set: update });
            total++;
            if (total % 100 === 0) console.log(`  encrypted ${total} clients...`);
        } catch (err) {
            console.error(`  failed client ${client._id}:`, err.message);
            errors++;
        }
    }

    console.log(`Done. Encrypted: ${total}, Errors: ${errors}`);
    await mongoose.disconnect();
}

run().catch(err => { console.error(err); process.exit(1); });
