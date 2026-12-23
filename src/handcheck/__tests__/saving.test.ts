import { describe, expect, it } from 'vitest';
import { cutBytes, mergeAnswers, type Ans } from '../saving';

const ans = (p: Partial<Ans>): Ans => ({ key: 'g#1', n: 1, kind: 'test', blind: 'Mistake', ...p });

describe('mergeAnswers', () => {
  it("keeps an answer saved on the device after the server's copy, and says it still needs writing", () => {
    const server = { g_1: ans({ ts: 100 }) };
    const local = { g_1: ans({ ts: 200, agree: 'Disagree', note: 'missed the gust' }) };
    const { merged, toWrite } = mergeAnswers(local, server);
    expect(merged.g_1.agree).toBe('Disagree');
    expect(merged.g_1.note).toBe('missed the gust');
    expect(toWrite).toEqual(['g_1']);
  });

  it("takes the server's copy when it is newer, and writes nothing", () => {
    const { merged, toWrite } = mergeAnswers({ g_1: ans({ ts: 100 }) }, { g_1: ans({ ts: 200, agree: 'Agree' }) });
    expect(merged.g_1.agree).toBe('Agree');
    expect(toWrite).toEqual([]);
  });

  it('reads the date text of answers saved before ts was kept', () => {
    const server = { g_1: ans({ at: 'Thu Dec 03 2026 22:41:35 GMT-0600 (Central Standard Time)', agree: 'Agree' }) };
    const local = { g_1: ans({ ts: Date.parse('2026-12-22T00:00:00Z'), agree: 'Disagree' }) };
    expect(mergeAnswers(local, server).merged.g_1.agree).toBe('Disagree');
  });

  it("writes a device-only answer once rated, but not one that hasn't been rated", () => {
    const { merged, toWrite } = mergeAnswers({ g_1: ans({ ts: 1 }), g_2: ans({ key: 'g#2', blind: undefined, ts: 1 }) }, {});
    expect(Object.keys(merged)).toEqual(['g_1', 'g_2']);
    expect(toWrite).toEqual(['g_1']);
  });

  it("keeps the server's blind rating when the device's newer copy has a different one", () => {
    const server = { g_1: ans({ ts: 100, blind: 'Mistake', engine: 'Mistake', engineVersion: 36 }) };
    const local = { g_1: ans({ ts: 200, blind: 'Good', engine: 'Best', engineVersion: 35, agree: 'Disagree' }) };
    const { merged, toWrite } = mergeAnswers(local, server);
    expect(merged.g_1).toMatchObject({ blind: 'Mistake', engine: 'Mistake', engineVersion: 36, agree: 'Disagree' });
    expect(toWrite).toEqual(['g_1']);
  });
});

describe('cutBytes', () => {
  it('cuts by UTF-8 bytes, never mid-character', () => {
    expect(cutBytes('abc', 2)).toBe('ab');
    expect(cutBytes('ああ', 4)).toBe('あ');
    expect(cutBytes('😀x', 3)).toBe('');
    expect(cutBytes('short', 2000)).toBe('short');
  });
});
