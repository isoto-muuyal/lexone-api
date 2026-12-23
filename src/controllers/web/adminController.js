const Setting = require('../../models/settingModel');
const Subscription = require('../../models/subscriptionModel');
const fs = require('fs');
const crypto = require('crypto');

// models
const Help = require('../../models/helpModel');
const User = require('../../models/userModel');
const City = require('../../models/cityModel');
const AdminChats = require('../../models/adminChatModel');
const Banner = require('../../models/bannerModel');
const Pricing = require('../../models/pricingModel');

// email service
const mailerController = require('./mailController');

exports.appDefaults = async function (req, res) {
    try {

        let appSettings = await Setting.findOne({});
        var host = req.headers['accept-language']; 
        var lang = host.charAt(0).toUpperCase()+ host.substr(1).toLowerCase();
        
        var langName = "guideLine"+lang;
        var guideLine =  (appSettings[langName]) ? (appSettings[langName]):appSettings.guideLine;
        let userTerms;

        userTerms = await Help.findOne({ "type": "user", "name": "Terms And Conditions", "lang":host }).select({ "_id": 0 });
        
        if(!userTerms){
            userTerms = await Help.findOne({ "type": "user", "name": "Terms And Conditions", "lang":"en" }).select({ "_id": 0 });
        }

        let taskerTerms;

        taskerTerms = await Help.findOne({ "type": "tasker", "name": "Terms And Conditions", "lang":host }).select({ "_id": 0 });
        
        if(!taskerTerms){
            taskerTerms = await Help.findOne({ "type": "tasker", "name": "Terms And Conditions", "lang":"en" }).select({ "_id": 0 });
        }

        let businessCities = await City.find().select({ "_id": 0, "city": 1, "state": 1 });

        let appUpdate = { 
                        'status':appSettings.status.toString(), 
                        'android_force_update':appSettings.androidForceUpdate.toString() ,
                        'ios_force_update':appSettings.iosForceUpdate.toString(), 
                        'android_version':appSettings.androidVersion.toString(), 
                        'ios_version':appSettings.iosVersion.toString(), 
                    };
        

        let availableCities = [];

        if (businessCities.length > 0) {
            businessCities.filter(function (eachCity) {
                if (availableCities.indexOf(eachCity.city) === -1) {
                    availableCities.push(eachCity.city);
                }
            });
        }
        return res.status(200).json({
            status_code: 200,
            site_logo : process.env.BASE_URL + process.env.ADMIN_MEDIA_URL + appSettings.siteLogo,
            site_favicon : process.env.BASE_URL + process.env.ADMIN_MEDIA_URL + appSettings.siteIcon,
            currency_code: appSettings.currencyCode,
            site_name: appSettings.siteName,
            currency_symbol: appSettings.currencySymbol,
            site_commission: appSettings.commission,
            site_tax: appSettings.tax,
            stripe_public_key: appSettings.stripePublicKey,
            max_ride_distance: appSettings.rideDistance,
            user_terms: (userTerms) ? userTerms : {},
            tasker_terms: (taskerTerms) ? taskerTerms : {},
            tasker_verification_guide: guideLine,
            minimum_payment_price: parseFloat(appSettings.minimumAmount),
            tasker_documents_limit: appSettings.docsLimit.toString(),
            tasker_portfolio_limit: appSettings.portfolioLimit.toString(),
            invite_link: appSettings.inviteLink,
            app_update: appUpdate,
            instant_location: appSettings.instantLocation.toString(),
            copyright_text: appSettings.copyrightText,
            appstore_link: appSettings.appstoreLink,
            fb_link: appSettings.fbLink,
            instagram_link: appSettings.instagramLink,
            playstore_link: appSettings.playstoreLink,
            twitter_link: appSettings.twitterLink,
            youtube_title: appSettings.youtubeTitle,
            youtube_link: appSettings.youtubeLink,
            youtube_description: appSettings.youtubeDescription,
            stripe_clientid : appSettings.stripeClientId,
            cities: availableCities.filter(e => e),
            googleadsense: (appSettings.googleadsense === true || appSettings.googleadsense === "true") ? "true" : "false",
            googleadclient: appSettings.googleadclient,
            googleadslot: appSettings.googleadslot,
            support_phone: appSettings.supportPhone || "",
            lawyer_seat_price: appSettings.lawyerSeatPrice || "0",
        });
    }
    catch (err) {
    	console.log(err);
        return res.status(200).json({ status_code: 500, message: res.__("Something went wrong") });
    }
};

