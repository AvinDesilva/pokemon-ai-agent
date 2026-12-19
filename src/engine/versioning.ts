// Engine version numbers are assigned when a change merges, not while its PR is open (docs/engine-versions.md).
//
// A PR that can change a label adds one file, src/engine/changes/<slug>.md: a "# title" line, a blank line, then the
// changelog text. It leaves ENGINE_VERSION and the changelog in policy.ts alone. Where it needs the number in a
// comment, a doc or a test name, it writes ENGINE_NEXT:<slug>. After the merge, scripts/engine-version.ts finalize
// (run by .github/workflows/engine-version.yml on main) takes each pending change in merge order, gives it the next
// number, moves its text into the changelog, fills in its placeholders and deletes the file.
//
// Pure string functions only, so the tests can run them without git or the file system.

/** A change's name: lower-case words joined by hyphens, as in its file name. */
export const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** Where a PR needs its own number before it has one. Ends at the first character that can't be in a slug. */
export const PLACEHOLDER = /ENGINE_NEXT:([a-z0-9]+(?:-[a-z0-9]+)*)/g;
/** The changes directory's own README, which isn't a change. */
export const CHANGES_README = 'README.md';

export interface PendingChange { slug: string; title: string; body: string }

const VERSION_LINE = /^export const ENGINE_VERSION = (\d+);$/m;
const ENTRY = /^ \* (\d+)(?: \([^)]*\))?:/gm;

/** Reads a change file. Throws with the reason when it isn't one. */
export function parseChange(slug: string, text: string): PendingChange {
  if (!SLUG.test(slug)) throw new Error(`${slug}.md: the file name must be lower-case words joined by hyphens`);
  const m = /^# (.+)\n\n([\s\S]+)$/.exec(text.replace(/\r\n/g, '\n').trim() + '\n');
  if (!m) throw new Error(`${slug}.md: start with a "# title" line, then a blank line, then the changelog text`);
  const body = m[2].trim();
  if (/^#/m.test(body)) throw new Error(`${slug}.md: only the first line is a heading; the rest is plain changelog text`);
  if (/\*\//.test(body)) throw new Error(`${slug}.md: the text goes in a /** */ comment, so it can't hold "*/"`);
  if (/ENGINE_VERSION\s*=|^\s*\d+\s*[:(]/.test(body)) throw new Error(`${slug}.md: leave the number out; it is given at merge`);
  return { slug, title: m[1].trim(), body };
}

export function engineVersion(policySrc: string): number {
  const all = [...policySrc.matchAll(new RegExp(VERSION_LINE.source, 'gm'))];
  if (all.length !== 1) throw new Error(`policy.ts needs exactly one "export const ENGINE_VERSION = N;" line, found ${all.length}`);
  return Number(all[0][1]);
}

/** The changelog's version numbers, in file order. */
export function changelogVersions(policySrc: string): number[] {
  const end = policySrc.search(VERSION_LINE);
  return [...policySrc.slice(0, end).matchAll(ENTRY)].map(m => Number(m[1]));
}

/** Problems with the changelog itself: numbers out of order, or a last entry that isn't ENGINE_VERSION. */
export function changelogProblems(policySrc: string): string[] {
  const v = engineVersion(policySrc), seen = changelogVersions(policySrc), out: string[] = [];
  for (let i = 1; i < seen.length; i++) if (seen[i] !== seen[i - 1] + 1) out.push(`changelog entry ${seen[i]} follows ${seen[i - 1]}`);
  if (seen.at(-1) !== v) out.push(`the last changelog entry is ${seen.at(-1)}, but ENGINE_VERSION is ${v}`);
  return out;
}

/** Wraps text to the changelog's 120 columns, the first line after `first`, the rest after `rest`. */
export function wrapEntry(first: string, rest: string, text: string, width = 120): string[] {
  const lines: string[] = [];
  let line = first;
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const prefix = lines.length === 0 ? first : rest;
    if (line.length > prefix.length && line.length + 1 + word.length > width) { lines.push(line); line = rest + word; }
    else line += (line.length > prefix.length ? ' ' : '') + word;
  }
  lines.push(line);
  return lines;
}

/**
 * Gives `change` the next number: adds its entry at the end of ENGINE_VERSION's doc comment and raises ENGINE_VERSION.
 * `note` goes in the entry's brackets after the date (for example "PR #93").
 */
export function applyChange(policySrc: string, change: PendingChange, date: string, note?: string): { src: string; version: number } {
  const problems = changelogProblems(policySrc);
  if (problems.length) throw new Error(`policy.ts: ${problems.join('; ')}`);
  const version = engineVersion(policySrc) + 1;
  const at = policySrc.search(VERSION_LINE);
  const close = policySrc.lastIndexOf(' */\n', at);
  if (close < 0 || policySrc.slice(close + 4, at).trim() !== '') throw new Error('policy.ts: ENGINE_VERSION must follow its doc comment');
  const body = fillPlaceholders(change.body, change.slug, version);
  const entry = wrapEntry(` * ${version} (${[date, note].filter(Boolean).join(', ')}): `, ' *    ', body).join('\n') + '\n';
  const src = policySrc.slice(0, close) + entry + policySrc.slice(close, at)
    + policySrc.slice(at).replace(VERSION_LINE, `export const ENGINE_VERSION = ${version};`);
  return { src, version };
}

/** Puts the number in place of `slug`'s placeholders. */
export function fillPlaceholders(text: string, slug: string, version: number): string {
  return text.replace(PLACEHOLDER, (all, s: string) => (s === slug ? String(version) : all));
}

/** The slugs named by placeholders in `text`. */
export function placeholderSlugs(text: string): string[] {
  return [...new Set([...text.matchAll(PLACEHOLDER)].map(m => m[1]))];
}
