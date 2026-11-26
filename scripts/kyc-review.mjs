#!/usr/bin/env node
// Manual identity review, run on the server by a trusted member of staff.
//
//   node scripts/kyc-review.mjs list [status|all]
//   node scripts/kyc-review.mjs show <email>
//   node scripts/kyc-review.mjs export <email> <empty-folder>     decrypts the documents so you can look at them
//   node scripts/kyc-review.mjs approve <email>
//   node scripts/kyc-review.mjs changes <email> "what to fix"
//   node scripts/kyc-review.mjs reject  <email> "reason"
//
// It reads the same AUTH_DATA_DIR and AUTH_ENCRYPTION_KEY as the site (node --env-file=.env.local scripts/kyc-review.mjs …).
// Run it from the project folder. Exported files are plain copies of identity documents: delete them when you are done.
import { mkdir, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { decide, exportDocuments, listAccounts, showAccount } from '../src/lib/server/review.js';

const [command, email, extra] = process.argv.slice(2);
const EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'application/pdf': 'pdf' };

try {
  if (command === 'list') console.table(await listAccounts(email || 'pending_review'));
  else if (command === 'show') console.log(JSON.stringify(await showAccount(email), null, 2));
  else if (command === 'export' && extra) {
    await mkdir(extra, { recursive: true, mode: 0o700 });
    if ((await readdir(extra)).length) throw new Error('Choose an empty folder');
    for (const doc of await exportDocuments(email)) {
      const file = path.join(extra, `${doc.kind}.${EXT[doc.type] || 'bin'}`);
      await writeFile(file, doc.buffer, { mode: 0o600, flag: 'wx' });
      console.log(file);
    }
    console.log('Delete these files after the review.');
  } else if (['approve', 'changes', 'reject'].includes(command)) console.log(await decide(email, command, extra || ''));
  else {
    console.log('Usage: node scripts/kyc-review.mjs list|show|export|approve|changes|reject  (see the comment at the top of this file)');
    process.exitCode = 1;
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
