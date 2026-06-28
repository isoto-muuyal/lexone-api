// Seeds real MongoDB documents backing the demo.lawyer@lexone.local mock-auth
// session, so the Cases/Clients UI has real data to read/write via the actual
// API instead of frontend-only mock arrays.
// Run with: node scripts/seedDemoCases.js (from node_api/)
require('dotenv').config();
const mongoose = require('mongoose');
const User = require('../src/models/userModel');
const Client = require('../src/models/clientModel');
const Case = require('../src/models/caseModel');

const DEMO_LAWYER_ID = 'mock-lawyer-001';
const DEMO_COLLEAGUE_ID = 'mock-lawyer-002';
const DEMO_DESPACHO_ID = 'demo-despacho-001';

async function upsertUser(fields) {
    const existing = await User.findOne({ userId: fields.userId });
    if (existing) return existing;
    return User.create(fields);
}

async function run() {
    await mongoose.connect(process.env.MONGODB_URI, { useNewUrlParser: true, useUnifiedTopology: true });

    const lawyer = await upsertUser({
        userId: DEMO_LAWYER_ID,
        name: 'Demo Lawyer',
        email: 'demo.lawyer@lexone.local',
        role: 'tasker',
        devicePlatform: 'web',
        deviceToken: 'mock-device-token',
        deviceMode: 0,
        status: 1,
        location: 'Ciudad de Mexico',
        about: 'Perfil de abogado de demostracion para desarrollo local.',
        despachoId: DEMO_DESPACHO_ID,
    });

    const colleague = await upsertUser({
        userId: DEMO_COLLEAGUE_ID,
        name: 'Ana Martinez',
        email: 'demo.colleague@lexone.local',
        role: 'tasker',
        devicePlatform: 'web',
        deviceToken: 'mock-colleague-device-token',
        deviceMode: 0,
        status: 1,
        location: 'Ciudad de Mexico',
        about: 'Abogada colega de demostracion (misma firma).',
        despachoId: DEMO_DESPACHO_ID,
    });

    const existingClients = await Client.find({ tasker_id: DEMO_LAWYER_ID });
    let clients = existingClients;
    if (existingClients.length === 0) {
        clients = await Client.insertMany([
            {
                tasker_id: DEMO_LAWYER_ID,
                name: 'Carlos Fernandez',
                email: 'carlos.fernandez@example.com',
                phone: '5551234567',
                address: 'Av. Reforma 123, CDMX',
            },
            {
                tasker_id: DEMO_LAWYER_ID,
                name: 'Maria Lopez',
                email: 'maria.lopez@example.com',
                phone: '5557654321',
                address: 'Calle Juarez 45, Guadalajara',
            },
        ]);
    }

    const existingCases = await Case.find({ tasker_id: DEMO_LAWYER_ID });
    if (existingCases.length === 0) {
        await Case.insertMany([
            {
                tasker_id: DEMO_LAWYER_ID,
                assigned_tasker_ids: [DEMO_LAWYER_ID],
                client_id: String(clients[0]._id),
                client_name: clients[0].name,
                reference_id: 'CASO-2026-001',
                description: 'Contrato de compraventa de inmueble en proceso de revision.',
                status: 'started',
            },
            {
                tasker_id: DEMO_LAWYER_ID,
                assigned_tasker_ids: [DEMO_LAWYER_ID, DEMO_COLLEAGUE_ID],
                client_id: String(clients[1]._id),
                client_name: clients[1].name,
                reference_id: 'CASO-2026-002',
                description: 'Demanda civil por incumplimiento de contrato de arrendamiento.',
                status: 'accepted',
            },
        ]);
    }

    console.log('Seed complete:');
    console.log(`  lawyer userId=${lawyer.userId}`);
    console.log(`  colleague userId=${colleague.userId} (despachoId=${colleague.despachoId})`);
    console.log(`  clients: ${clients.length}`);
    console.log(`  cases: ${(await Case.countDocuments({ tasker_id: DEMO_LAWYER_ID }))}`);

    await mongoose.disconnect();
}

run().catch((err) => {
    console.error(err);
    process.exit(1);
});
