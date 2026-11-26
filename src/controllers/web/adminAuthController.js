// models
const User = require('../../models/userModel');

// auth middleware
const userAuth = require("../../middlewares/auth");

exports.signIn = async function (req, res) {
    if (!req.body.email || !req.body.password) {
        return res.status(200).json({ status_code: 400, message: res.__("Invalid Params") });
    }
    try {
        const admin = await User.findOne({ email: req.body.email.replace(/\s+/g, ''), role: "admin" });
        if (!admin) {
            return res.status(200).json({ status_code: 400, message: res.__("Account not found") });
        }
        if (admin.status === 0) {
            return res.status(200).json({ status_code: 401, message: res.__("Account is disabled") });
        }
        const isValid = await User.isValidPassword(req.body.password, admin.password);
        if (!isValid) {
            return res.status(200).json({ status_code: 400, message: res.__("Incorrect Password") });
        }
        return res.status(200).json({
            status_code: 200,
            user_id: admin.userId,
            access_token: userAuth.createJwt(admin, { expiresIn: '1h' }),
            name: admin.name,
            email: admin.email,
            type: admin.role,
        });
    } catch (error) {
        console.log(error);
        return res.status(200).json({ status_code: 500, message: res.__("Something went wrong") });
    }
};
