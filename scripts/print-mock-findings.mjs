import { devPath } from './lib/dev-files.cjs';
import fs from 'fs';

const auditPath = devPath('audits', 'mock_data_audit.json');
if (fs.existsSync(auditPath)) {
  const data = JSON.parse(fs.readFileSync(auditPath, 'utf-8'));

  console.log('=== HARDCODED / MOCK DATA AUDIT IN CODEBASE ===\n');

  for (const item of data) {
    console.log(`📁 File: ${item.file}`);
    if (item.isMockFile) console.log(`   ⚠️ Identified as dedicated mock file`);
    item.findings.forEach(f => {
      console.log(`   - Line ${f.line}: ${f.snippet}`);
    });
    console.log('');
  }
}
