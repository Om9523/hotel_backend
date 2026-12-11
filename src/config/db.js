const mongoose = require('mongoose');
const env = require('./env');

let memoryServer = null;

/**
 * Connect to MongoDB using configured URI, or spin up an in-memory instance
 * when USE_IN_MEMORY_DB=true (useful for automated tests and zero-setup demos).
 */
async function connectDB() {
  let uri = env.mongodbUri;

  if (env.useInMemoryDb) {
    const { MongoMemoryServer } = require('mongodb-memory-server');
    memoryServer = await MongoMemoryServer.create();
    uri = memoryServer.getUri();
    console.log('[DB] Using in-memory MongoDB instance');
  }

  mongoose.set('strictQuery', true);
  await mongoose.connect(uri);
  console.log(`[DB] Connected to MongoDB: ${env.useInMemoryDb ? 'memory-server' : uri}`);
  return mongoose.connection;
}

async function disconnectDB() {
  await mongoose.disconnect();
  if (memoryServer) {
    await memoryServer.stop();
    memoryServer = null;
  }
}

module.exports = { connectDB, disconnectDB };