exports.appHelps = async function (req, res) {
    let host = req.headers['accept-language'];

    let helpType = (req.params.type) ? req.params.type : "user";

    try {
        let helps;

        helps = await Help.find({ "type": helpType, "lang":host }).select({ "_id": 0 });

        if (!helps) {
            helps = await Help.find({ "type": helpType, "lang":"en" }).select({ "_id": 0 });
        }

        return res.status(200).json({ status_code: 200, items: helps });
    }
    catch (err) {
        return res.status(200).json({ status_code: 500, message: res.__("Something went wrong") });
    }
};

exports.contactAdmin = async function (req, res) {
    if (!req.body.email || !req.body.mobile || !req.body.description) {
        return res.status(200).json({ status_code: 400, message: res.__("Invalid Params") });
    }
    else {
        try {

            let userDetails = await User.findOne({ email: req.body.email });

            let appSettings = await Setting.findOne({});

            let languageType = req.headers['accept-language'];

            // if (!userDetails)
            //     return res.status(200).json({ status_code: 400, message: res.__({ phrase: 'Email is not registered', locale: languageType }) });
                
            // if (userDetails.status === 0)
            //     return res.status(200).json({ status_code: 401, message: res.__({ phrase: 'Account is disabled', locale: languageType })  });

            let mailData = {};
            mailData.to = appSettings.contactEmail;
            mailData.subject = res.__("Contact Mail");
            if(userDetails) {
                mailData.title = req.body.name+ " " + res.__("has been contacted you");
            }
            else {
                mailData.title = req.body.name+" New User " + res.__("has been contacted you");
            }
            console.log('req.body.description',req.body.description)
            console.log('req.body',req.body)
            mailData.message = res.__("Leave you message:") + " " + req.body.description;
            mailData.message_details = res.__("Contact him back with this mailid") + " " + req.body.email + " " + res.__("or with this mobile no") + " " + req.body.mobile;;
            mailerController.sendMail(mailData);
            return res.status(200).json({
                status_code: 200,
                message: res.__({ phrase: 'Mail sent successsfully', locale: languageType })
            });
        }
        catch (err) {
            console.log(err);
            return res.status(200).json({ status_code: 500, message: res.__("Something went wrong") });
        }
    }
}

exports.adminNotifications = async function (req, res) {
    try {

        let limit = parseInt(req.params.limit);
        let offset = parseInt(req.params.offset);

        let adminNotifications = await AdminChats.find({ "msg_to": { $in: [req.params.role, "all"] }, "msg_platform": req.params.platform }).sort({ "created_at": -1 }).limit(limit).skip(offset);

        if (adminNotifications.length === 0)
            return res.status(200).json({ status_code: 400, message: res.__("No notifications found") });

            

        let allNotifications = [];


        let appSettings = await Setting.findOne({});

        adminNotifications.filter(function (eachNotification) {
            allNotifications.push({
                "receiver_id": "",
                "user_id": "",
                "message_id": eachNotification._id,
                "message": {
                    "message": eachNotification.msg_data,
                    "type": "text",
                },
                "chat_id": "",
                "message_type": "text",
                "user_name": appSettings.siteName + " Team",
                "user_image": "",
                "date": eachNotification.created_at,
            });
        });

        return res.status(200).json({ status_code: 200, messages: allNotifications });

    }
    catch (err) {
        return res.status(200).json({ status_code: 500, message: res.__("Something went wrong") });
    }
};

exports.listUsers = async function (req, res) {
    try {
        const filter = {};
        if (req.query.role) filter.role = req.query.role;
        if (req.query.plan) filter.plan = req.query.plan;
        if (req.query.status !== undefined && req.query.status !== "") filter.status = parseInt(req.query.status);
        // verified=0 also matches lawyers created before the field existed (no `verified` key).
        if (req.query.verified === "1") filter.verified = 1;
        if (req.query.verified === "0") filter.verified = { $ne: 1 };

        const limit = parseInt(req.query.limit) || 50;
        const offset = parseInt(req.query.offset) || 0;

        const users = await User.find(filter).sort({ createdAt: -1 }).skip(offset).limit(limit);
        const total = await User.countDocuments(filter);

        return res.status(200).json({
            status_code: 200,
            total,
            users: users.map((u) => ({
                user_id: u.userId,
                name: u.name,
                email: u.email,
                role: u.role,
                plan: u.plan,
                status: u.status,
                verified: u.verified === 1 ? 1 : 0,
                despacho_id: u.despachoId || null,
                trial_ends_at: u.trialEndsAt,
                created_at: u.createdAt,
            })),
        });
    } catch (error) {
        console.log(error);
        return res.status(200).json({ status_code: 500, message: res.__("Something went wrong") });
    }
};

