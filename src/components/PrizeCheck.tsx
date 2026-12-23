// The Prize check: what searching the deck would have told the player about their Prize cards (engine/prizeCheck.ts).
// It opens on request, and only from the player's first deck search on, as in a real game.
import { useMemo, useState, type ReactNode } from 'react';
import type { Analysis } from '../engine/analyze';
import { maybePrized, prizeFacts } from '../engine/prizeCheck';
import { energyColor } from './energy';

const cards = (n: number) => `${n} Prize card${n === 1 ? '' : 's'}`;

function CardList({ counts }: { counts: Record<string, number> }) {
  return (
    <ul className="rev-list">
      {Object.entries(counts).sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0])).map(([n, c]) => (
        <li key={n}>
          {/energy$/i.test(n) && <span className="pip" style={{ background: energyColor(n) }} />}
          <span className="rev-name" title={n}>{n}</span><span className="count">×{c}</span>
        </li>
      ))}
    </ul>
  );
}

export function PrizeCheck({ a, at, canPeek = false, closed }: {
  a: Analysis;
  /** The snapshot looked at (an index into a.snaps). */
  at: number;
  /** Offer the check before the first deck search too: for a player's own game, not for rating a turn fairly. */
  canPeek?: boolean;
  /** Shown under the card while the check is closed. */
  closed?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [peek, setPeek] = useState(false);
  const f = useMemo(() => prizeFacts(a, at), [a, at]);
  const maybe = useMemo(() => maybePrized(a.deck, f), [a, f]);
  const shown = open && (!!f.search || (canPeek && peek));
  const sure = f.prizesLeft - f.unnamed;
  const how = f.search && (f.search.kind === 'ability' || f.search.kind === 'attack' ? f.search.attack : f.search.card);
  const when = f.search && (f.search.turnPlayer === a.user ? `on your turn ${f.search.turn}` : 'earlier');
  return (
    <>
      <section className="card prize-check" aria-label="Prize check">
        <div className="card-title">Prize check <span className="muted small">{f.prizesLeft} left</span></div>
        {f.search
          ? <p className="small">You first searched your deck {when} with {how}, so you could know your Prize cards here.</p>
          : <p className="small">You haven't searched your deck yet, so you couldn't know your Prize cards here.</p>}
        {!shown && (f.search || canPeek) && (
          <button className="btn small" onClick={() => { setOpen(true); if (!f.search) setPeek(true); }}>{f.search ? 'Check Prizes' : 'Show anyway'}</button>
        )}
        {shown && (
          <>
            <div className="rev-group">
              <div className="rev-head">Definitely prized ({sure})</div>
              {sure > 0 ? <CardList counts={f.sure} /> : <p className="small">None that the log can prove.</p>}
              {sure > 0 && <p className="muted small">You took {sure === 1 ? 'it' : 'these'} as {sure === 1 ? 'a Prize' : 'Prizes'} later in the game.</p>}
            </div>
            {f.unnamed > 0 && (
              <div className="rev-group">
                <div className="rev-head">Not known ({f.unnamed})</div>
                <p className="small">
                  {f.takenUnnamed === f.unnamed ? `You took ${cards(f.unnamed)} later without the log naming ${f.unnamed === 1 ? 'it' : 'them'}.`
                    : `The log never shows what ${f.unnamed === 1 ? 'this Prize card was' : `these ${f.unnamed} Prize cards were`}.`}
                  {maybe.length > 0 ? ' Each could be one of these. The odds are for at least one copy.' : a.deck.length ? '' : ' A saved deck list would narrow it down.'}
                </p>
                {maybe.length > 0 && (
                  <ul className="prize-list maybe">
                    {maybe.map(c => (
                      <li key={c.name}>
                        <div className="pl-main"><span className="rev-name">{c.name}</span><span className="muted small">{c.copies} not placed</span></div>
                        <div className="bar"><span style={{ width: `${Math.round(c.pAtLeastOne * 100)}%` }} /></div>
                        <span className="pct">{Math.round(c.pAtLeastOne * 100)}%</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
            <details className="terms">
              <summary>Definitely not prized ({Object.values(f.notPrized).reduce((x, n) => x + n, 0)})</summary>
              <p className="muted small">These copies turn up at some point in the game without coming from the Prizes you have left here.</p>
              <CardList counts={f.notPrized} />
            </details>
            <button className="btn small ghost" onClick={() => { setOpen(false); setPeek(false); }}>Hide</button>
          </>
        )}
      </section>
      {!shown && closed}
    </>
  );
}
