#!/usr/bin/env node
const fs = require('fs');
const path = require('path');
const config = require('../lib/config');

function runReset() {
  const snapshotArg = process.argv[2];
  let src = config.paths.seedWorkbook;
  if (snapshotArg) {
    const clean = snapshotArg.replace(/[^a-zA-Z0-9_-]/g, '');
    src = path.join(config.paths.snapshotsDir, `${clean}.xlsx`);
  }
  if (!fs.existsSync(src)) {
    console.error(`[reset] Source workbook missing: ${src}. Run "npm run seed" first.`);
    process.exit(1);
  }
  fs.mkdirSync(config.paths.dataDir, { recursive: true });
  fs.copyFileSync(src, config.paths.demoWorkbook);
  console.log(`[reset] Restored data/demo.xlsx from ${path.relative(config.paths.root, src)}`);
}

if (require.main === module) {
  runReset();
}

module.exports = { runReset };
