// Hourly: subscriptions cancelled by the subscriber end when their paid period is over.
const cron = require("node-cron");
const subscriptionController = require("../controllers/web/subscriptionController");

cron.schedule("15 * * * *", async function () {
    try {
        const count = await subscriptionController.expireEndedSubscriptions(new Date());
        if (count > 0) console.log(`Subscriptions expired: ${count}`);
    } catch (error) {
        console.error("Subscription expiry job failed:", error.message);
    }
});
