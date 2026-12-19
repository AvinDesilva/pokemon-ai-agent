// Engine version numbers, assigned at merge (docs/engine-versions.md):
//
//   npx tsx scripts/engine-version.ts status                 # the number on this checkout, and any pending changes
//   npx tsx scripts/engine-version.ts check --base <ref>     # a PR's rules (run by the Tests workflow on PRs)
//   npx tsx scripts/engine-version.ts finalize [--date YYYY-MM-DD] [--message-file f]
//
// finalize gives each pending change in src/engine/changes/ the next ENGINE_VERSION, in the order the changes reached
// this branch, moves its text into policy.ts's changelog, puts the number in place of its ENGINE_NEXT:<slug>
// placeholders and deletes its file. .github/workflows/engine-version.yml runs it on main after a merge and commits the
// result; it can also be run by hand on an up-to-date main. It changes files only; it doesn't commit.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import {
  CHANGES_README, applyChange, changelogProblems, engineVersion, fillPlaceholders, parseChange, placeholderSlugs,
  type PendingChange,
} from '../src/engine/versioning';
import { CHANGES_DIR, POLICY, pendingSlugs } from './engine-stamp';

const git = (...a: string[]) => execFileSync('git', a, { encoding: 'utf8', maxBuffer: 64 << 20, stdio: ['ignore', 'pipe', 'ignore'] });
// Run from the repository root. Outside a git checkout (a deploy build without .git) run from where it was started.
try { process.chdir(git('rev-parse', '--show-toplevel').trim()); } catch { /* not a git checkout */ }
const args = process.argv.slice(2);
const opt = (k: string) => (args.includes(k) ? args[args.indexOf(k) + 1] : undefined);

const readChange = (slug: string): PendingChange => parseChange(slug, readFileSync(`${CHANGES_DIR}/${slug}.md`, 'utf8'));

/**
 * Tracked text files, for placeholders. The card data and other big files can't hold one, so they are skipped. Outside
 * a git checkout only policy.ts, which is all a deploy build needs numbered.
 */
function trackedText(): string[] {
  let files: string[];
  try { files = git('ls-files', '-z').split('\0'); } catch { return [POLICY]; }
  return files.filter(f => f && existsSync(f) && !f.startsWith(`${CHANGES_DIR}/`)).filter(f => {
    const b = readFileSync(f);
    return b.length < 4 << 20 && !b.includes(0);
  });
}

