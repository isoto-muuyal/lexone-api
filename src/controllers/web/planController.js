const User = require("../../models/userModel");
const Setting = require("../../models/settingModel");
const Case = require("../../models/caseModel");

function sendError(res, statusCode, message) {
    return res.status(statusCode >= 500 ? 500 : 200).json({ status_code: statusCode, message });
}

exports.getMyPlan = async function (req, res) {
    try {
        const tasker = await User.findOne({ userId: req.params.tasker_id, role: "tasker" });
        if (!tasker) return sendError(res, 404, "Account not found");

        const appSettings = await Setting.findOne({});
        const storageLimitMB = tasker.plan === "pro"
            ? (appSettings ? appSettings.proStorageLimitMB : 5120)
            : (appSettings ? appSettings.basicStorageLimitMB : 500);

        const storageAgg = await Case.aggregate([
            { $match: { tasker_id: tasker.userId } },
            { $unwind: { path: "$documents", preserveNullAndEmptyArrays: true } },
            { $group: { _id: null, totalBytes: { $sum: "$documents.file_size_bytes" } } },
        ]);
        const storageUsedMB = storageAgg.length > 0 ? storageAgg[0].totalBytes / (1024 * 1024) : 0;

        const now = new Date();
        const daysRemaining = tasker.trialEndsAt
            ? Math.max(0, Math.ceil((tasker.trialEndsAt.getTime() - now.getTime()) / (24 * 60 * 60 * 1000)))
            : 0;

        return res.status(200).json({
            status_code: 200,
            plan: tasker.plan,
            trial_ends_at: tasker.trialEndsAt,
            trial_days_remaining: tasker.plan === "trial" ? daysRemaining : 0,
            storage_used_mb: Math.round(storageUsedMB * 100) / 100,
            storage_limit_mb: storageLimitMB,
        });
    } catch (error) {
        return sendError(res, 500, "Unable to load plan");
    }
};

exports.selectPlan = async function (req, res) {
    if (!req.body.plan || !["basic", "pro"].includes(req.body.plan)) {
        return sendError(res, 400, "plan must be 'basic' or 'pro'");
    }
    try {
        const tasker = await User.findOneAndUpdate(
            { userId: req.params.tasker_id, role: "tasker" },
            { plan: req.body.plan, planUpdatedAt: new Date() },
            { new: true }
        );
        if (!tasker) return sendError(res, 404, "Account not found");
        return res.status(200).json({ status_code: 200, plan: tasker.plan });
    } catch (error) {
        return sendError(res, 500, "Unable to update plan");
    }
};
