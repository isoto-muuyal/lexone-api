const { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');

const client = new S3Client({ region: process.env.AWS_REGION || 'us-east-2' });
const BUCKET = () => process.env.S3_BUCKET_NAME;

exports.upload = async function (key, buffer, contentType) {
    await client.send(new PutObjectCommand({
        Bucket: BUCKET(),
        Key: key,
        Body: buffer,
        ContentType: contentType || 'application/octet-stream',
        ServerSideEncryption: 'AES256',
    }));
};

// Returns a pre-signed URL valid for `expiresIn` seconds (default 15 min)
exports.getSignedDownloadUrl = async function (key, originalFilename, expiresIn = 900) {
    const disposition = originalFilename
        ? `attachment; filename="${originalFilename.replace(/"/g, '_')}"`
        : 'attachment';
    return getSignedUrl(client, new GetObjectCommand({
        Bucket: BUCKET(),
        Key: key,
        ResponseContentDisposition: disposition,
    }), { expiresIn });
};

exports.deleteObject = async function (key) {
    await client.send(new DeleteObjectCommand({ Bucket: BUCKET(), Key: key }));
};
