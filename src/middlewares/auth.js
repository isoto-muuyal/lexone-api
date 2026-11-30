const jwt = require("jsonwebtoken");
const fs = require('fs');
const https = require('https');
const querystring = require('querystring');
const PUB_KEY = fs.readFileSync(__dirname + '/public.pem', 'utf8');
const PRIV_KEY = fs.readFileSync(__dirname + '/key.pem', 'utf8');

const User = require('../models/userModel');


exports.userJwt = async function (req, res, next) {


    const token = req.headers.authorization;
    if (!token) return res.status(200).json({ status_code: 401, message: res.__("Unauthorized access") });
    try {
        const decodedJWT = jwt.verify(token, PUB_KEY, { algorithms: ['RS256'] });
        if ((decodedJWT.userId !== req.body.user_id) || (decodedJWT.userRole !== "user")) {
            return res.status(200).json({ status_code: 401, message: res.__("Invalid Token") });
        }
        let userDetails = await User.findOne({ userId: decodedJWT.userId });
        if(userDetails.status === 0){
            return res.status(200).json({ status_code: 401, message: res.__("Invalid Token") });
        }
        
        deviceToken = userDetails.deviceToken;
        let deviceMatch = await User.countDocuments({ userId: decodedJWT.userId, deviceToken:decodedJWT.deviceToken });
        if (deviceMatch == 0) {
            return res.status(200).json({ status_code: 401, message: res.__("Unauthorized access") });
        }
        // if ((decodedJWT.userId !== req.body.user_id) || (decodedJWT.userRole !== "user")) {
        //     return res.status(200).json({ status_code: 401, message: res.__("Invalid Token") });
        // }
        return next();
    } catch (error) {
        return res.status(200).json({ status_code: 401, message: res.__("Invalid Token") });
    }
};

exports.taskerJwt = async function (req, res, next) {
    
    const token = req.headers.authorization;
    if (!token) return res.status(200).json({ status_code: 401, message: res.__("Unauthorized access2") });
    try {
        const decodedJWT = jwt.verify(token, PUB_KEY, { algorithms: ['RS256'] });
        // const decodedJWT = jwt.verify(token, process.env.JWT_SECRET, {});
        if ((decodedJWT.userId !== req.body.user_id) || (decodedJWT.userRole !== "tasker")) {
            return res.status(200).json({ status_code: 401, message: res.__("Invalid Token") });
        }
        let userDetails = await User.findOne({ userId: decodedJWT.userId });
        if(userDetails.status === 0){
            return res.status(200).json({ status_code: 401, message: res.__("Invalid Token") });
        }
        deviceToken = userDetails.deviceToken;
        let deviceMatch = await User.countDocuments({ userId: decodedJWT.userId, deviceToken:decodedJWT.deviceToken });
        if (deviceMatch == 0) {
            return res.status(200).json({ status_code: 401, message: res.__("Unauthorized access1") });
        }
        return next();
    } catch (error) {
        return res.status(200).json({ status_code: 401, message: res.__("Invalid Token") });
    }
};



exports.signoutJwt = async function (req, res, next) {

    const token = req.headers.authorization;
    if (!token) return res.status(200).json({ status_code: 401, message: res.__("Unauthorized access") });
    try {
        const decodedJWT = jwt.verify(token, PUB_KEY, { algorithms: ['RS256'] });
        // const decodedJWT = jwt.verify(token, process.env.JWT_SECRET, {});
        if ((decodedJWT.userId !== req.body.user_id) || (decodedJWT.userRole !== "tasker")) {
            return res.status(200).json({ status_code: 401, message: res.__("Invalid Token") });
        }
        let userDetails = await User.findOne({ userId: decodedJWT.userId });
        deviceToken = userDetails.deviceToken;
        let deviceMatch = await User.countDocuments({ userId: decodedJWT.userId, deviceToken:decodedJWT.deviceToken });
        
        if (deviceMatch == 0) {
            return res.status(200).json({ status_code: 401, message: res.__("Unauthorized access") });
        }
        return next();
    } catch (error) {
        return res.status(200).json({ status_code: 401, message: res.__("Invalid Token")
    });
    }
};

