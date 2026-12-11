const fs = require('fs');
const path = require('path');
const cloudinary = require('cloudinary').v2;
const env = require('./env');
const ApiError = require('../utils/ApiError');

function isCloudinaryConfigured() {
  return (
    Boolean(env.cloudinary.cloudName) &&
    Boolean(env.cloudinary.apiKey) &&
    Boolean(env.cloudinary.apiSecret) &&
    env.cloudinary.cloudName !== 'your_cloud_name'
  );
}

if (isCloudinaryConfigured()) {
  cloudinary.config({
    cloud_name: env.cloudinary.cloudName,
    api_key: env.cloudinary.apiKey,
    api_secret: env.cloudinary.apiSecret,
    secure: true,
  });
}

/**
 * Upload a compressed image buffer to Cloudinary when configured,
 * or to local disk (/uploads/housekeeping) in dev mode when ALLOW_LOCAL_UPLOADS=true.
 */
async function uploadBufferToCloudinary(buffer, { folder, publicId }) {
  if (!isCloudinaryConfigured()) {
    if (env.nodeEnv === 'test') {
      return {
        secure_url: `https://res.cloudinary.com/test-cloud/image/upload/v1/${folder}/${publicId}.jpg`,
        public_id: `${folder}/${publicId}`,
        bytes: buffer.length,
        width: 1280,
        height: 960,
      };
    }

    if (env.allowLocalUploads) {
      const uploadDir = path.resolve(__dirname, '../../uploads/housekeeping');
      fs.mkdirSync(uploadDir, { recursive: true });
      const safeName = `${publicId.replace(/[^a-zA-Z0-9_-]/g, '_')}.jpg`;
      const filePath = path.join(uploadDir, safeName);
      fs.writeFileSync(filePath, buffer);
      return {
        secure_url: `${env.serverPublicUrl}/uploads/housekeeping/${safeName}`,
        public_id: `local/${safeName}`,
        bytes: buffer.length,
        width: 0,
        height: 0,
      };
    }

    throw new ApiError(
      503,
      'Cloudinary credentials are not configured. Set CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET in server/.env'
    );
  }

  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      {
        folder,
        public_id: publicId,
        resource_type: 'image',
        overwrite: true,
      },
      (error, result) => {
        if (error) return reject(new ApiError(502, `Cloudinary upload failed: ${error.message}`));
        resolve(result);
      }
    );
    stream.end(buffer);
  });
}

module.exports = { cloudinary, isCloudinaryConfigured, uploadBufferToCloudinary };
