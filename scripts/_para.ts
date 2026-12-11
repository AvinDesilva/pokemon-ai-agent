import { readFileSync } from 'node:fs';
import { parseLog } from '../src/engine/parser';
import { replay } from '../src/engine/game';
const parsed = parseLog(readFileSync(process.argv[2], 'utf8'));
const snaps = replay(parsed);
let last = '';
for (const sn of snaps) {
  const e = parsed.events[sn.eventIdx];
  const st = Object.entries(sn.sides).map(([n, sd]) => `${n.slice(0, 4)}:${sd.active?.name ?? '-'}[${[sd.active?.status, ...(sd.active?.markers ?? [])].filter(Boolean)}]`).join(' | ');
  if (st !== last) { console.log(String(e?.line ?? sn.eventIdx).padStart(4), (e?.raw ?? '').slice(0, 60).padEnd(60), st); last = st; }
}