exports.exportUsersCsv = async function (req, res) {
    try {
        const filter = {};
        if (req.query.role) filter.role = req.query.role;

        const users = await User.find(filter).sort({ createdAt: -1 });

        const escape = (value) => `"${String(value === undefined || value === null ? "" : value).replace(/"/g, '""')}"`;
        const header = ["user_id", "name", "email", "role", "plan", "status", "created_at"];
        const rows = users.map((u) => [u.userId, u.name, u.email, u.role, u.plan || "", u.status, u.createdAt].map(escape).join(","));
        const csv = [header.join(","), ...rows].join("\n");

        res.setHeader("Content-Type", "text/csv");
        res.setHeader("Content-Disposition", "attachment; filename=lexone-users.csv");
        return res.status(200).send(csv);
    } catch (error) {
        console.log(error);
        return res.status(200).json({ status_code: 500, message: res.__("Something went wrong") });
    }
};

exports.freezeUser = async function (req, res) {
    try {
        const user = await User.findOneAndUpdate({ userId: req.params.user_id }, { status: 0 }, { new: true });
        if (!user) return res.status(200).json({ status_code: 404, message: res.__("Account not found") });
        return res.status(200).json({ status_code: 200, user_id: user.userId, status: user.status });
    } catch (error) {
        console.log(error);
        return res.status(200).json({ status_code: 500, message: res.__("Something went wrong") });
    }
};

exports.unfreezeUser = async function (req, res) {
    try {
        const user = await User.findOneAndUpdate({ userId: req.params.user_id }, { status: 1 }, { new: true });
        if (!user) return res.status(200).json({ status_code: 404, message: res.__("Account not found") });
        return res.status(200).json({ status_code: 200, user_id: user.userId, status: user.status });
    } catch (error) {
        console.log(error);
        return res.status(200).json({ status_code: 500, message: res.__("Something went wrong") });
    }
};

/**
 * Approves (verified: 1) or revokes approval (verified: 0) of a lawyer.
 * Lawyer apps show "Esperando aprobación del administrador" while `verified` is 0
 * (exposed to clients as `profile_verified: "true" | "false"`).
 */
exports.verifyUser = async function (req, res) {
    const raw = req.body.verified;
    const verified = raw === undefined || raw === null || raw === "" ? 1 : parseInt(raw, 10);
    if (![0, 1].includes(verified)) {
        return res.status(200).json({ status_code: 400, message: res.__("Invalid Params") });
    }
    try {
        const user = await User.findOneAndUpdate(
            { userId: req.params.user_id, role: { $in: ["tasker", "despacho"] } },
            { verified },
            { new: true }
        );
        if (!user) return res.status(200).json({ status_code: 404, message: res.__("Account not found") });
        return res.status(200).json({ status_code: 200, user_id: user.userId, verified: user.verified });
    } catch (error) {
        console.log(error);
        return res.status(200).json({ status_code: 500, message: res.__("Something went wrong") });
    }
};

exports.deleteUser = async function (req, res) {
    try {
        const user = await User.findOneAndUpdate({ userId: req.params.user_id }, { status: 2 }, { new: true });
        if (!user) return res.status(200).json({ status_code: 404, message: res.__("Account not found") });
        return res.status(200).json({ status_code: 200, user_id: user.userId, status: user.status });
    } catch (error) {
        console.log(error);
        return res.status(200).json({ status_code: 500, message: res.__("Something went wrong") });
    }
};

exports.setUserPlan = async function (req, res) {
    if (!req.body.plan || !["trial", "basic", "pro"].includes(req.body.plan)) {
        return res.status(200).json({ status_code: 400, message: res.__("Invalid Params") });
    }
    try {
        const user = await User.findOneAndUpdate(
            { userId: req.params.user_id },
            { plan: req.body.plan, planUpdatedAt: new Date() },
            { new: true }
        );
        if (!user) return res.status(200).json({ status_code: 404, message: res.__("Account not found") });
        return res.status(200).json({ status_code: 200, user_id: user.userId, plan: user.plan });
    } catch (error) {
        console.log(error);
        return res.status(200).json({ status_code: 500, message: res.__("Something went wrong") });
    }
};

