const mailersend = require('mailersend');

// send mail to recipients, using mailersend. Libreria para produccion.
sendmailMailersend = async function (mailData) {
    console.log('>>> sendmailMailersend called with:', JSON.stringify(mailData));

    try {
        const mailerSend = new mailersend.MailerSend({
            apiKey: process.env.MAILERSEND_API_KEY
        });

        const sentFrom = new mailersend.Sender('no-reply@tudofyapp.com', 'TudofyApp');
        const recipients = [
            new mailersend.Recipient(mailData.to, "Usuario")
        ];

        console.log('>>> Preparing email to:', mailData.to);

        const emailParams = new mailersend.EmailParams()
            .setFrom(sentFrom)
            .setTo(recipients)
            .setReplyTo(sentFrom)
            .setSubject(mailData.subject)
            .setHtml(
                '<img src="https://tudofyapp.com/media/admin_assets/logo.png">'
                + '<br> <h1>' + mailData.title + '</h1>'
                + '<br>' + mailData.message
                + "<br>" + mailData.message_details)
            .setText(".");

        console.log('>>> Sending email via MailerSend...');
        const response = await mailerSend.email.send(emailParams);
        console.log('>>> Email sent successfully:', response);
        return response;
    } catch (error) {
        console.error('>>> Error sending email:', error);
        throw error;
    }
}

module.exports = {
    sendMail: sendmailMailersend,
    sendpasswordMail: sendmailMailersend,
};
