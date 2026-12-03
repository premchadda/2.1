import { devPath } from './lib/dev-files.cjs';
import fs from 'fs';

const reportPath = devPath('audits', 'full_db_missing_data_audit.json');
if (fs.existsSync(reportPath)) {
  const audit = JSON.parse(fs.readFileSync(reportPath, 'utf-8'));
  const testsData = audit.find(a => a.table === 'tests');
  console.log(JSON.stringify(testsData, null, 2));
}
