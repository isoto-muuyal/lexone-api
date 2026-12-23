const mongoose = require("mongoose");
const Schema = mongoose.Schema;
const bcrypt = require('bcrypt');

// Verified cédula profesional (SEP). Set only after a successful POST /cedula/verify.
const cedulaSchema = new Schema({
    numero: { type: String, required: true },
    nombre: { type: String, default: "" },
    primerApellido: { type: String, default: "" },
    segundoApellido: { type: String, default: "" },
    profesion: { type: String, default: "" },
    institucion: { type: String, default: "" },
    anioRegistro: { type: Number, required: false },
    tipo: { type: String, default: "" },
    fuente: { type: String, default: "" },
    consultadoEn: { type: Date, required: false }, // when SEP was queried
    verifiedAt: { type: Date, default: Date.now },
    documentKey: { type: String, required: false }, // private S3 key of the uploaded PDF
    documentName: { type: String, required: false },
}, { _id: false });

let userSchema = new Schema({
    userId: { type: String, required: true, unique: true },
    name: { type: String, minlength: 3, maxlength: 40, required: true },
    frenchName: { type: String, minlength: 3, maxlength: 40, required: false },
    arabicName: { type: String, minlength: 3, maxlength: 40, required: false },
    email: { type: String, lowercase: true, trim: true, unique: true, required: true },
    password: { type: String, minlength: 6, maxlength: 255, trim: true, required: false },
    mustChangePassword: { type: Boolean, default: false }, // admin-issued one-time password must be replaced after login
    temporaryPasswordUsed: { type: Boolean, default: false },
    pin: { type: String, minlength: 4, maxlength: 255, trim: true, required: false }, // despacho/despacho-lawyer auth, hashed like password
    mobile: { type: String, minlength: 6, maxlength: 15, trim: true, required: false },
    role: { type: String, required: true, enum: ['user', 'tasker', 'despacho', 'admin'] },
    location: { type: String, trim: true, required: false },
    contactName: { type: String, required: false }, // despacho contact name
    officeAddress: { type: String, required: false }, // despacho office address
    despachoId: { type: String, required: false, index: true }, // set on tasker docs added by a despacho
    maxSeats: { type: Number, required: false, default: 10 }, // despacho lawyer seat cap
    memberType: { type: String, required: false, enum: ['lawyer', 'staff'] }, // despacho members: lawyer (needs cédula) or staff
    cedula: { type: cedulaSchema, required: false }, // lawyers: verified cédula profesional
    areasOfExpertise: { type: [String], default: [] }, // tasker (lawyer) field
    categoryIds: { type: [{ type: Schema.Types.ObjectId, ref: 'Categories' }], default: [] }, // tasker: real category refs for AI agent matching
    tags: { type: [String], default: [] }, // tasker: free-form search keywords for AI agent matching
    weekly_windows: { type: [{ day_of_week: Number, start_time: String, end_time: String }], default: [] }, // tasker availability blocks per day
    credentialDocuments: { type: [{
        type: { type: String, default: "" },
        file_name: { type: String, required: true },
        file_url: { type: String, required: true },
        date: { type: Date, default: Date.now },
    }], default: [] },
    image: { type: String, maxlength: 30, required: false, },
    about: { type: String, required: false, default: "" }, // tasker bio
    serviceIds: { type: Array, default: [] },
    status: { type: Number, required: false, default: 1 }, // 1 = active, 0 = frozen (admin), 2 = deleted (admin)
    plan: { type: String, required: false, enum: ['trial', 'basic', 'pro'], default: 'trial' }, // tasker subscription plan
    trialEndsAt: { type: Date, required: false }, // tasker: end of 1-month free trial
    planUpdatedAt: { type: Date, required: false },
    onride: { type: Number, required: false, default: 0 },
    availability: { type: Number, required: false, default: 1 },
    onlineStatus: { type: Number, required: false, default: 0 },
    verified: { type: Number, required: false, default: 0 }, // tasker's verification status
    reports: { type: Number, required: false, default: 0 },
    deviceToken: { type: String, trim: true, required: false },
    deviceMode: { type: Number, required: true, enum: [0, 1, 2], default: 0 },
    rating: { type: String, required: false, default: "0" }, // tasker's rating
    tasksCompleted: { type: String, required: false, default: "0" }, // tasker's completed tasks
    reviews: { type: String, required: false, default: "0" }, // tasker's reviews
    deviceActive: { type: Number, required: true, enum: [0, 1], default: 1 },
    chatNotification: { type: String, required: false, enum: ['true', 'false'], default: "true" },
    bookingNotification: { type: String, required: false, enum: ['true', 'false'], default: "true" },
    bookingEmail: { type: String, required: false, enum: ['true', 'false'], default: "true" },
    paymentEmail: { type: String, required: false, enum: ['true', 'false'], default: "true" },
    devicePlatform: { type: String, required: true, enum: ['android', 'iOS', 'web'] },
    facebookId: { type: String, required: false },
    googleId: { type: String, required: false },
    appleId: { type: String, required: false },
    stripePrivateKey: { type: String, required: false, },
    stripePublicKey: { type: String, required: false, },
    stripeCustomerId: { type: String, required: false, },
    accountId: { type: String, required: false, },
    languageType:{ type: String, required: false, },
    lat: { type: String, required: false },
    lon: { type: String, required: false },
    loc: { type: Array, default: [] },
    cancelled_by: { type: String, required: false },
    lastActive: { type: Date, required: false, default: Date.now() },
    lastBookedOn: { type: Date, required: false, default: Date.now() },
    calendarFeedTokenHash: { type: String, required: false, index: { sparse: true } }, // tasker: SHA-256 of the CRM calendar feed token
    calendarFeedCreatedAt: { type: Date, required: false },
}, { timestamps: true });

// One account per cédula. Also created by scripts/migrations/20261203_cedulaVerification.js.
userSchema.index(
    { "cedula.numero": 1 },
    { unique: true, partialFilterExpression: { "cedula.numero": { $exists: true } }, name: "cedula_numero_unique" }
);

// password / pin hash
userSchema.pre('save', async function (next) {
    try {
        if (this.isModified("password") || this.isNew) {
            if (this.password) {
                const salt = await bcrypt.genSalt(10);
                const hashedPassword = await bcrypt.hash(this.password, salt);
                this.password = hashedPassword;
            }
        }
        if (this.isModified("pin") || this.isNew) {
            if (this.pin) {
                const salt = await bcrypt.genSalt(10);
                const hashedPin = await bcrypt.hash(this.pin, salt);
                this.pin = hashedPin;
            }
        }
        next()
    } catch (error) {
        next(error)
    }
});


// exports model
module.exports = mongoose.model("Users", userSchema);

// password validation
module.exports.isValidPassword = async function (currentPassword, dbPassword) {
    try {
        if(dbPassword){
          return await bcrypt.compare(currentPassword, dbPassword);
        }
    } catch (error) {
        throw error
    }
};

// pin validation
module.exports.isValidPin = async function (currentPin, dbPin) {
    try {
        if (dbPin) {
            return await bcrypt.compare(currentPin, dbPin);
        }
    } catch (error) {
        throw error
    }
};

// password validation
module.exports.SamePassword = async function (oldPassword, newPassword) {
    try {
        return await bcrypt.compare(currentPassword, dbPassword);
    } catch (error) {
        throw error
    }
};