/** Pending slugs in the order their files reached this branch (first-parent history), with the PR that added each. */
function mergeOrder(slugs: string[]): { slug: string; pr?: number }[] {
  const added = new Map<string, { at: number; pr?: number }>();
  let n = 0, pr: number | undefined;
  try {
    for (const line of git('log', '--first-parent', '--reverse', '--diff-filter=A', '--format=@@%s', '--name-only', '--', CHANGES_DIR).split('\n')) {
      if (line.startsWith('@@')) { const m = /\(#(\d+)\)\s*$/.exec(line) ?? /^@@Merge pull request #(\d+)/.exec(line); pr = m ? Number(m[1]) : undefined; continue; }
      const m = new RegExp(`^${CHANGES_DIR}/(.+)\\.md$`).exec(line.trim());
      // A name used again after an earlier change of that name was numbered: the latest add is the pending one.
      if (m) added.set(m[1], { at: n++, pr });
    }
  } catch { /* not a git checkout: name order */ }
  const at = (s: string) => added.get(s)?.at ?? Infinity;
  return [...slugs].sort((a, b) => at(a) - at(b) || a.localeCompare(b)).map(slug => ({ slug, pr: added.get(slug)?.pr }));
}

/** The changelog and the ENGINE_VERSION line: what a PR must leave as it is. */
function versionBlock(src: string): string {
  const at = src.search(/^export const ENGINE_VERSION = /m);
  return src.slice(src.lastIndexOf('/**', at), src.indexOf('\n', at));
}

function status() {
  const src = readFileSync(POLICY, 'utf8'), pending = pendingSlugs();
  console.log(`ENGINE_VERSION ${engineVersion(src)}${pending.length ? `; pending (numbered at merge): ${pending.join(', ')}` : ''}`);
}

function check(base: string) {
  const errors: string[] = [];
  const src = readFileSync(POLICY, 'utf8');
  errors.push(...changelogProblems(src).map(p => `policy.ts: ${p}`));
  const baseSrc = git('show', `${base}:${POLICY}`);
  const pending = pendingSlugs();
  const before = new Set(git('ls-tree', '--name-only', base, `${CHANGES_DIR}/`).split('\n')
    .map(f => /([^/]+)\.md$/.exec(f)?.[1]).filter((s): s is string => !!s && `${s}.md` !== CHANGES_README));
  // A PR that numbers changes by hand, as the workflow would (the fallback in docs/engine-versions.md): it deletes the
  // change files it numbers, raises ENGINE_VERSION by as many, and only adds entries after the base's changelog.
  const numbered = [...before].filter(s => !pending.includes(s));
  const baseBlock = versionBlock(baseSrc), block = versionBlock(src);
  const finalizes = numbered.length > 0 && engineVersion(src) === engineVersion(baseSrc) + numbered.length
    && block.startsWith(baseBlock.slice(0, baseBlock.lastIndexOf(' */')));
  if (block !== baseBlock && !finalizes) {
    errors.push(`policy.ts: ENGINE_VERSION or its changelog differs from ${base}. A PR doesn't number itself: put the changelog text in ` +
      `${CHANGES_DIR}/<slug>.md and leave policy.ts's version block as it is on main (docs/engine-versions.md).`);
  }
  const added = pending.filter(s => !before.has(s));
  if (added.length > 1) errors.push(`${CHANGES_DIR}: this PR adds ${added.length} changes (${added.join(', ')}); one engine change per PR`);
  for (const s of pending) { try { readChange(s); } catch (e) { errors.push((e as Error).message); } }
  for (const f of [...trackedText(), ...pending.map(s => `${CHANGES_DIR}/${s}.md`)]) {
    for (const s of placeholderSlugs(readFileSync(f, 'utf8'))) if (!pending.includes(s)) errors.push(`${f}: ENGINE_NEXT:${s} names no pending change in ${CHANGES_DIR}/`);
  }
  if (errors.length) { for (const e of errors) console.error(`✗ ${e}`); process.exit(1); }
  console.log(`✓ engine version rules hold (ENGINE_VERSION ${engineVersion(src)}${added.length ? `; this PR adds the change "${added[0]}", numbered at merge` : ''})`);
}

function finalize(date: string, messageFile?: string) {
  const order = mergeOrder(pendingSlugs());
  if (!order.length) { console.log('No pending engine changes.'); return; }
  const files = trackedText().map(f => ({ f, text: readFileSync(f, 'utf8') }));
  const policy = files.find(x => x.f === POLICY)!;
  const subjects: string[] = [], versions: number[] = [];
  for (const { slug, pr } of order) {
    const change = readChange(slug);
    const r = applyChange(policy.text, change, date, pr ? `PR #${pr}` : undefined);
    policy.text = r.src;
    versions.push(r.version);
    for (const x of files) x.text = fillPlaceholders(x.text, slug, r.version);
    subjects.push(`Engine ${r.version}: ${fillPlaceholders(change.title, slug, r.version)}${pr ? ` (#${pr})` : ''}`);
    console.log(`${slug} -> ${r.version}`);
  }
  // A change's text can name another pending change that was numbered after it: fill every number everywhere once more.
  const fillAll = (t: string) => order.reduce((acc, { slug }, i) => fillPlaceholders(acc, slug, versions[i]), t);
  for (const x of files) x.text = fillAll(x.text);
  for (let i = 0; i < subjects.length; i++) subjects[i] = fillAll(subjects[i]);
  for (const x of files) if (x.text !== readFileSync(x.f, 'utf8')) writeFileSync(x.f, x.text);
  for (const { slug } of order) rmSync(`${CHANGES_DIR}/${slug}.md`);
  const message = subjects.length === 1 ? subjects[0]
    : `Engine ${subjects.map(s => /^Engine (\d+)/.exec(s)![1]).join(', ')}: number the merged changes\n\n${subjects.join('\n')}`;
  if (messageFile) writeFileSync(messageFile, `${message}\n`);
}

const cmd = args[0];
if (cmd === 'status') status();
else if (cmd === 'check') check(opt('--base') ?? 'origin/main');
else if (cmd === 'finalize') finalize(opt('--date') ?? new Date().toISOString().slice(0, 10), opt('--message-file'));
else { console.error('Usage: npx tsx scripts/engine-version.ts status | check --base <ref> | finalize [--date YYYY-MM-DD] [--message-file f]'); process.exit(1); }
