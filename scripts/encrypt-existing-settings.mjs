import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { encryptSettingsSecrets, decryptSettingsSecrets } from '../apps/backend/src/services/settingsSecrets.js';

const require = createRequire(new URL('../apps/backend/package.json', import.meta.url));
require('dotenv').config({ path: fileURLToPath(new URL('../apps/backend/.env', import.meta.url)), quiet: true });
require('dotenv').config({ path: fileURLToPath(new URL('../.env', import.meta.url)), quiet: true });
const { Pool } = require('pg');
const apply = process.argv.includes('--apply');
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: {
    rejectUnauthorized: process.env.PG_SSL_REJECT_UNAUTHORIZED !== 'false',
    ...(process.env.PG_SSL_CA ? { ca: process.env.PG_SSL_CA } : {}),
  },
  max: 1,
  connectionTimeoutMillis: 5000,
});
let client;
try {
  if (!process.env.DATABASE_URL) throw new Error('Missing database configuration');
  client = await pool.connect();
  await client.query('BEGIN');
  const { rows } = await client.query(`SELECT id, site_config FROM public.app_settings
    WHERE site_config IS NOT NULL ${apply ? 'FOR UPDATE' : ''}`);
  let changed = 0;
  for (const { id, site_config: config } of rows) {
    const encrypted = encryptSettingsSecrets(config);
    if (JSON.stringify(encrypted) === JSON.stringify(config)) continue;
    if (JSON.stringify(decryptSettingsSecrets(encrypted)) !== JSON.stringify(decryptSettingsSecrets(config))) {
      throw new Error('Settings round-trip failed');
    }
    if (apply) await client.query('UPDATE public.app_settings SET site_config=$1 WHERE id=$2', [encrypted, id]);
    changed++;
  }
  await client.query(apply ? 'COMMIT' : 'ROLLBACK');
  console.log(`${apply ? 'Encrypted' : 'Would encrypt'} settings in ${changed} row(s).`);
} catch (error) {
  if (client) await client.query('ROLLBACK').catch(() => {});
  const code = /^[A-Z0-9_]{4,50}$/.test(error.code || '') ? ` (${error.code})` : '';
  console.error(`Settings encryption check failed${code}. Verify database access and the application encryption key.`);
  process.exitCode = 1;
} finally {
  client?.release();
  await pool.end();
}
