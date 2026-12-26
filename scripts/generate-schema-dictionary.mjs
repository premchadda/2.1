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
    const tablesRes = await client.query(`
      SELECT table_name 
      FROM information_schema.tables 
      WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
      ORDER BY table_name;
    `);

    const schemaDictionary = [];

    for (const row of tablesRes.rows) {
      const tName = row.table_name;
      let rowCount = 0;
      try {
        const cRes = await client.query(`SELECT COUNT(*)::int as c FROM "${tName}";`);
        rowCount = cRes.rows[0].c;
      } catch (e) {}

      const colsRes = await client.query(`
        SELECT column_name, data_type, is_nullable, column_default
        FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = $1
        ORDER BY ordinal_position;
      `, [tName]);

      schemaDictionary.push({
        table: tName,
        rowCount,
        columns: colsRes.rows.map(c => ({
          name: c.column_name,
          type: c.data_type,
          nullable: c.is_nullable === 'YES',
          default: c.column_default
        }))
      });
    }

    // Save JSON
    fs.writeFileSync(
      path.join(rootDir, 'scripts', 'full_db_schema_dictionary.json'),
      JSON.stringify(schemaDictionary, null, 2)
    );

    console.log(`Successfully generated schema dictionary for ${schemaDictionary.length} tables.`);

  } catch (err) {
    console.error(err);
  } finally {
    await client.end();
  }
})();
