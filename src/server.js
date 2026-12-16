const http = require('http');
const env = require('./config/env');
const { connectDB } = require('./config/db');
const app = require('./app');
const { initSocket } = require('./services/socketService');
const { startCronJobs } = require('./services/cronService');
const User = require('./models/User');
const { seedDatabase } = require('./seed/seed');
const { seedTourDatabase } = require('./services/tour/tourSeedService');

async function start() {
  await connectDB();

  // Auto-seed when using an ephemeral in-memory database and no users exist yet
  if (env.useInMemoryDb) {
    const userCount = await User.countDocuments();
    if (userCount === 0) {
      await seedDatabase({ silent: false });
    }
  }
  await seedTourDatabase({ silent: false });

  const server = http.createServer(app);
  initSocket(server);
  startCronJobs();

  server.listen(env.port, () => {
    console.log(`[Server] hotel API listening on port ${env.port}`);
  });
}

start().catch((err) => {
  console.error('[Server] Fatal startup error:', err);
  process.exit(1);
});
