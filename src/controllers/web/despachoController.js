const { v4: uuidv4 } = require('uuid');
const bcrypt = require('bcrypt');

// models
const User = require('../../models/userModel');
const Setting = require('../../models/settingModel');

// auth middleware
const userAuth = require("../../middlewares/auth");

// cédula profesional verification
const cedulaController = require("./cedulaController");

const MEMBER_TYPES = ["lawyer", "staff"];
const seatFilter = (despachoId) => ({ despachoId, role: "tasker", status: { $ne: 2 }, memberType: { $ne: "staff" } });

function isDuplicateCedula(error) {
    return Boolean(error && error.code === 11000 && /cedula/.test(error.message));
}

// Lawyer or staff account under a despacho. Both sign in through the roster with their own PIN;
// only lawyers have a cédula, count as seats and appear in public lawyer search.
function newMember(despachoId, { name, email, pin, memberType, areasOfExpertise, credentialDocuments, cedula, devicePlatform }) {
    return new User({
        userId: uuidv4(),
        name,
        email,
        pin,
        role: "tasker",
        despachoId,
        memberType,
        areasOfExpertise: areasOfExpertise || [],
        credentialDocuments: credentialDocuments || [],
        cedula: cedula || undefined,
        devicePlatform: devicePlatform || "web",
        deviceMode: 0,
        plan: "pro", // legal-office members are Pro by definition, no trial
        planUpdatedAt: new Date(),
    });
}

function memberJson(member) {
    return {
        user_id: member.userId,
        name: member.name,
        email: member.email,
        member_type: member.memberType || "lawyer",
        areas_of_expertise: member.areasOfExpertise || [],
        status: member.status,
        ...cedulaController.cedulaSummary(member),
    };
}

exports.updateProfile = async function (req, res) {
    if (!req.despachoId) return res.status(200).json({ status_code: 401, message: res.__("Unauthorized access") });
    try {
        const despacho = await User.findOne({ userId: req.despachoId, role: "despacho" });
        if (!despacho) return res.status(200).json({ status_code: 404, message: res.__("Not found") });

        if (req.body.name)          despacho.name = req.body.name.trim();
        if (req.body.contact_name)  despacho.contactName = req.body.contact_name.trim();
        if (req.body.office_address) despacho.officeAddress = req.body.office_address.trim();

        // Password change requires the current password for verification
        if (req.body.new_password) {
            if (!req.body.current_password) {
                return res.status(200).json({ status_code: 400, message: res.__("Current password is required") });
            }
            const valid = await bcrypt.compare(req.body.current_password, despacho.password);
            if (!valid) return res.status(200).json({ status_code: 400, message: res.__("Current password is incorrect") });
            despacho.password = req.body.new_password;
        }

        await despacho.save();
        return res.status(200).json({
            status_code: 200,
            name: despacho.name,
            contact_name: despacho.contactName,
            office_address: despacho.officeAddress,
            email: despacho.email,
        });
    } catch (error) {
        return res.status(200).json({ status_code: 500, message: res.__("Something went wrong") });
    }
};

