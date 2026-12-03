const fs = require('node:fs');
const path = require('node:path');

const devFilesDir = path.resolve(__dirname, '..', '..', 'Dev Files');

function devPath(...parts) {
  return path.join(devFilesDir, ...parts);
}

function devOutputPath(...parts) {
  const output = devPath(...parts);
  fs.mkdirSync(path.dirname(output), { recursive: true });
  return output;
}

module.exports = { devPath, devOutputPath };
