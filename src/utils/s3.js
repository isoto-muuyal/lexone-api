const { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');

const client = new S3Client({ region: process.env.AWS_REGION || 'us-east-2' });
const BUCKET = () => process.env.S3_BUCKET_NAME;

function configuredBucket() {
    const bucket = BUCKET();
    if (!bucket || !bucket.trim()) {
        const error = new Error('S3_BUCKET_NAME is not configured');
        error.code = 'S3_BUCKET_NOT_CONFIGURED';
        throw error;
    }
    return bucket.trim();
}

exports.upload = async function (key, buffer, contentType) {
    await client.send(new PutObjectCommand({
        Bucket: configuredBucket(),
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
        Bucket: configuredBucket(),
        Key: key,
        ResponseContentDisposition: disposition,
    }), { expiresIn });
};

exports.deleteObject = async function (key) {
    await client.send(new DeleteObjectCommand({ Bucket: configuredBucket(), Key: key }));
};