// Creates the office account and its first lawyer. The first lawyer must have a verified
// cédula (POST /cedula/verify with lawyer_name), so every office starts with at least one.
exports.signUp = async function (req, res) {
    const b = req.body || {};
    if (!b.contact_name || !b.contact_email || !b.password || !b.pin || !b.address || !b.office_address) {
        return res.status(200).json({ status_code: 400, message: res.__("Invalid Params") });
    }
    const hasLawyer = Boolean(b.lawyer_name || b.lawyer_email || b.lawyer_pin || b.cedula_token);
    if (hasLawyer && (!b.lawyer_name || !b.lawyer_email || !b.lawyer_pin)) {
        return res.status(200).json({ status_code: 400, error_code: "LAWYER_REQUIRED", message: res.__("Invalid Params") });
    }
    let despacho = null;
    try {
        const email = b.contact_email.replace(/\s+/g, '');
        const emailExists = await User.findOne({ email });
        if (emailExists) {
            return res.status(200).json({ status_code: 400, message: res.__("Email Already exists") });
        }

        let lawyerEmail = null;
        if (hasLawyer) {
            lawyerEmail = b.lawyer_email.replace(/\s+/g, '').toLowerCase();
            if (lawyerEmail === email.toLowerCase() || await User.findOne({ email: lawyerEmail })) {
                return res.status(200).json({ status_code: 400, error_code: "LAWYER_EMAIL_EXISTS", message: res.__("Email Already exists") });
            }
        }

        // Without a lawyer block there is no token, so this answers CEDULA_REQUIRED while
        // verification is enforced (CEDULA_VERIFICATION_REQUIRED).
        const cedula = await cedulaController.requireCedula(req, res, b.cedula_token, b.lawyer_name);
        if (cedula === null) return;

        despacho = new User({
            userId: uuidv4(),
            name: b.contact_name,
            contactName: b.contact_name,
            email,
            password: b.password,
            pin: b.pin,
            role: "despacho",
            location: b.address,
            officeAddress: b.office_address,
            devicePlatform: b.device_platform || "web",
            deviceMode: 0,
        });
        await despacho.save();

        let firstLawyer = null;
        if (hasLawyer) {
            firstLawyer = newMember(despacho.userId, {
                name: b.lawyer_name.trim(),
                email: lawyerEmail,
                pin: b.lawyer_pin,
                memberType: "lawyer",
                cedula,
                devicePlatform: b.device_platform,
            });
            try {
                await firstLawyer.save();
            } catch (error) {
                // No multi-document transaction here: undo the office so the user can retry.
                await User.deleteOne({ userId: despacho.userId });
                throw error;
            }
        }

        return res.status(200).json({
            status_code: 200,
            user_id: despacho.userId,
            access_token: userAuth.createJwt(despacho),
            name: despacho.name,
            email: despacho.email,
            type: despacho.role,
            lawyer: firstLawyer ? memberJson(firstLawyer) : null,
        });
    } catch (error) {
        console.log(error);
        if (isDuplicateCedula(error)) {
            return res.status(200).json({ status_code: 409, error_code: "CEDULA_ALREADY_REGISTERED", message: res.__("This cédula is already registered") });
        }
        return res.status(200).json({ status_code: 500, message: res.__("Something went wrong") });
    }
};

// Stage 1: the despacho's generic office email + password (shared by the
// assistant and every lawyer added under it). Returns just the despacho
// session/token; the caller then fetches the roster and confirms the chosen
// identity's own PIN (assistantSignIn / lawyerSignIn below) before reaching
// a dashboard.
exports.signIn = async function (req, res) {
    if (!req.body.email || !req.body.password) {
        return res.status(200).json({ status_code: 400, message: res.__("Invalid Params") });
    }
    try {
        const despacho = await User.findOne({ email: req.body.email.replace(/\s+/g, ''), role: "despacho" });
        if (!despacho) {
            return res.status(200).json({ status_code: 400, message: res.__("Account not found") });
        }
        if (despacho.status === 0) {
            return res.status(200).json({ status_code: 401, message: res.__("Account is disabled") });
        }
        if (despacho.status === 2) {
            return res.status(200).json({ status_code: 401, message: res.__("Account has been deleted.Kindly contact Admin") });
        }
        const isValid = await User.isValidPassword(req.body.password, despacho.password);
        if (!isValid) {
            return res.status(200).json({ status_code: 400, message: res.__("Incorrect Password") });
        }
        return res.status(200).json({
            status_code: 200,
            user_id: despacho.userId,
            access_token: userAuth.createJwt(despacho),
            name: despacho.name,
            email: despacho.email,
            type: despacho.role,
        });
    } catch (error) {
        console.log(error);
        return res.status(200).json({ status_code: 500, message: res.__("Something went wrong") });
    }
};

// Stage 2 (assistant identity): after the password sign-in above, the
// assistant confirms their own 4-digit PIN to enter the despacho dashboard.
exports.assistantSignIn = async function (req, res) {
    if (!req.body.pin) {
        return res.status(200).json({ status_code: 400, message: res.__("Invalid Params") });
    }
    try {
        const despacho = await User.findOne({ userId: req.despachoId, role: "despacho" });
        if (!despacho) {
            return res.status(200).json({ status_code: 404, message: res.__("Account not found") });
        }
        const isValid = await User.isValidPin(req.body.pin, despacho.pin);
        if (!isValid) {
            return res.status(200).json({ status_code: 400, message: res.__("Incorrect Pin") });
        }
        return res.status(200).json({
            status_code: 200,
            user_id: despacho.userId,
            access_token: userAuth.createJwt(despacho),
            name: despacho.name,
            email: despacho.email,
            type: despacho.role,
        });
    } catch (error) {
        console.log(error);
        return res.status(200).json({ status_code: 500, message: res.__("Something went wrong") });
    }
};

