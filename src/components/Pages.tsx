// The Reviewer's index (pick a game), and the pages for an address with no game or no page behind it.
import type { ReactNode } from 'react';
import type { Analysis } from '../engine/analyze';
import { PATHS, gamePath, linkProps } from '../router';
import { localDate, type GameRecord } from '../library';
import { cleanDeck } from '../meta/archetypes';
import { RotomSays } from './Rotom';
import { SiteBar } from './SiteNav';

/** How many saved games the Reviewer lists (the rest are in Battle logs). */
const RECENT = 8;

function GameLink({ id, title, sub, result }: { id: string; title: ReactNode; sub: ReactNode; result?: 'Win' | 'Loss' | '–' }) {
  return (
    <li className="library-row">
      <div className="lib-main">
        <div>{title}</div>
        <div className="muted small">{result && <span className={`result-chip ${result.toLowerCase()}`}>{result}</span>}{result && ' · '}{sub}</div>
      </div>
      <a className="btn small" {...linkProps(gamePath(id))}>Review</a>
    </li>
  );
}

const outcome = (winner: string | undefined, user: string) => (winner ? (winner === user ? 'Win' : 'Loss') : '–');

/**
 * /reviewer: every game has its own address (/reviewer/<id>), and this page leads to them: the log last reviewed from the
 * home page (when it isn't saved), the most recent saved games, and the sample game.
 */
export function ReviewerIndex({ games, pasted, sampleId, loading, footer }: {
  games: GameRecord[];
  /** The log in the home page's box, when it reads and isn't in the battle logs. */
  pasted?: { id: string; a: Analysis };
  sampleId: string; loading: boolean; footer: ReactNode;
}) {
  const recent = [...games].sort((a, b) => (b.playedOn ?? '').localeCompare(a.playedOn ?? '') || (b.addedAt ?? '').localeCompare(a.addedAt ?? '')).slice(0, RECENT);
  return (
    <main className="review-screen">
      <SiteBar title={<b>Reviewer</b>} sub={<span className="muted"> · pick a game</span>} />
      <section className="page">
        <RotomSays mood="determined" title={<h1 className="page-title">Reviewer</h1>}>
          <p>Pick a game and I'll go through it with you: a summary, the key turns, each turn with the lines I'd suggest, then the full replay.</p>
          <p>Every game has its own address, so you can bookmark one or come back to it. Your games are private: their links only open for you.</p>
        </RotomSays>
        {pasted && (
          <>
            <h2 className="section-title">From the home page</h2>
            <ul className="library">
              <GameLink id={pasted.id} title={<><b>{pasted.a.userDeck || pasted.a.user}</b> <span className="muted">vs</span> {pasted.a.oppDeck || pasted.a.opponent}</>} sub="Not saved to your battle logs" result={outcome(pasted.a.winner, pasted.a.user)} />
            </ul>
          </>
        )}
        <h2 className="section-title">Your battle logs</h2>
        {loading ? <p className="muted">Loading your games…</p> : recent.length ? (
          <ul className="library">
            {recent.map(g => (
              <GameLink
                key={g.id} id={g.id} result={outcome(g.winner, g.user)}
                title={<><b>{cleanDeck(g.userDeck) || g.user}</b> <span className="muted">vs</span> {cleanDeck(g.oppDeck) || g.opponent}</>}
                sub={<>{g.playedOn ?? (g.addedAt ? localDate(new Date(g.addedAt)) : 'No date')} · {g.turns} turns</>}
              />
            ))}
          </ul>
        ) : <p className="muted">No saved games yet.</p>}
        <div className="row gap wrap">
          {games.length > RECENT && <a className="btn ghost" {...linkProps(PATHS.battlelogs)}>All {games.length} battle logs</a>}
          <a className="btn" {...linkProps(PATHS.home)}>Paste a new log</a>
          <a className="btn ghost" {...linkProps(gamePath(sampleId))}>Sample game</a>
        </div>
      </section>
      {footer}
    </main>
  );
}

/** /reviewer/<id> with no game behind it here: another browser's or account's game, a deleted one, or a typo. */
export function GameMissing({ loading, error, footer }: { loading: boolean; error?: string; footer: ReactNode }) {
  return (
    <main className="review-screen">
      <SiteBar title={<b>Reviewer</b>} />
      <section className="page">
        {loading ? (
          <RotomSays mood="standard" title={<h1 className="page-title">Loading…</h1>}><p>Fetching your games. One moment!</p></RotomSays>
        ) : error ? (
          <RotomSays mood="dizzy" title={<h1 className="page-title">Can't read that game</h1>}><p>Bzzt… I couldn't read this game's log.</p><p className="error-text">{error}</p></RotomSays>
        ) : (
          <RotomSays mood="surprised" title={<h1 className="page-title">Game not found</h1>}>
            <p>I can't find that game here. Saved games are private: a link opens only in the browser that saved the game, or when you're signed in to the account that has it. A game you reviewed without saving stays reachable in its tab for your last ten reviews.</p>
          </RotomSays>
        )}
        {!loading && (
          <div className="row gap wrap">
            <a className="btn" {...linkProps(PATHS.battlelogs)}>Battle logs</a>
            <a className="btn ghost" {...linkProps(PATHS.home)}>Paste a log</a>
          </div>
        )}
      </section>
      {footer}
    </main>
  );
}

export function NotFound({ path, footer }: { path: string; footer: ReactNode }) {
  return (
    <main className="review-screen">
      <SiteBar title={<b>Not found</b>} />
      <section className="page">
        <RotomSays mood="dizzy" title={<h1 className="page-title">Wrong turn!</h1>}>
          <p>Bzzt… there's no page at <b>{path}</b>. Try the menu, or head home.</p>
        </RotomSays>
        <div className="row gap wrap"><a className="btn primary" {...linkProps(PATHS.home)}>Home</a></div>
      </section>
      {footer}
    </main>
  );
}
