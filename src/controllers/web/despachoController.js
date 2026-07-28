const { v4: uuidv4 } = require('uuid');
const bcrypt = require('bcrypt');

// models
const User = require('../../models/userModel');
const Setting = require('../../models/settingModel');

// auth middleware
const userAuth = require("../../middlewares/auth");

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

exports.signUp = async function (req, res) {
    if (!req.body.contact_name || !req.body.contact_email || !req.body.password || !req.body.pin || !req.body.address || !req.body.office_address) {
        return res.status(200).json({ status_code: 400, message: res.__("Invalid Params") });
    }
    try {
        const email = req.body.contact_email.replace(/\s+/g, '');
        const emailExists = await User.findOne({ email });
        if (emailExists) {
            return res.status(200).json({ status_code: 400, message: res.__("Email Already exists") });
        }

        const despacho = new User({
            userId: uuidv4(),
            name: req.body.contact_name,
            contactName: req.body.contact_name,
            email,
            password: req.body.password,
            pin: req.body.pin,
            role: "despacho",
            location: req.body.address,
            officeAddress: req.body.office_address,
            devicePlatform: req.body.device_platform || "web",
            deviceMode: 0,
        });
        await despacho.save();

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
        const lawyers = await User.find({ despachoId: req.despachoId, role: "tasker" });
        const despacho = await User.findOne({ userId: req.despachoId, role: "despacho" });
        return res.status(200).json({
            status_code: 200,
            assistant: { user_id: despacho.userId, name: despacho.name },
            lawyers: lawyers.map((l) => ({
                user_id: l.userId,
                name: l.name,
                email: l.email,
                areas_of_expertise: l.areasOfExpertise || [],
                status: l.status,
            })),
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

exports.addLawyer = async function (req, res) {
    if (!req.body.name || !req.body.email || !req.body.pin) {
        return res.status(200).json({ status_code: 400, message: res.__("Invalid Params") });
    }
    try {
        const despacho = await User.findOne({ userId: req.despachoId, role: "despacho" });
        const seatCount = await User.countDocuments({ despachoId: req.despachoId, role: "tasker", status: { $ne: 2 } });
        if (seatCount >= despacho.maxSeats) {
            const appSettings = await Setting.findOne({});
            return res.status(200).json({
                status_code: 409,
                message: res.__("Seat limit reached"),
                lawyer_seat_price: appSettings ? appSettings.lawyerSeatPrice : "0",
            });
        }

        const email = req.body.email.replace(/\s+/g, '');
        const emailExists = await User.findOne({ email });
        if (emailExists) {
            return res.status(200).json({ status_code: 400, message: res.__("Email Already exists") });
        }

        const credentialDocuments = (req.files || []).map((file) => ({
            file_name: file.originalname,
            file_url: `${process.env.BASE_URL}${process.env.DOCS_MEDIA_URL}${file.filename}`,
            date: new Date(),
        }));

        const areasOfExpertise = req.body.areas_of_expertise
            ? [].concat(req.body.areas_of_expertise)
            : [];

        const lawyer = new User({
            userId: uuidv4(),
            name: req.body.name,
            email,
            pin: req.body.pin,
            role: "tasker",
            despachoId: req.despachoId,
            areasOfExpertise,
            credentialDocuments,
            devicePlatform: "web",
            deviceMode: 0,
            plan: "pro", // legal-office lawyers are Pro by definition, no trial
            planUpdatedAt: new Date(),
        });
        await lawyer.save();

        return res.status(200).json({
            status_code: 200,
            user_id: lawyer.userId,
            name: lawyer.name,
            email: lawyer.email,
            areas_of_expertise: lawyer.areasOfExpertise,
        });
    } catch (error) {
        console.log(error);
        return res.status(200).json({ status_code: 500, message: res.__("Something went wrong") });
    }
};
