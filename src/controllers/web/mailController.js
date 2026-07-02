const nodemailer = require("nodemailer");
const handlebars = require('handlebars');
const fs = require('fs');

const Setting = require('../../models/settingModel');

let readHTMLFile = function (path, callback) {
    fs.readFile(path, { encoding: 'utf-8' }, function (err, html) {
        if (err) { callback(err); }
        else { callback(null, html); }
    });
};

sendMail = async function (mailData) {
    console.log("Sending mail from sendMail function");
    console.log(mailData);

    try {
        const host = process.env.SMTP_HOST;
        const port = parseInt(process.env.SMTP_PORT || '587');
        const user = process.env.SMTP_USER;
        const pass = process.env.SMTP_PASS;
        const from = process.env.SMTP_FROM || user;

        if (!host || !user || !pass) {
            console.log("SMTP env vars not configured — skipping email send");
            return;
        }

        let transporter = nodemailer.createTransport({
            host,
            port,
            secure: port === 465,
            auth: { user, pass },
        });

        let appSettings = await Setting.findOne({});
        const siteName = (appSettings && appSettings.siteName) || 'LexOne';
        const copyright = (appSettings && appSettings.copyrightText) || '';

        readHTMLFile(__dirname + '/mail-templates/email.html', function (err, html) {
            if (err) {
                console.log("Mail template error:", err);
                return;
            }
            let template = handlebars.compile(html);
            let replacements = {
                site_title: siteName,
                site_logo: (process.env.BASE_URL || '') + (process.env.ADMIN_MEDIA_URL || '') + "logo.png",
                email_header: mailData.title,
                email_message: mailData.message,
                email_details: mailData.message_details,
                email_service: mailData.service,
                email_tax: mailData.tax,
                reset_link: mailData.link || '',
                email_commission: mailData.commission,
                email_totalAmount: mailData.totalAmount,
                email_footer: copyright,
            };
            let htmlToSend = template(replacements);
            transporter.sendMail({
                from,
                to: mailData.to,
                subject: mailData.subject,
                html: htmlToSend,
            }, function (error, info) {
                if (error) { console.log("SMTP ERROR:", error); }
                else { console.log("Mail sent:", mailData.subject, info.messageId); }
            });
        });

    } catch (err) {
        console.log("sendMail error:", err);
    }
};

module.exports = {
    sendMail: sendMail,
};