// Generate a one-time password for a client or lawyer. It is returned only in this response.
exports.resetUserPassword = async function (req, res) {
    try {
        const user = await User.findOne({ userId: req.params.user_id, role: { $in: ["user", "tasker"] } });
        if (!user) return res.status(200).json({ status_code: 404, message: res.__("Account not found") });
        if (user.status === 0 || user.status === 2) {
            return res.status(200).json({ status_code: 400, message: res.__("Account is disabled") });
        }

        const temporaryPassword = crypto.randomBytes(18).toString("hex");
        user.password = temporaryPassword;
        user.mustChangePassword = true;
        user.temporaryPasswordUsed = false;
        await user.save();
        return res.status(200).json({ status_code: 200, user_id: user.userId, temporary_password: temporaryPassword });
    } catch (error) {
        console.log(error);
        return res.status(200).json({ status_code: 500, message: res.__("Something went wrong") });
    }
};

/** Pricing + provider ids shown in Admin → Pricing. Secrets are never returned. */
function pricingPayload(s) {
    return {
        status_code: 200,
        basic_plan_price: s.basicPlanPrice || "0",
        pro_plan_price: s.proPlanPrice || "0",
        despacho_plan_price: s.despachoPlanPrice || "0",
        lawyer_seat_price: s.lawyerSeatPrice || "0",
        currency_code: s.currencyCode || "USD",
        trial_days: s.trialDays || 30,
        basic_storage_limit_mb: s.basicStorageLimitMB || 500,
        pro_storage_limit_mb: s.proStorageLimitMB || 5120,
        // Stripe Price IDs
        stripe_basic_monthly_price_id:   s.stripeBasicMonthlyPriceId   || '',
        stripe_basic_annual_price_id:    s.stripeBasicAnnualPriceId    || '',
        stripe_pro_monthly_price_id:     s.stripeProMonthlyPriceId     || '',
        stripe_pro_annual_price_id:      s.stripeProAnnualPriceId      || '',
        stripe_despacho_monthly_price_id: s.stripeDespahoMonthlyPriceId || '',
        // PayPal Plan IDs (created by scripts/paypalSetup.js)
        paypal_basic_monthly_plan_id:    s.paypalBasicMonthlyPlanId    || '',
        paypal_pro_monthly_plan_id:      s.paypalProMonthlyPlanId      || '',
        paypal_despacho_monthly_plan_id: s.paypalDespachoMonthlyPlanId || '',
        paypal_webhook_id:               s.paypalWebhookId             || '',
        paypal_mode: s.paypalMode || 'sandbox',
        paypal_credentials_set: Boolean(process.env.PAYPAL_CLIENT_ID || s.paypalClientId) && Boolean(process.env.PAYPAL_CLIENT_SECRET || s.paypalClientSecret),
    };
}

exports.getPricing = async function (req, res) {
    try {
        const s = await Setting.findOne({});
        return res.status(200).json(pricingPayload(s));
    } catch (error) {
        console.log(error);
        return res.status(200).json({ status_code: 500, message: res.__("Something went wrong") });
    }
};

exports.updatePricing = async function (req, res) {
    try {
        const update = {};
        if (req.body.basic_plan_price !== undefined) update.basicPlanPrice = req.body.basic_plan_price;
        if (req.body.pro_plan_price !== undefined) update.proPlanPrice = req.body.pro_plan_price;
        if (req.body.despacho_plan_price !== undefined) update.despachoPlanPrice = req.body.despacho_plan_price;
        if (req.body.lawyer_seat_price !== undefined) update.lawyerSeatPrice = req.body.lawyer_seat_price;
        if (req.body.trial_days !== undefined) update.trialDays = parseInt(req.body.trial_days);
        if (req.body.basic_storage_limit_mb !== undefined) update.basicStorageLimitMB = parseInt(req.body.basic_storage_limit_mb);
        if (req.body.pro_storage_limit_mb !== undefined) update.proStorageLimitMB = parseInt(req.body.pro_storage_limit_mb);
        // Stripe price IDs
        const stripeFields = [
            ['stripe_basic_monthly_price_id',    'stripeBasicMonthlyPriceId'],
            ['stripe_basic_annual_price_id',     'stripeBasicAnnualPriceId'],
            ['stripe_pro_monthly_price_id',      'stripeProMonthlyPriceId'],
            ['stripe_pro_annual_price_id',       'stripeProAnnualPriceId'],
            ['stripe_despacho_monthly_price_id', 'stripeDespahoMonthlyPriceId'],
        ];
        stripeFields.forEach(([body, model]) => { if (req.body[body] !== undefined) update[model] = req.body[body]; });
        // PayPal plan IDs. Credentials: prefer env vars; an empty secret field keeps the stored one.
        const ppFields = [
            ['paypal_basic_monthly_plan_id',    'paypalBasicMonthlyPlanId'],
            ['paypal_pro_monthly_plan_id',      'paypalProMonthlyPlanId'],
            ['paypal_despacho_monthly_plan_id', 'paypalDespachoMonthlyPlanId'],
            ['paypal_webhook_id',               'paypalWebhookId'],
            ['paypal_client_id',                'paypalClientId'],
            ['paypal_mode',                     'paypalMode'],
        ];
        ppFields.forEach(([body, model]) => { if (req.body[body] !== undefined) update[model] = req.body[body]; });
        if (req.body.paypal_client_secret) update.paypalClientSecret = req.body.paypal_client_secret;
        if (update.paypalMode !== undefined && !['sandbox', 'live'].includes(update.paypalMode)) delete update.paypalMode;

        const appSettings = await Setting.findOneAndUpdate({}, update, { new: true });
        return res.status(200).json(pricingPayload(appSettings));
    } catch (error) {
        console.log(error);
        return res.status(200).json({ status_code: 500, message: res.__("Something went wrong") });
    }
};