exports.roster = async function (req, res) {
    try {
        const members = await User.find({ despachoId: req.despachoId, role: "tasker" });
        const despacho = await User.findOne({ userId: req.despachoId, role: "despacho" });
        if (!despacho) return res.status(200).json({ status_code: 404, message: res.__("Account not found") });
        return res.status(200).json({
            status_code: 200,
            assistant: { user_id: despacho.userId, name: despacho.name },
            // members without memberType predate staff support and are lawyers
            lawyers: members.filter((m) => m.memberType !== "staff").map(memberJson),
            staff: members.filter((m) => m.memberType === "staff").map(memberJson),
        });
    } catch (error) {
        console.log(error);
        return res.status(200).json({ status_code: 500, message: res.__("Something went wrong") });
    }
};

exports.lawyerSignIn = async function (req, res) {
    if (!req.body.tasker_id || !req.body.pin) {
        return res.status(200).json({ status_code: 400, message: res.__("Invalid Params") });
    }
    try {
        const lawyer = await User.findOne({ userId: req.body.tasker_id, role: "tasker", despachoId: req.despachoId });
        if (!lawyer) {
            return res.status(200).json({ status_code: 404, message: res.__("Lawyer not found") });
        }
        if (lawyer.status === 0) {
            return res.status(200).json({ status_code: 401, message: res.__("Account is disabled") });
        }
        const isValid = await User.isValidPin(req.body.pin, lawyer.pin);
        if (!isValid) {
            return res.status(200).json({ status_code: 400, message: res.__("Incorrect Pin") });
        }
        const profileImage = lawyer.image ? process.env.BASE_URL + process.env.TASKER_MEDIA_URL + lawyer.image : "";
        return res.status(200).json({
            status_code: 200,
            user_id: lawyer.userId,
            access_token: userAuth.createJwt(lawyer),
            name: lawyer.name,
            email: lawyer.email,
            user_image: profileImage,
            location: lawyer.location,
            type: lawyer.role,
            despacho_id: lawyer.despachoId,
        });
    } catch (error) {
        console.log(error);
        return res.status(200).json({ status_code: 500, message: res.__("Something went wrong") });
    }
};

// Adds a member to the office. member_type "lawyer" (default) needs cedula_token from
// POST /cedula/verify (same name); "staff" does not. Only lawyers use a seat.
exports.addLawyer = async function (req, res) {
    const b = req.body || {};
    const memberType = b.member_type ? String(b.member_type).toLowerCase() : "lawyer";
    if (!b.name || !b.email || !b.pin || !MEMBER_TYPES.includes(memberType)) {
        return res.status(200).json({ status_code: 400, message: res.__("Invalid Params") });
    }
    try {
        const despacho = await User.findOne({ userId: req.despachoId, role: "despacho" });
        if (!despacho) return res.status(200).json({ status_code: 404, message: res.__("Account not found") });

        if (memberType === "lawyer") {
            const seatCount = await User.countDocuments(seatFilter(req.despachoId));
            if (seatCount >= despacho.maxSeats) {
                const appSettings = await Setting.findOne({});
                return res.status(200).json({
                    status_code: 409,
                    message: res.__("Seat limit reached"),
                    lawyer_seat_price: appSettings ? appSettings.lawyerSeatPrice : "0",
                });
            }
        }

        const email = b.email.replace(/\s+/g, '');
        const emailExists = await User.findOne({ email });
        if (emailExists) {
            return res.status(200).json({ status_code: 400, message: res.__("Email Already exists") });
        }

        let cedula;
        if (memberType === "lawyer") {
            cedula = await cedulaController.requireCedula(req, res, b.cedula_token, b.name);
            if (cedula === null) return;
        }

        const credentialDocuments = (req.files || []).map((file) => ({
            file_name: file.originalname,
            file_url: `${process.env.BASE_URL}${process.env.DOCS_MEDIA_URL}${file.filename}`,
            date: new Date(),
        }));

        const member = newMember(req.despachoId, {
            name: b.name,
            email,
            pin: b.pin,
            memberType,
            areasOfExpertise: memberType === "lawyer" && b.areas_of_expertise ? [].concat(b.areas_of_expertise) : [],
            credentialDocuments,
            cedula,
        });
        await member.save();

        return res.status(200).json({ status_code: 200, ...memberJson(member) });
    } catch (error) {
        console.log(error);
        if (isDuplicateCedula(error)) {
            return res.status(200).json({ status_code: 409, error_code: "CEDULA_ALREADY_REGISTERED", message: res.__("This cédula is already registered") });
        }
        return res.status(200).json({ status_code: 500, message: res.__("Something went wrong") });
    }
};
