const pool = require('../src/config/database');
const { initDatabase, seedData } = require('../src/config/dbInit');
const sensitiveWords = require('../src/services/sensitiveWordService');

async function main() {
  await initDatabase();
  await seedData();
  await sensitiveWords.init();
}

main().catch((error) => {
  console.error('[Migration]', error.message);
  process.exitCode = 1;
}).finally(() => pool.end());
