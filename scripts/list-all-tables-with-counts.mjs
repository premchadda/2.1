import { fileURLToPath } from 'url';
import path from 'path';
import fs from 'fs';
import pg from 'pg';
import { buildPgSslConfig } from "./lib/pg-ssl.mjs";

const { Client } = pg;
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

const envPath = path.join(rootDir, 'apps', 'backend', '.env');
if (fs.existsSync(envPath)) {
  const envContent = fs.readFileSync(envPath, 'utf-8');
  for (const line of envContent.split('\n')) {
    const trimmed = line.trim();
    if (trimmed && !trimmed.startsWith('#')) {
      const eqIdx = trimmed.indexOf('=');
      if (eqIdx !== -1) {
        const key = trimmed.substring(0, eqIdx).trim();
        let val = trimmed.substring(eqIdx + 1).trim();
        if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
          val = val.slice(1, -1);
        }
        if (!process.env[key]) {
          process.env[key] = val;
        }
      }
    }
  }
}

(async () => {
  const client = new Client({
    connectionString: process.env.DATABASE_URL,
    ssl: buildPgSslConfig(process.env.DATABASE_URL)
  });
  await client.connect();

  try {
    const res = await client.query(`
      SELECT table_name 
      FROM information_schema.tables 
      WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
      ORDER BY table_name;
    `);

    const tableList = [];
    for (const row of res.rows) {
      try {
        const cRes = await client.query(`SELECT COUNT(*)::int as c FROM "${row.table_name}";`);
        tableList.push({ name: row.table_name, count: cRes.rows[0].c });
      } catch (e) {
        tableList.push({ name: row.table_name, count: 0, error: e.message });
      }
    }

    console.log(JSON.stringify(tableList, null, 2));

  } catch (err) {
    console.error(err);
  } finally {
    await client.end();
  }
})();
