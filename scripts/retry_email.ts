// Privileged operator replay of an existing immutable delivery; never creates an email or changes mode.
import { openDb } from '../src/db/client.ts';
import { emailProvider, retryFailed } from '../src/platform/email.ts';

const args = process.argv.slice(2), key = args[0] === '--key' && args.length === 2 ? args[1] : '';
if (!key || key.length > 256) throw new Error('Usage: node scripts/retry_email.ts --key <existing-idempotency-key>');
if (!process.env.DATABASE_URL && !process.env.FIDO_PGLITE_DIR) throw new Error('Configure the existing persistent database before replaying a message.');
const db = await openDb();
try {
  const provider = emailProvider(), outcome = await retryFailed(db,key,provider);
  console.log(JSON.stringify({outcome,mode:provider.mode,simulated:provider.mode==='mock'}));
  if (outcome==='failed') process.exitCode=1;
} finally { await db.close(); }
