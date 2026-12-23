// The cards the player can look at in a real game, beside the mat: their own deck list, and both discard piles. They
// follow the board shown, step by step. Fullbench games carry no deck list, so the list is every card the log shows
// for the player over the whole game, at the most copies seen at once: a floor for their 60.
import { useState } from 'react';
import type { Analysis } from '../src/engine/analyze';
import type { Side, Snapshot } from '../src/engine/game';
import { KINDS, count, kindOf, placeCards, type Kind } from './deck';
import { energyColor } from '../src/components/energy';

function Pip({ name, kind }: { name: string; kind: Kind }) {
  return kind === 'Energy' ? <span className="pip" style={{ background: energyColor(name) }} /> : null;
}

function DeckList({ a, snap }: { a: Analysis; snap: Snapshot }) {
  const side = snap.sides[a.user];
  const { rows, known } = placeCards(a, side, snap.stadium);
  const cell = (v: number) => (v ? v : <span className="muted">·</span>);
  return (
    <>
      <p className="muted small">{known} of 60 cards known: every card the log shows for the player over the whole game. The rest of the list never appeared. "Deck or Prizes" is what's left of each card on this board.</p>
      <table className="hc-deck">
        <thead><tr><th>Card</th><th>List</th><th>Hand</th><th>In play</th><th>Discard</th><th>Deck or Prizes</th></tr></thead>
        {KINDS.map(k => {
          const rs = rows.filter(r => r.kind === k);
          return rs.length ? (
            <tbody key={k}>
              <tr className="hc-deck-kind"><th colSpan={6}>{k} <span className="muted">{rs.reduce((s, r) => s + r.list, 0)}</span></th></tr>
              {rs.map(r => (
                <tr key={r.name} className={r.rest ? '' : 'hc-gone'}>
                  <td><Pip name={r.name} kind={r.kind} /> {r.name}</td><td>{r.list}</td><td>{cell(r.hand)}</td><td>{cell(r.play)}</td><td>{cell(r.discard)}</td><td>{cell(r.rest)}</td>
                </tr>
              ))}
            </tbody>
          ) : null;
        })}
      </table>
    </>
  );
}

function Discard({ a, side }: { a: Analysis; side: Side }) {
  const c = count(side.discard);
  const rows = Object.entries(c).map(([name, n]) => ({ name, n, kind: kindOf(name, a) }));
  if (!rows.length) return <p className="muted small">Empty.</p>;
  return (
    <>
      {KINDS.map(k => {
        const rs = rows.filter(r => r.kind === k).sort((x, y) => y.n - x.n || x.name.localeCompare(y.name));
        return rs.length ? (
          <div key={k} className="rev-group">
            <div className="rev-head">{k} <span className="muted">{rs.reduce((s, r) => s + r.n, 0)}</span></div>
            <ul className="rev-list">{rs.map(r => <li key={r.name}><Pip name={r.name} kind={r.kind} /><span className="rev-name">{r.name}</span>{r.n > 1 && <span className="count">×{r.n}</span>}</li>)}</ul>
          </div>
        ) : null;
      })}
    </>
  );
}

type Tab = 'deck' | 'mine' | 'theirs';
export function DeckPanels({ a, snap }: { a: Analysis; snap: Snapshot }) {
  const [tab, setTab] = useState<Tab>('deck');
  const me = snap.sides[a.user], they = snap.sides[a.opponent];
  if (!me || !they) return null;
  const tabs: [Tab, string][] = [['deck', 'Your deck list'], ['mine', `Your discard (${me.discard.length})`], ['theirs', `Their discard (${they.discard.length})`]];
  return (
    <section className="hc-cards" aria-label="Deck list and discard piles">
      <div className="hc-tabs" role="tablist">
        {tabs.map(([k, label]) => <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{label}</button>)}
      </div>
      {tab === 'deck' && <DeckList a={a} snap={snap} />}
      {tab === 'mine' && <Discard a={a} side={me} />}
      {tab === 'theirs' && <Discard a={a} side={they} />}
    </section>
  );
}