exports.despachoJwt = async function (req, res, next) {
    const token = req.headers.authorization;
    if (!token) return res.status(200).json({ status_code: 401, message: res.__("Unauthorized access") });
    try {
        const decodedJWT = jwt.verify(token, PUB_KEY, { algorithms: ['RS256'] });
        if (decodedJWT.userRole !== "despacho") {
            return res.status(200).json({ status_code: 401, message: res.__("Invalid Token") });
        }
        let userDetails = await User.findOne({ userId: decodedJWT.userId });
        if (!userDetails || userDetails.status === 0) {
            return res.status(200).json({ status_code: 401, message: res.__("Invalid Token") });
        }
        req.despachoId = decodedJWT.userId;
        return next();
    } catch (error) {
        return res.status(200).json({ status_code: 401, message: res.__("Invalid Token") });
    }
};

exports.adminJwt = async function (req, res, next) {
    const token = req.headers.authorization;
    if (!token) return res.status(200).json({ status_code: 401, message: res.__("Unauthorized access") });
    try {
        const decodedJWT = jwt.verify(token, PUB_KEY, { algorithms: ['RS256'] });
        if (decodedJWT.userRole !== "admin") {
            return res.status(200).json({ status_code: 401, message: res.__("Invalid Token") });
        }
        if (!decodedJWT.exp) {
            return res.status(200).json({ status_code: 401, message: res.__("Invalid Token") });
        }
        let userDetails = await User.findOne({ userId: decodedJWT.userId });
        if (!userDetails || userDetails.status === 0) {
            return res.status(200).json({ status_code: 401, message: res.__("Invalid Token") });
        }
        req.adminId = decodedJWT.userId;
        return next();
    } catch (error) {
        return res.status(200).json({ status_code: 401, message: res.__("Invalid Token") });
    }
};

exports.commonJwt = async function (req, res, next) {
    const token = req.headers.authorization;
    if (!token) return res.status(200).json({ status_code: 401, message: res.__("Unauthorized access") });
    try {
        const decodedJWT = jwt.verify(token, PUB_KEY, { algorithms: ['RS256'] });
        let userDetails;
        let deviceToken;
        if (decodedJWT.userRole == "tasker") {
            userDetails = await User.findOne({ userId: decodedJWT.userId });
            deviceToken = userDetails.deviceToken;
        }
        
        if ((decodedJWT.deviceToken !== deviceToken) && (decodedJWT.userRole == "tasker") ) {
            return res.status(200).json({ status_code: 401, message: res.__("Unauthorized access") });
        }
        // const decodedJWT = jwt.verify(token, process.env.JWT_SECRET, {});
        return next();
    } catch (error) {
        return res.status(200).json({ status_code: 401, message: res.__("Invalid Token") });
    }
};

/** Any signed-in app/web account (client, lawyer, law office) acting on its own data: req.identity. */
exports.identityJwt = async function (req, res, next) {
    const token = req.headers.authorization;
    if (!token) return res.status(200).json({ status_code: 401, message: res.__("Unauthorized access") });
    try {
        const decodedJWT = jwt.verify(token, PUB_KEY, { algorithms: ['RS256'] });
        if (!["user", "tasker", "despacho"].includes(decodedJWT.userRole)) {
            return res.status(200).json({ status_code: 401, message: res.__("Invalid Token") });
        }
        const userDetails = await User.findOne({ userId: decodedJWT.userId });
        if (!userDetails || userDetails.status === 0 || userDetails.status === 2) {
            return res.status(200).json({ status_code: 401, message: res.__("Invalid Token") });
        }
        if (decodedJWT.userRole !== "despacho" && decodedJWT.deviceToken !== userDetails.deviceToken) {
            return res.status(200).json({ status_code: 401, message: res.__("Unauthorized access") });
        }
        req.identity = { id: decodedJWT.userId, role: decodedJWT.userRole };
        return next();
    } catch (error) {
        return res.status(200).json({ status_code: 401, message: res.__("Invalid Token") });
    }
};

/**
 * Client portal ("Mis citas", "Mis casos"): an app/web client (role "user") reading their own data.
 * The client always comes from the token (req.client.id), never from params or body.
 */
exports.clientJwt = async function (req, res, next) {
    const token = req.headers.authorization;
    if (!token) return res.status(200).json({ status_code: 401, message: res.__("Unauthorized access") });
    try {
        const decodedJWT = jwt.verify(token, PUB_KEY, { algorithms: ['RS256'] });
        if (decodedJWT.userRole !== "user") {
            return res.status(200).json({ status_code: 401, message: res.__("Invalid Token") });
        }
        const userDetails = await User.findOne({ userId: decodedJWT.userId });
        if (!userDetails || userDetails.status === 0 || userDetails.status === 2) {
            return res.status(200).json({ status_code: 401, message: res.__("Invalid Token") });
        }
        if (decodedJWT.deviceToken !== userDetails.deviceToken) {
            return res.status(200).json({ status_code: 401, message: res.__("Unauthorized access") });
        }
        req.client = { id: decodedJWT.userId, name: userDetails.name || "" };
        return next();
    } catch (error) {
        return res.status(200).json({ status_code: 401, message: res.__("Invalid Token") });
    }
};

