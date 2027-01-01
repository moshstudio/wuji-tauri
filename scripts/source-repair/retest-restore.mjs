import { readFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { installDomShim } from './lib/dom-shim.mjs';
import { testOneContent } from './lib/runner.mjs';
/** pnpm exec tsx --tsconfig scripts/source-repair/tsconfig.runner.json scripts/source-repair/retest-restore.mjs */
import './lib/register-hooks.mjs';

process.env.SOURCE_REPAIR_TIMEOUT_MS ||= '25000';
installDomShim();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../..');
const FIX_ROOT = path.join(REPO_ROOT, 'tmp/source-repair/2026-11-26/fixed-restore');

const jobs = [
  { sid: '68bc3eb929df152e1b640b4b', cid: '69afedc7b2e8d4a64ddc6d5d', name: '滴答影视', type: 'video', sn: '影视' },
  { sid: '68b947fd8111de3512c7645d', cid: '68b950b48111de3512c76500', name: 'goda漫画', type: 'comic', sn: '漫画' },
  { sid: '68b947fd8111de3512c7645d', cid: '6a006be55f43590b72425115', name: '图库漫画', type: 'comic', sn: '漫画' },
  { sid: '68b947fd8111de3512c7645d', cid: '6a75da48282acc912c150006', name: '漫画搬', type: 'comic', sn: '漫画' },
  { sid: '68adbb030a134494660c5193', cid: '6a709a57282acc912c140fff', name: '图鉴社', type: 'photo', sn: '写真' },
  { sid: '68a4280eed3b2fc226511d76', cid: '6a9cb8f675e2abf23a1f2161', name: '微博美女', type: 'photo', sn: '默认源' },
];

for (const j of jobs) {
  const code = readFileSync(path.join(FIX_ROOT, j.sid, `${j.cid}.js`), 'utf8');
  const rows = await testOneContent({
    type: j.type,
    name: j.name,
    id: j.cid,
    code,
    sourceId: j.sid,
    sourceName: j.sn,
  });
  const summary = rows.reduce(
    (acc, r) => {
      acc[r.status] += 1;
      return acc;
    },
    { passed: 0, failed: 0, skipped: 0 },
  );
  const fails = rows.filter(r => r.status === 'failed');
  console.log(
    JSON.stringify({
      contentId: j.cid,
      name: j.name,
      ...summary,
      fails: fails.map(f => `${f.method}: ${f.error}`),
    }),
  );
}
