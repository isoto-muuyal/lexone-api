const { MailerSend, EmailParams, Sender, Recipient } = require("mailersend");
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
        if (!process.env.MAILERSEND_API_KEY) {
            console.log("MAILERSEND_API_KEY not configured — skipping email send");
            return;
        }

        const mailerSend = new MailerSend({ apiKey: process.env.MAILERSEND_API_KEY });

        let appSettings = await Setting.findOne({});
        const siteName = (appSettings && appSettings.siteName) || 'LexOne';
        const fromEmail = process.env.MAIL_FROM_ADDRESS || 'no-reply@lex-one.online';
        const fromName = process.env.MAIL_FROM_NAME || siteName;

        readHTMLFile(__dirname + '/mail-templates/email.html', async function (err, html) {
            if (err) {
                console.log("Mail template error:", err);
                return;
            }

            let template = handlebars.compile(html);
            let htmlToSend = template({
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
                email_footer: (appSettings && appSettings.copyrightText) || '',
            });

            const emailParams = new EmailParams()
                .setFrom(new Sender(fromEmail, fromName))
                .setTo([new Recipient(mailData.to)])
                .setSubject(mailData.subject)
                .setHtml(htmlToSend);

            try {
                await mailerSend.email.send(emailParams);
                console.log("Mail sent:", mailData.subject, "→", mailData.to);
            } catch (sendErr) {
                console.log("MailerSend error:", sendErr);
            }
        });

    } catch (err) {
        console.log("sendMail error:", err);
    }
};

module.exports = {
    sendMail: sendMail,
};