/**
 * Subscription endpoints: a lawyer (tasker) or a law office (despacho) acting on its own
 * subscription. The subscriber always comes from the token, never from the request body,
 * so nobody can start or cancel a subscription for another account.
 */
exports.subscriberJwt = async function (req, res, next) {
    const token = req.headers.authorization;
    if (!token) return res.status(200).json({ status_code: 401, message: res.__("Unauthorized access") });
    try {
        const decodedJWT = jwt.verify(token, PUB_KEY, { algorithms: ['RS256'] });
        if (!["tasker", "despacho"].includes(decodedJWT.userRole)) {
            return res.status(200).json({ status_code: 401, message: res.__("Invalid Token") });
        }
        const userDetails = await User.findOne({ userId: decodedJWT.userId });
        if (!userDetails || userDetails.status === 0 || userDetails.status === 2) {
            return res.status(200).json({ status_code: 401, message: res.__("Invalid Token") });
        }
        if (decodedJWT.userRole === "tasker" && decodedJWT.deviceToken !== userDetails.deviceToken) {
            return res.status(200).json({ status_code: 401, message: res.__("Unauthorized access") });
        }
        req.subscriber = { id: decodedJWT.userId, role: decodedJWT.userRole };
        return next();
    } catch (error) {
        return res.status(200).json({ status_code: 401, message: res.__("Invalid Token") });
    }
};

exports.createJwt = function (userInfo, options) {
    if(userInfo.status == '0')
        return 401;

    if (userInfo.name && userInfo.id && userInfo.role) {
        const signOptions = { algorithm: 'RS256' };
        if (options && options.expiresIn) {
            signOptions.expiresIn = options.expiresIn;
        }
        return jwt.sign({ "userName": userInfo.name, "userId": userInfo.userId, "userRole": userInfo.role, "deviceToken": userInfo.deviceToken }, PRIV_KEY, signOptions);
    }
};


// exports.createJwt = function (userInfo) {
//     if (userInfo.status == '0') {
//         return 401;
//     }

//     if (userInfo.name && userInfo.id && userInfo.role) {
//         const token = jwt.sign(
//             {
//                 "userName": userInfo.name,
//                 "userId": userInfo.userId,
//                 "userRole": userInfo.role,
//                 "deviceToken": userInfo.deviceToken
//             },
//             PRIV_KEY,
//             { algorithm: 'RS256', audience: 'https://oauth2.googleapis.com/token' }
//             // { algorithm: 'RS256', expiresIn: '12h', audience: 'https://oauth2.googleapis.com/token' }
//         );
//         return token;
//     }
// };




// exports.getAccessToken = async function(userInfo) {
//     const jwtToken = exports.createJwt(userInfo);
//     console.log("Access token2");
//     console.log(jwtToken);
//     if (jwtToken === 401) {
//         throw new Error('User status is inactive.');
//     }

//     const tokenEndpoint = 'https://oauth2.googleapis.com/token';
//     const clientEmail = 'firebase-adminsdk-w7ii6@modular-bucksaw-421523.iam.gserviceaccount.com';
//     const scope = 'https://www.googleapis.com/auth/firebase.messaging';

//     const postData = querystring.stringify({
//         grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
//         assertion: jwtToken,
//         client_id: clientEmail,
//         scope: scope
//     });

//     const options = {
//         hostname: 'oauth2.googleapis.com',
//         port: 443,
//         path: '/token',
//         method: 'POST',
//         headers: {
//             'Content-Type': 'application/x-www-form-urlencoded',
//             'Content-Length': postData.length
//         }
//     };

//     return new Promise((resolve, reject) => {
//         const req = https.request(options, (res) => {
//             let data = '';

//             res.on('data', (chunk) => {
//                 data += chunk;
//             });

//             res.on('end', () => {
//                 try {
//                     const responseData = JSON.parse(data);
//                     if (responseData.error) {
//                         reject(new Error(`Error: ${responseData.error}`));
//                     } else {
//                         console.log("Access token1");
//                         console.log(responseData.access_token);
//                         resolve(responseData.access_token);
//                     }
//                 } catch (error) {
//                     reject(error);
//                 }
//             });
//         });

//         req.on('error', (error) => {
//             reject(error);
//         });

//         req.write(postData);
//         req.end();
//     });
// };






