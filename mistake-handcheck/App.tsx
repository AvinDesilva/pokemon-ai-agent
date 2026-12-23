// The single-file hand-check's page. The turns and their games' logs come from turns.json, made by
// scripts/mistake-handcheck-data.ts. The file stays out of the repo (it holds fullbench logs), so without it the page
// says how to make it.
import { useState } from 'react';
import { HandCheck, Intro, type Turn } from '../src/handcheck/HandCheck';
import { artifactStore } from './store';

type Data = { turns: Omit<Turn, 'log'>[]; logs: Record<string, string> };
const DATA = Object.values(import.meta.glob<Data>('./turns.json', { eager: true, import: 'default' }))[0] ?? { turns: [], logs: {} };
const TURNS: Turn[] = DATA.turns.map(({ n, game, seq, arch }) => ({ n, game, seq, arch, log: DATA.logs[game] }));

export function App() {
  const [store] = useState(artifactStore);
  if (!TURNS.length) return <main className="hc-wrap"><p className="hc-card">No turns to check: make mistake-handcheck/turns.json with scripts/mistake-handcheck-data.ts, then build again.</p></main>;
  return <main><HandCheck turns={TURNS} store={store} localKey="mistake-check-v1" intro={<Intro count={TURNS.length} />} /></main>;
}

