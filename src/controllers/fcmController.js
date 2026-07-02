const admin = require("firebase-admin");

if (!admin.apps.length) {
    admin.initializeApp({
        credential: admin.credential.cert({
            project_id: process.env.FIREBASE_PROJECT_ID,
            client_email: process.env.FIREBASE_CLIENT_EMAIL,
            private_key: (process.env.FIREBASE_PRIVATE_KEY || '').replace(/\\n/g, '\n'),
        }),
        databaseURL: "https://lexone-dev-default-rtdb.firebaseio.com"
    });
}

exports.notifyUser = function (deviceToken, msgObj) {
    let msgbody = JSON.parse(msgObj.message);
    let msgData = { "scope": msgObj.scope, "message": msgObj.message };

    let msgNotification = { "notification_data": JSON.stringify(msgData) };
    console.log(msgNotification);
    let message = {
        data: msgNotification,
        notification: {
            title: msgObj.title,
            body: msgbody.message.message
        },
        webpush: {
            headers: {
                Urgency: "high"
            }
        },
        android: {
            priority: "high"
        },
        apns: {
            payload: {
                aps: {
                    alert: {
                        title: msgObj.title,
                        body: msgbody.message.message
                    },
                    sound: "default"
                }
            },
            headers: {
                "apns-priority": "10"
            }
        },
        token: deviceToken
    };

    console.log('Sending message payload:', JSON.stringify(message, null, 2));

    admin.messaging().send(message).then(function (response) {
        console.log('FCM response:', response);
    }).catch(function (error) {
        console.log('FCM error:', error);
    });
};



exports.notifyUsers = function (deviceToken, msgObj) {

    let msgbody = JSON.parse(msgObj.message);
    let msgData = { "scope": msgObj.scope, "message": msgObj.message };

    let msgNotification = { "notification_data": JSON.stringify(msgData) };

    let message = {
        data: msgNotification,
        notification: {
            title: msgObj.title,
            body: msgbody.message.message
        },
        android: {
            priority: "high"
        },
        token: deviceToken,
        
    };
    let topic = 'stripe';

    admin.messaging().subscribeToTopic(message, topic).then(function(response) {
        
        console.log('Successfully subscribed to topic:', response);
    }).catch(function(error) {
        console.log('Error subscribing to topic:', error);
    });
};