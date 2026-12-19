// Engine version numbers assigned at merge (docs/engine-versions.md, src/engine/versioning.ts).
import { describe, it, expect } from 'vitest';
import policySrc from '../policy.ts?raw';
import { ENGINE_VERSION } from '../policy';
import {
  CHANGES_README, applyChange, changelogProblems, changelogVersions, engineVersion, fillPlaceholders, parseChange, placeholderSlugs, wrapEntry,
} from '../versioning';

// Built from parts, so this file holds no placeholder that the PR check would read as naming a pending change.
const NEXT = (slug: string) => `ENGINE_NEXT${':'}${slug}`;

const changeFiles = import.meta.glob('../changes/*.md', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

const MINI = [
  '/**',
  ' * Bump whenever the policy changes.',
  ' * 5: first.',
  ' * 6 (2026-12-01; after 5): second,',
  ' *    on two lines.',
  ' */',
  'export const ENGINE_VERSION = 6;',
  'import { x } from "./x";',
  '',
].join('\n');

describe('the changelog in policy.ts', () => {
  it('numbers its entries in order and ends at ENGINE_VERSION', () => {
    expect(engineVersion(policySrc)).toBe(ENGINE_VERSION);
    expect(changelogProblems(policySrc)).toEqual([]);
    expect(changelogVersions(policySrc)[0]).toBe(5);
  });

  it('takes the next pending change as ENGINE_VERSION + 1', () => {
    const r = applyChange(policySrc, { slug: 'x', title: 'X', body: 'a change.' }, '2026-12-20', 'PR #99');
    expect(r.version).toBe(ENGINE_VERSION + 1);
    expect(changelogProblems(r.src)).toEqual([]);
    expect(r.src).toContain(` * ${ENGINE_VERSION + 1} (2026-12-20, PR #99): a change.\n */\nexport const ENGINE_VERSION = ${ENGINE_VERSION + 1};`);
  });
});

describe('pending changes in src/engine/changes', () => {
  it('are all well formed', () => {
    for (const [path, text] of Object.entries(changeFiles)) {
      const name = path.split('/').pop()!;
      if (name === CHANGES_README) continue;
      expect(() => parseChange(name.slice(0, -3), text), name).not.toThrow();
    }
  });
});

describe('applyChange', () => {
  it('adds the entry before the comment ends and raises the number', () => {
    const r = applyChange(MINI, { slug: 'y', title: 'Y', body: 'third.' }, '2026-12-20');
    expect(r.version).toBe(7);
    expect(r.src).toBe(MINI.replace(' */\nexport const ENGINE_VERSION = 6;', ' * 7 (2026-12-20): third.\n */\nexport const ENGINE_VERSION = 7;'));
  });

  it('numbers two pending changes one after the other', () => {
    const a = applyChange(MINI, { slug: 'a', title: 'A', body: 'first pending.' }, '2026-12-20', 'PR #1');
    const b = applyChange(a.src, { slug: 'b', title: 'B', body: 'second pending.' }, '2026-12-20', 'PR #2');
    expect(b.version).toBe(8);
    expect(changelogVersions(b.src)).toEqual([5, 6, 7, 8]);
    expect(b.src).toMatch(/ \* 7 \(2026-12-20, PR #1\): first pending\.\n \* 8 \(2026-12-20, PR #2\): second pending\.\n \*\/\nexport const ENGINE_VERSION = 8;/);
  });

  it('refuses a changelog that a PR numbered by hand', () => {
    const bumped = MINI.replace('ENGINE_VERSION = 6', 'ENGINE_VERSION = 7');
    expect(changelogProblems(bumped)).toEqual(['the last changelog entry is 6, but ENGINE_VERSION is 7']);
    expect(() => applyChange(bumped, { slug: 'y', title: 'Y', body: 'z' }, '2026-12-20')).toThrow(/ENGINE_VERSION is 7/);
  });

  it('wraps long text at 120 columns with the changelog indent', () => {
    const body = Array.from({ length: 60 }, (_, i) => `word${i}`).join(' ');
    const r = applyChange(MINI, { slug: 'y', title: 'Y', body }, '2026-12-20');
    const entry = r.src.split('\n').filter(l => /word/.test(l));
    expect(entry.length).toBeGreaterThan(2);
    expect(entry.every(l => l.length <= 120)).toBe(true);
    expect(entry.slice(1).every(l => l.startsWith(' *    word'))).toBe(true);
    expect(entry.join(' ').replace(/ \*    /g, '').replace(/^ \* 7 \(2026-12-20\): /, '')).toBe(body);
  });

  it('keeps a word longer than the line whole', () => {
    expect(wrapEntry('ab ', '   ', `${'x'.repeat(30)} y`, 20)).toEqual([`ab ${'x'.repeat(30)}`, '   y']);
  });
});

describe('parseChange', () => {
  it('reads the title and the text', () => {
    expect(parseChange('ogerpon-copies', '# Pick the right copy\n\nwhich copy an attach\nlands on.\n'))
      .toEqual({ slug: 'ogerpon-copies', title: 'Pick the right copy', body: 'which copy an attach\nlands on.' });
  });

  it.each([
    ['Bad_Name', '# T\n\ntext', /lower-case/],
    ['ok', 'no title\n\ntext', /# title/],
    ['ok', '# T\ntext right after', /# title/],
    ['ok', '# T\n\ntext\n## more', /only the first line/],
    ['ok', '# T\n\nends the comment */ early', /\*\//],
    ['ok', '# T\n\n37 (2026-12-20): numbered by hand', /leave the number out/],
  ])('refuses %s: %s', (slug, text, why) => {
    expect(() => parseChange(slug, text)).toThrow(why);
  });
});

describe('placeholders', () => {
  it('fills only the named change', () => {
    const text = `engine ${NEXT('draw-check')} (and ${NEXT('other')}), as in ${NEXT('draw-check')}.`;
    expect(placeholderSlugs(text)).toEqual(['draw-check', 'other']);
    expect(fillPlaceholders(text, 'draw-check', 37)).toBe(`engine 37 (and ${NEXT('other')}), as in 37.`);
  });

  it('ends the name at a character that cannot be in one', () => {
    expect(fillPlaceholders(`v${NEXT('a-b')}: x; ${NEXT('a-b')}.`, 'a-b', 40)).toBe('v40: x; 40.');
  });
});
