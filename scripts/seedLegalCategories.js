// Seeds standard legal practice area categories into MongoDB.
// These populate the Category and Subcategory collections used across the app.
// Run with: node scripts/seedLegalCategories.js  (from node_api/)
require('dotenv').config();
const mongoose = require('mongoose');
const Category = require('../src/models/categoryModel');
const Subcategory = require('../src/models/subcategoryModel');

const CATEGORIES = [
    {
        name: 'Family Law',
        frenchName: 'Droit de la famille',
        arabicName: 'قانون الأسرة',
        type: 'professional',
        about: 'Legal matters related to family relationships, marriage, and children.',
        aboutFrench: 'Questions juridiques liées aux relations familiales, au mariage et aux enfants.',
        subcategories: [
            { name: 'Divorce & Separation', frenchName: 'Divorce et séparation' },
            { name: 'Child Custody & Support', frenchName: 'Garde et pension alimentaire' },
            { name: 'Adoption', frenchName: 'Adoption' },
            { name: 'Prenuptial Agreements', frenchName: 'Contrats prénuptiaux' },
            { name: 'Domestic Violence', frenchName: 'Violence domestique' },
        ],
    },
    {
        name: 'Criminal Law',
        frenchName: 'Droit pénal',
        arabicName: 'القانون الجنائي',
        type: 'professional',
        about: 'Defense and prosecution of individuals accused of criminal conduct.',
        aboutFrench: 'Défense et poursuite des personnes accusées de conduite criminelle.',
        subcategories: [
            { name: 'DUI / DWI Defense', frenchName: 'Défense DUI / conduite en état ivresse' },
            { name: 'Drug Offenses', frenchName: 'Infractions liées aux drogues' },
            { name: 'Assault & Battery', frenchName: 'Agression et voies de fait' },
            { name: 'White Collar Crime', frenchName: 'Criminalité en col blanc' },
            { name: 'Juvenile Defense', frenchName: 'Défense juvénile' },
        ],
    },
    {
        name: 'Immigration Law',
        frenchName: 'Droit de l\'immigration',
        arabicName: 'قانون الهجرة',
        type: 'professional',
        about: 'Visas, residency, citizenship, asylum, and deportation matters.',
        aboutFrench: 'Visas, résidence, citoyenneté, asile et questions d\'expulsion.',
        subcategories: [
            { name: 'Visa Applications', frenchName: 'Demandes de visa' },
            { name: 'Green Card / Residency', frenchName: 'Carte verte / résidence permanente' },
            { name: 'Citizenship & Naturalization', frenchName: 'Citoyenneté et naturalisation' },
            { name: 'Asylum & Refugee Status', frenchName: 'Asile et statut de réfugié' },
            { name: 'Deportation Defense', frenchName: 'Défense contre l\'expulsion' },
        ],
    },
    {
        name: 'Corporate & Business Law',
        frenchName: 'Droit des affaires',
        arabicName: 'قانون الأعمال',
        type: 'professional',
        about: 'Legal support for businesses, contracts, and corporate governance.',
        aboutFrench: 'Soutien juridique pour les entreprises, les contrats et la gouvernance d\'entreprise.',
        subcategories: [
            { name: 'Business Formation', frenchName: 'Création d\'entreprise' },
            { name: 'Contracts & Agreements', frenchName: 'Contrats et accords' },
            { name: 'Mergers & Acquisitions', frenchName: 'Fusions et acquisitions' },
            { name: 'Corporate Compliance', frenchName: 'Conformité d\'entreprise' },
            { name: 'Partnership Disputes', frenchName: 'Litiges entre associés' },
        ],
    },
    {
        name: 'Real Estate Law',
        frenchName: 'Droit immobilier',
        arabicName: 'قانون العقارات',
        type: 'professional',
        about: 'Buying, selling, leasing, and disputes related to property.',
        aboutFrench: 'Achat, vente, location et litiges liés à la propriété immobilière.',
        subcategories: [
            { name: 'Residential Transactions', frenchName: 'Transactions résidentielles' },
            { name: 'Commercial Real Estate', frenchName: 'Immobilier commercial' },
            { name: 'Landlord & Tenant Disputes', frenchName: 'Litiges propriétaire-locataire' },
            { name: 'Property Title Issues', frenchName: 'Problèmes de titre de propriété' },
            { name: 'Zoning & Land Use', frenchName: 'Zonage et utilisation des terres' },
        ],
    },
    {
        name: 'Employment & Labor Law',
        frenchName: 'Droit du travail',
        arabicName: 'قانون العمل',
        type: 'professional',
        about: 'Workplace rights, discrimination, wrongful termination, and wage disputes.',
        aboutFrench: 'Droits au travail, discrimination, licenciement abusif et litiges salariaux.',
        subcategories: [
            { name: 'Wrongful Termination', frenchName: 'Licenciement abusif' },
            { name: 'Workplace Discrimination', frenchName: 'Discrimination au travail' },
            { name: 'Sexual Harassment', frenchName: 'Harcèlement sexuel' },
            { name: 'Wage & Hour Disputes', frenchName: 'Litiges sur les salaires et les heures' },
            { name: 'Non-Compete Agreements', frenchName: 'Accords de non-concurrence' },
        ],
    },
    {
        name: 'Personal Injury',
        frenchName: 'Préjudice corporel',
        arabicName: 'الإصابة الشخصية',
        type: 'professional',
        about: 'Compensation for injuries caused by the negligence or misconduct of others.',
        aboutFrench: 'Indemnisation des blessures causées par la négligence ou la faute d\'autrui.',
        subcategories: [
            { name: 'Car Accidents', frenchName: 'Accidents de voiture' },
            { name: 'Slip & Fall', frenchName: 'Glissade et chute' },
            { name: 'Medical Malpractice', frenchName: 'Faute médicale' },
            { name: 'Product Liability', frenchName: 'Responsabilité du produit' },
            { name: 'Workers\' Compensation', frenchName: 'Indemnisation des travailleurs' },
        ],
    },
    {
        name: 'Intellectual Property',
        frenchName: 'Propriété intellectuelle',
        arabicName: 'الملكية الفكرية',
        type: 'professional',
        about: 'Protection of creative works, inventions, brands, and trade secrets.',
        aboutFrench: 'Protection des œuvres créatives, des inventions, des marques et des secrets commerciaux.',
        subcategories: [
            { name: 'Patent Applications', frenchName: 'Demandes de brevet' },
            { name: 'Trademark Registration', frenchName: 'Enregistrement de marque' },
            { name: 'Copyright Infringement', frenchName: 'Violation du droit d\'auteur' },
            { name: 'Trade Secrets', frenchName: 'Secrets commerciaux' },
            { name: 'Licensing Agreements', frenchName: 'Accords de licence' },
        ],
    },
    {
        name: 'Estate Planning & Probate',
        frenchName: 'Planification successorale',
        arabicName: 'تخطيط التركات',
        type: 'professional',
        about: 'Wills, trusts, estate administration, and inheritance disputes.',
        aboutFrench: 'Testaments, fiducies, administration de succession et litiges successoraux.',
        subcategories: [
            { name: 'Wills & Trusts', frenchName: 'Testaments et fiducies' },
            { name: 'Probate Administration', frenchName: 'Administration de la succession' },
            { name: 'Power of Attorney', frenchName: 'Procuration' },
            { name: 'Guardianship', frenchName: 'Tutelle' },
            { name: 'Estate Disputes', frenchName: 'Litiges successoraux' },
        ],
    },
    {
        name: 'Bankruptcy & Debt',
        frenchName: 'Faillite et dettes',
        arabicName: 'الإفلاس والديون',
        type: 'professional',
        about: 'Debt relief, Chapter 7/13 filings, and creditor negotiations.',
        aboutFrench: 'Allègement de la dette, dépôts de bilan et négociations avec les créanciers.',
        subcategories: [
            { name: 'Chapter 7 Bankruptcy', frenchName: 'Faillite chapitre 7' },
            { name: 'Chapter 13 Bankruptcy', frenchName: 'Faillite chapitre 13' },
            { name: 'Debt Negotiation', frenchName: 'Négociation de dettes' },
            { name: 'Foreclosure Defense', frenchName: 'Défense contre la saisie' },
        ],
    },
    {
        name: 'Civil Rights & Constitutional Law',
        frenchName: 'Droits civils et droit constitutionnel',
        arabicName: 'الحقوق المدنية والقانون الدستوري',
        type: 'professional',
        about: 'Protecting individual rights against government or institutional violations.',
        aboutFrench: 'Protection des droits individuels contre les violations gouvernementales ou institutionnelles.',
        subcategories: [
            { name: 'Police Misconduct', frenchName: 'Abus policier' },
            { name: 'Free Speech & Expression', frenchName: 'Liberté d\'expression' },
            { name: 'Voting Rights', frenchName: 'Droits de vote' },
            { name: 'Racial & Gender Discrimination', frenchName: 'Discrimination raciale et de genre' },
        ],
    },
    {
        name: 'Tax Law',
        frenchName: 'Droit fiscal',
        arabicName: 'قانون الضرائب',
        type: 'professional',
        about: 'Individual and corporate tax compliance, audits, and disputes with tax authorities.',
        aboutFrench: 'Conformité fiscale des particuliers et des entreprises, audits et litiges avec les autorités fiscales.',
        subcategories: [
            { name: 'Tax Planning', frenchName: 'Planification fiscale' },
            { name: 'IRS / Tax Authority Disputes', frenchName: 'Litiges avec l\'administration fiscale' },
            { name: 'Business Tax Compliance', frenchName: 'Conformité fiscale des entreprises' },
            { name: 'International Tax', frenchName: 'Fiscalité internationale' },
        ],
    },
];

async function run() {
    await mongoose.connect(process.env.MONGODB_URI, { useNewUrlParser: true, useUnifiedTopology: true });
    console.log('Connected to MongoDB');

    let categoriesCreated = 0;
    let subcategoriesCreated = 0;

    for (const catData of CATEGORIES) {
        const { subcategories, ...catFields } = catData;

        let cat = await Category.findOne({ name: catFields.name });
        if (!cat) {
            cat = await Category.create({ ...catFields, status: 1 });
            categoriesCreated++;
            console.log(`Created category: ${cat.name}`);
        } else {
            console.log(`Skipped (exists): ${cat.name}`);
        }

        for (const subData of subcategories) {
            const existing = await Subcategory.findOne({ name: subData.name, parentCategory: cat._id });
            if (!existing) {
                await Subcategory.create({ ...subData, parentCategory: cat._id, status: 1 });
                subcategoriesCreated++;
            }
        }
    }

    console.log(`Done. Created ${categoriesCreated} categories and ${subcategoriesCreated} subcategories.`);
    await mongoose.disconnect();
}

run().catch((err) => {
    console.error(err);
    process.exit(1);
});