exports.getReports = async function (req, res) {
    try {
        const start = req.query.start ? new Date(req.query.start) : new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
        const end = req.query.end ? new Date(req.query.end) : new Date();
        end.setHours(23, 59, 59, 999);

        const [totalLawyers, totalUsers, totalDespachos, planCounts, signupsByDay] = await Promise.all([
            User.countDocuments({ role: 'tasker', status: { $ne: 2 } }),
            User.countDocuments({ role: 'user', status: { $ne: 2 } }),
            User.countDocuments({ role: 'despacho', status: { $ne: 2 } }),
            User.aggregate([
                { $match: { role: 'tasker', status: { $ne: 2 } } },
                { $group: { _id: '$plan', count: { $sum: 1 } } },
            ]),
            User.aggregate([
                { $match: { createdAt: { $gte: start, $lte: end } } },
                { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } }, count: { $sum: 1 } } },
                { $sort: { _id: 1 } },
            ]),
        ]);

        const byPlan = { trial: 0, basic: 0, pro: 0 };
        planCounts.forEach((p) => { if (p._id) byPlan[p._id] = p.count; });

        return res.status(200).json({
            status_code: 200,
            totals: { lawyers: totalLawyers, users: totalUsers, despachos: totalDespachos },
            by_plan: byPlan,
            signups_by_date: signupsByDay,
        });
    } catch (error) {
        console.log(error);
        return res.status(200).json({ status_code: 500, message: res.__('Something went wrong') });
    }
};

function serializeBanner(b) {
    const base = (process.env.BASE_URL || '') + (process.env.BANNERS_MEDIA_URL || '/media/banners/');
    return {
        banner_id: String(b._id),
        image: base + b.image,
        url: b.url,
        status: b.status,
    };
}

exports.listBanners = async function (req, res) {
    try {
        const banners = await Banner.find({ status: 1 }).sort({ createdAt: -1 });
        return res.status(200).json({ status_code: 200, banners: banners.map(serializeBanner) });
    } catch (error) {
        return res.status(200).json({ status_code: 500, message: res.__("Something went wrong") });
    }
};

exports.adminListBanners = async function (req, res) {
    try {
        const banners = await Banner.find().sort({ createdAt: -1 });
        return res.status(200).json({ status_code: 200, banners: banners.map(serializeBanner) });
    } catch (error) {
        return res.status(200).json({ status_code: 500, message: res.__("Something went wrong") });
    }
};

exports.createBanner = async function (req, res) {
    try {
        if (!req.file) return res.status(200).json({ status_code: 400, message: "Image required" });
        const banner = await Banner.create({ image: req.file.filename, url: req.body.url || '#', status: 1 });
        return res.status(200).json({ status_code: 200, banner: serializeBanner(banner) });
    } catch (error) {
        return res.status(200).json({ status_code: 500, message: res.__("Something went wrong") });
    }
};

exports.deleteBanner = async function (req, res) {
    try {
        await Banner.findByIdAndDelete(req.params.banner_id);
        return res.status(200).json({ status_code: 200 });
    } catch (error) {
        return res.status(200).json({ status_code: 500, message: res.__("Something went wrong") });
    }
};

exports.toggleBanner = async function (req, res) {
    try {
        const banner = await Banner.findById(req.params.banner_id);
        if (!banner) return res.status(200).json({ status_code: 404, message: "Not found" });
        banner.status = banner.status === 1 ? 0 : 1;
        await banner.save();
        return res.status(200).json({ status_code: 200, status: banner.status });
    } catch (error) {
        return res.status(200).json({ status_code: 500, message: res.__("Something went wrong") });
    }
};
