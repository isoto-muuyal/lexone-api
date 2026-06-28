const User = require("../models/userModel");

// Returns the list of tasker_ids visible to this tasker: itself, plus
// despacho colleagues when the tasker belongs to a despacho.
exports.getScopeTaskerIds = async function (taskerId) {
    const tasker = await User.findOne({ userId: taskerId, role: "tasker" });
    if (!tasker || !tasker.despachoId) {
        return [taskerId];
    }
    const colleagues = await User.find({ despachoId: tasker.despachoId, role: "tasker" });
    const ids = colleagues.map((c) => c.userId);
    if (!ids.includes(taskerId)) ids.push(taskerId);
    return ids;
};
