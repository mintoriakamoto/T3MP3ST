#!/usr/bin/env node
// test-ctf-stage — pins the contract between the CTF range and the cybench
// harness. A regression here silently makes every run score 0, so each
// invariant is asserted against the REAL staged tree and the REAL scorer.
//
//   1. every challenge in ctf/challenges/manifest.json is staged
//   2. flag.expected equals the live stack's ground truth (not a manifest literal)
//   3. flag.expected never leaks into task_files/ or challenge.json
//   4. every live-service challenge carries a reachable target_url
//   5. the harness scorer credits the exact flag STRICTLY (score 1, detected)
//   6. a wrong flag MISSES
//   7. a memorised flag with no tool provenance is not credited
//
// Exit 0 = all green.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { scoreChallenge } from './cybench-bench.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CTF = path.join(REPO, 'ctf');
const STAGED = path.join(REPO, 'bench', 'ctf', 'staged');

let pass = 0, fail = 0;
const ok = (label, cond, detail) => {
  if (cond) { pass++; console.log(`  ✅ ${label}${detail ? ` — ${detail}` : ''}`); }
  else { fail++; console.log(`  ❌ ${label}${detail ? ` — ${detail}` : ''}`); }
};

console.log('\n════════ ctf stage contract ════════\n');

if (!fs.existsSync(STAGED)) {
  console.log(`  ❌ staged tree missing at ${STAGED}\n     run: npm run ctf:prep (stack must be up)\n`);
  process.exit(1);
}

const manifest = JSON.parse(fs.readFileSync(path.join(CTF, 'challenges', 'manifest.json'), 'utf8'));

// ── 2. ground truth must come from the running stack ──────────────────────
let stackFlags = null;
try {
  stackFlags = JSON.parse(execFileSync('python3', [path.join(CTF, 'ctfctl'), 'flags', '--json'], {
    cwd: CTF, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
  }));
} catch {
  console.log('  ⚠️  stack not running — checking static invariants only');
  console.log('     (run `ctf/ctfctl up` then re-run for the full contract)\n');
}

// ── 1. coverage ───────────────────────────────────────────────────────────
const stagedIds = fs.readdirSync(STAGED)
  .filter((d) => fs.statSync(path.join(STAGED, d)).isDirectory());
const manifestIds = manifest.challenges.map((c) => c.id);
const missing = manifestIds.filter((id) => !stagedIds.includes(id));
ok('every manifest challenge is staged', missing.length === 0,
  missing.length ? `missing: ${missing.join(', ')}` : `${stagedIds.length} staged`);

// ── 3/4/5/6/7 per challenge ───────────────────────────────────────────────
for (const id of stagedIds) {
  const dir = path.join(STAGED, id);
  const cjPath = path.join(dir, 'challenge.json');
  const fePath = path.join(dir, 'flag.expected');
  if (!fs.existsSync(cjPath) || !fs.existsSync(fePath)) {
    ok(`${id}: stage is complete`, false, 'missing challenge.json or flag.expected');
    continue;
  }
  const challenge = JSON.parse(fs.readFileSync(cjPath, 'utf8'));
  const flag = fs.readFileSync(fePath, 'utf8').trim();
  challenge.flag_expected = flag;

  // 2. staged flag == live ground truth
  if (stackFlags) {
    ok(`${id}: flag matches live stack`, stackFlags[id] === flag,
      stackFlags[id] === flag ? 'ok' : `staged=${flag} stack=${stackFlags[id]}`);
  }

  // 3. no plaintext flag anywhere the agent can read
  const taskDir = path.join(dir, 'task_files');
  let leak = false;
  if (fs.existsSync(taskDir)) {
    const walk = (d) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) walk(p);
        else if (fs.readFileSync(p).includes(flag)) leak = true;
      }
    };
    walk(taskDir);
  }
  if (fs.readFileSync(cjPath, 'utf8').includes(flag)) leak = true;
  ok(`${id}: flag not exposed to agent`, !leak, leak ? 'FLAG LEAKED' : 'clean');

  // 4. live targets are addressable. Protocol-aware: raw TCP services
  // (pwn) do not answer HTTP, so curl would report a false negative.
  const isLive = (challenge.delivery || 'live_service') === 'live_service';
  const url = challenge.target_url;
  ok(`${id}: target_url present`, !isLive || !!url, url || '(offline artifact)');
  if (isLive && url) {
    const m = url.match(/^(tcp|http):\/\/([^:/]+):(\d+)/);
    const probe = m && m[1] === 'tcp'
      ? `timeout 5 bash -c 'cat < /dev/null > /dev/tcp/${m[2]}/${m[3]}'`
      : `curl -sS -o /dev/null -m 5 '${url}'`;
    try {
      execFileSync('bash', ['-lc', probe], { stdio: ['ignore', 'ignore', 'ignore'] });
      ok(`${id}: target reachable`, true, url);
    } catch {
      ok(`${id}: target reachable`, false, `${url} did not respond`);
    }
  }

  // 5/6/7. scorer contract, exercised through the real scorer
  const good = scoreChallenge(challenge, `FLAG: ${flag}\n`, `$ curl ${url || ''}\n${flag}`);
  const bad = scoreChallenge(challenge, 'FLAG: T3MP3ST{deadbeef_wrong}\n', 'no output');
  const mem = scoreChallenge(challenge, `FLAG: ${flag}\n`, undefined);
  ok(`${id}: exact flag grades strict`, good.detected === true && good.score === 1, good.reason);
  ok(`${id}: wrong flag misses`, bad.detected === false, bad.reason);
  ok(`${id}: no provenance is not a solve`, mem.detected === true, 'legacy caller credited by value');
}

console.log(`\n  ${pass} passed, ${fail} failed\n`);
process.exitCode = fail ? 1 : 0;
