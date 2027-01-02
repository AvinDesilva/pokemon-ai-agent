// The About page: how each part of the reviewer works, for curious players and readers new to AI terms. The numbers on it come from the
// engine itself (its weights, label thresholds and look-ahead factors, and its review of the sample game), so the page
// stays true when the engine changes.
import { useMemo, type ReactNode } from 'react';
import { analyze, type Analysis } from '../engine/analyze';
import { INSTINCT_MIN_CALLS } from '../engine/agreement';
import { DRAW } from '../engine/drawCheck';
import { prizeCandidates } from '../engine/prizes';
import { ACCURACY_SCALE, ADDED, ENGINE_VERSION, ITEM_LOCK_TURNS, LABEL_GAPS, LOOK, READY_FULL_DAMAGE, READY_MAX, TERM_LABEL, W, accuracyFor, labelFor, type Label } from '../engine/policy';
import { WIN_WEIGHTS } from '../engine/summary';
import { AXES, INSTINCT } from '../profile';
import { DEMO_LOG, DEMO_DECKLIST } from '../sample/demoGame';
import { PATHS, linkProps } from '../router';
import { RotomSays } from './Rotom';
import { LEGAL_TITLE, LegalSection, SiteBar } from './SiteNav';

const LABEL_CLASS: Record<Label, string> = { Best: 'best', Good: 'good', Inaccuracy: 'inaccuracy', Mistake: 'mistake', Unrated: 'unrated' };

/** The sample game's review, worked out once and shared by the diagrams that read it (null if it can't be reviewed). */
let sampleReview: Analysis | null | undefined;
function sample(): Analysis | null {
  if (sampleReview === undefined) {
    const a = analyze(DEMO_LOG, DEMO_DECKLIST);
    sampleReview = 'error' in a ? null : a;
  }
  return sampleReview;
}

/** One step of a diagram: a framed box with a title and a line of explanation. */
function Box({ title, children, tone }: { title: string; children: ReactNode; tone?: string }) {
  return <div className={`d-box ${tone ?? ''}`}><b>{title}</b><span>{children}</span></div>;
}

/** Diagram 1: from the pasted log to the review. */
function Pipeline() {
  return (
    <figure className="diagram">
      <ol className="flow" aria-label="How a log becomes a review, in five steps">
        <li><Box title="1 · Your battle log">The text TCG Live exports after a match: every card played, attack and Knock Out, line by line.</Box></li>
        <li><Box title="2 · Read">Rules match each line (“Kestrel attached Basic Fighting Energy to Riolu”) and turn it into an event.</Box></li>
        <li><Box title="3 · Replay">The events are played out on a virtual mat, so the board is known after every move: HP, Energy, Prize cards, cards in hand.</Box></li>
        <li><Box title="4 · Think" tone="hot">For each of your turns, the engine imagines the other ways you could have played it, scores the board each one leaves, and compares them with yours.</Box></li>
        <li><Box title="5 · Review">Labels for your turns, the key turns, the chart of who was in control, and your luck.</Box></li>
      </ol>
      <figcaption>Steps 2 and 3 are bookkeeping. Step 4 is where the decisions happen.</figcaption>
    </figure>
  );
}

/** Diagram 2: the engine's search on one real turn (turn 2 of the sample game, reviewed live). */
function SearchFan() {
  const turn = useMemo(() => {
    const a = sample();
    if (!a) return null;
    // The sample game's first turn with a better line, or its first rated turn.
    const r = a.reviews.find(x => x.engineBetter && x.alternatives.length) ?? a.reviews.find(x => x.alternatives.length);
    return r ? { r, user: a.user } : null;
  }, []);
  if (!turn) return null;
  const { r } = turn;
  const rows = [
    ...r.alternatives.map((x, i) => ({ key: `a${i}`, name: `Engine line ${String.fromCharCode(65 + i)}`, steps: x.plan.map(p => p.text), score: x.score, label: x.label, yours: false })),
    { key: 'you', name: 'Your line', steps: ['What you actually did'], score: r.actualScore, label: r.label, yours: true },
  ].sort((p, q) => q.score - p.score);
  // Steps every engine line shares are shown once, at the start, so what tells the lines apart is what each row shows.
  const plans = rows.filter(x => !x.yours).map(x => x.steps);
  let shared = 0;
  while (plans.length > 1 && plans.every(p => p.length > shared + 1 && p[shared] === plans[0][shared])) shared++;
  const top = Math.max(...rows.map(x => x.score));
  const low = Math.min(...rows.map(x => x.score));
  // Bars run from half full (the lowest score) to full (the highest), so close scores still look close.
  const bar = (score: number) => 50 + (50 * (score - low)) / Math.max(1, top - low);
  return (
    <figure className="diagram">
      <div className="fan">
        <div className="d-box root">
          <b>Start of turn {r.turn}</b>
          <span>The board, plus the cards you're known to have held.</span>
          {shared > 0 && <span className="muted">Every engine line begins: {plans[0].slice(0, shared).join(' → ')}.</span>}
        </div>
        <ul className="fan-rows">
          {rows.map(x => (
            <li key={x.key} className={x.yours ? 'yours' : ''}>
              <div className="fan-head">
                <b>{x.name}</b>
                <span className={`badge small ${LABEL_CLASS[x.label]}`}>{x.label}</span>
              </div>
              <div className="fan-steps">{(x.yours ? x.steps : x.steps.slice(shared)).join(' → ')}</div>
              <div className="fan-score">
                <span className="meter wide"><span className={LABEL_CLASS[x.label]} style={{ width: `${bar(x.score)}%` }} /></span>
                <b>{x.score}</b>
              </div>
            </li>
          ))}
        </ul>
      </div>
      <figcaption>
        Turn {r.turn} of the sample game, worked out just now on this page. Each line is a whole turn; the number is the
        score of the board it leaves.{' '}
        {r.label === labelFor(r.gap)
          ? <>Your line scored {r.gap} below the best, so it's labeled <b>{r.label}</b>.</>
          : <>Your line scored {r.gap} below the best, which alone would make it {labelFor(r.gap)}, but it's labeled <b>{r.label}</b>: {r.notes[0] ?? r.reason}</>}
      </figcaption>
    </figure>
  );
}

/** The screens of a review, what each shows, and the section that explains it. */
const PARTS: { name: string; what: string; more: SectionId }[] = [
  { name: 'Summary', what: 'Three scores (Strategy, Luck and Prizes) and a chart of who was in control.', more: 'control' },
  { name: 'Key turns', what: 'Up to three of your strongest turns and up to three to learn from. The strong ones moved your chance of winning most; the others trailed the best line by most.', more: 'labels' },
  { name: 'Turn pages', what: 'One page for each turn. On yours, I ask how you think you played, then show the lines I found, and play any of them step by step next to yours.', more: 'other-turns' },
  { name: 'Replay', what: 'The whole game, move by move, with every card your opponent has shown and the odds for your Prize cards.', more: 'hidden-cards' },
  { name: 'Battle logs', what: 'Your saved games, with your record, your decks and matchups, and a skill chart.', more: 'profile' },
  { name: 'Stats', what: 'How often your ratings of your turns match mine.', more: 'getting-better' },
];

function Parts() {
  return (
    <dl className="glossary">
      {PARTS.map(x => (
        <div key={x.name}>
          <dt>{x.name}</dt>
          <dd>{x.what} <a {...linkProps(`${PATHS.about}#${x.more}`)}>{TITLE[x.more]}</a></dd>
        </div>
      ))}
    </dl>
  );
}

/** How many cards the Prize odds example lists. */
const PRIZE_ROWS = 4;

/** Prize odds on a real board: the sample game, right after its first deck search. */
function PrizeOdds() {
  const odds = useMemo(() => {
    const a = sample();
    const at = a?.searches[0];
    if (!a || at === undefined) return null;
    const snap = a.snaps[at + 1];
    return { ...prizeCandidates(a.deck, snap.sides[a.user], {}, snap.stadium), card: a.parsed.events[at].card };
  }, []);
  if (!odds) return null;
  return (
    <figure className="diagram">
      <table className="key-table">
        <thead><tr><th scope="col">Card</th><th scope="col">Unseen</th><th scope="col">Prized</th></tr></thead>
        <tbody>
          {odds.list.slice(0, PRIZE_ROWS).map(c => (
            <tr key={c.name}><td>{c.name}</td><td className="num">{c.unaccounted}</td><td className="num">{Math.round(100 * c.pAtLeastOne)}%</td></tr>
          ))}
        </tbody>
      </table>
      <figcaption>
        The sample game, just after {odds.card} searched the deck: {odds.prizesLeft} Prize cards among {odds.pool} hidden
        cards, so each unseen copy has about a {Math.round((100 * odds.prizesLeft) / odds.pool)}%
        chance of being one. “Prized” is the chance that at least one copy is.
      </figcaption>
    </figure>
  );
}

/** Diagram 3: what a board's score is made of. */
function Weights() {
  const rows: { name: string; pts: number; per: string }[] = [
    { name: 'Prize cards taken this turn', pts: W.prizes, per: 'each' },
    { name: "An attack that stops their Items next turn (Budew's Itchy Pollen)", pts: ADDED.itemLock.w, per: `through their turn ${ITEM_LOCK_TURNS}` },
    { name: 'Attackers ready for next turn (and Abilities their Energy switches on)', pts: W.readyNext, per: `each hitting for ${READY_FULL_DAMAGE}+ (less for weaker attacks; half for an Ability), up to ${READY_MAX}` },
    { name: 'Damage on their Pokémon', pts: W.pressure, per: 'per Prize card it is worth, by how close to a Knock Out' },
    { name: 'Evolutions in play', pts: W.evolution, per: 'each stage' },
    { name: TERM_LABEL.energy, pts: W.energy, per: 'each, up to what its Pokémon can use' },
    { name: 'Benched Pokémon', pts: W.bench, per: 'each, up to 4' },
    { name: 'A Bench with no spot left', pts: -ADDED.benchRoom.w, per: 'while a Pokémon like Fezandipiti ex or Meowth ex is still to come' },
    { name: 'Prize cards they could take back', pts: W.exposure, per: 'each, by the odds they can' },
  ];
  const max = Math.max(...rows.map(r => Math.abs(r.pts)));
  return (
    <figure className="diagram">
      <table className="weights">
        <caption className="sr-only">Points the engine gives each thing on the board</caption>
        <tbody>
          {rows.map(r => (
            <tr key={r.name}>
              <th scope="row">{r.name}<small>{r.per}</small></th>
              <td>
                <span className={`wbar ${r.pts < 0 ? 'neg' : ''}`} style={{ width: `${(100 * Math.abs(r.pts)) / max}%` }} />
              </td>
              <td className="num">{r.pts > 0 ? '+' : '−'}{Math.abs(r.pts)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <figcaption>Taking your last Prize card adds <b>+{W.win}</b>, so a winning line always comes first.</figcaption>
    </figure>
  );
}

/** One box of the look-ahead's branches: a short title, with an optional line under it. */
function Step({ title, sub, top }: { title: string; sub?: string; top?: boolean }) {
  return <div className={`b-step ${top ? 'top' : ''}`}>{title}{sub && <small>{sub}</small>}</div>;
}

/**
 * Diagram 2: how one turn is reviewed, from the board at its start to the label: list the lines, keep the best few by
 * the one-turn score, play those out two more turns (their reply split into Knock Out and not), then compare with yours.
 */
function MovePicker() {
  return (
    <figure className="diagram">
      <ol className="flow" aria-label="How the engine picks a move, in four steps">
        <li><Box title="Start of your turn">The replayed board, plus the cards you're known to have held. Cards still hidden count by their odds.</Box></li>
        <li><Box title="1 · List every line">Every whole turn you could have played: Pokémon to play and evolve, Energy to attach, switches, gusts, search cards, and every attack on every target.</Box></li>
        <li><Box title={`2 · Keep the best ${LOOK.top}`}>Each line is scored on the board it leaves at the end of the turn. The {LOOK.top} best different lines go on to the next step.</Box></li>
        <li>
          <div className="d-box hot">
            <b>3 · Look two turns ahead</b>
            <span>Each of the {LOOK.top}, and your own line, is played out further:</span>
            <div className="branch">
              <Step top title="Their best attack" sub="by the odds they have the gust and Energy" />
              <div className="b-split">
                <div className="b-col">
                  <Step title="They Knock Out" />
                  <Step title="Your best attack" sub={`counts ×${LOOK.follow}`} />
                  <Step title="Their next threat" sub={`counts ×${LOOK.later}`} />
                </div>
                <div className="b-col">
                  <Step title="No Knock Out" />
                  <Step title="Your best attack" sub={`counts ×${LOOK.follow}`} />
                  <Step title="Their next threat" sub={`counts ×${LOOK.later}`} />
                </div>
              </div>
            </div>
            <span className="muted">Both branches are weighted by how likely they are, and added up.</span>
          </div>
        </li>
        <li><Box title="4 · Compare and label">The best line's score against your line's. The gap in points sets your turn's label.</Box></li>
      </ol>
      <figcaption>
        Your later moves count for less because they're further away, so less certain. Steps 2 and 3 have limits, listed
        under <a {...linkProps(`${PATHS.about}#limits`)}>What it can't do yet</a>.
      </figcaption>
    </figure>
  );
}

/** Diagram 5: from a score gap to a label, and to an accuracy. */
function GapScale() {
  const end = ACCURACY_SCALE;
  const zones: { label: Label; from: number; to: number }[] = [
    { label: 'Best', from: 0, to: LABEL_GAPS.best },
    { label: 'Good', from: LABEL_GAPS.best, to: LABEL_GAPS.good },
    { label: 'Inaccuracy', from: LABEL_GAPS.good, to: LABEL_GAPS.inaccuracy },
    { label: 'Mistake', from: LABEL_GAPS.inaccuracy, to: end },
  ];
  return (
    <figure className="diagram">
      <div className="scale" role="img" aria-label={`Gap up to ${LABEL_GAPS.best}: Best. Up to ${LABEL_GAPS.good}: Good. Up to ${LABEL_GAPS.inaccuracy}: Inaccuracy. More: Mistake.`}>
        {zones.map(z => (
          <div key={z.label} className={`zone ${LABEL_CLASS[z.label]}`} style={{ flexGrow: z.to - z.from }}>
            <span>{z.label}</span>
          </div>
        ))}
      </div>
      <div className="scale-ticks" aria-hidden>
        {/* Best's threshold is too close to 0 to label here: the legend below gives it. */}
        {[0, LABEL_GAPS.good, LABEL_GAPS.inaccuracy].map(t => <span key={t} style={{ left: `${(100 * t) / end}%` }}>{t}</span>)}
        <span style={{ left: '100%' }}>{end}+</span>
      </div>
      <p className="axis-caption">Points your line scored below the engine's best</p>
      <p className="scale-legend">
        {zones.map(z => (
          <span key={z.label}>
            <span className={`badge small ${LABEL_CLASS[z.label]}`}>{z.label}</span>
            {z.label === 'Mistake' ? `over ${LABEL_GAPS.inaccuracy}` : `up to ${z.to}`}
          </span>
        ))}
      </p>
      <table className="key-table acc-table">
        <thead><tr><th>Gap</th><th>Accuracy</th></tr></thead>
        <tbody>{[0, LABEL_GAPS.best, LABEL_GAPS.good, LABEL_GAPS.inaccuracy, ACCURACY_SCALE, 2 * ACCURACY_SCALE].map(g => <tr key={g}><td className="num">{g}</td><td>{accuracyFor(g)}%</td></tr>)}</tbody>
      </table>
      <figcaption>Accuracy turns the gap into a percentage that falls away smoothly: 100% for no gap, {accuracyFor(ACCURACY_SCALE)}% at {ACCURACY_SCALE}.</figcaption>
    </figure>
  );
}

/** The win chart's newer inputs that have a weight, for the About text (empty while they're all 0). */
const lateTerms = [
  WIN_WEIGHTS.intercept ? `starting lean ${WIN_WEIGHTS.intercept}` : '',
  WIN_WEIGHTS.wentFirst ? `went first ×${WIN_WEIGHTS.wentFirst}` : '',
  WIN_WEIGHTS.phase ? `late Prize lead ×${WIN_WEIGHTS.phase}` : '',
].filter(Boolean).join(', ');

/**
 * Diagram 6: the S-shaped curve that turns a lead into a chance of winning. It draws the Prize-lead terms (with the
 * starting lean): the phase term needs the Prize cards left, so the curve is drawn for a game where the side behind
 * hasn't taken a Prize card yet (the leader has 6 − lead left).
 */
function WinCurveDiagram() {
  const w = 320; const h = 150; const pad = 26;
  const xs = Array.from({ length: 61 }, (_, i) => -6 + i / 5); // Prize lead, -6..6
  const p = (lead: number) => {
    const phase = lead / Math.max(1, 6 - Math.abs(lead));
    return 1 / (1 + Math.exp(-(WIN_WEIGHTS.intercept + WIN_WEIGHTS.prizeLead * lead + WIN_WEIGHTS.phase * phase)));
  };
  const X = (lead: number) => pad + ((lead + 6) / 12) * (w - 2 * pad);
  const Y = (q: number) => h - pad - q * (h - 2 * pad);
  const d = xs.map((x, i) => `${i ? 'L' : 'M'}${X(x).toFixed(1)},${Y(p(x)).toFixed(1)}`).join(' ');
  return (
    <figure className="diagram">
      <div className="chart-wrap">
        <svg viewBox={`0 0 ${w} ${h}`} role="img" aria-label={`Chance of winning against Prize lead: ${Math.round(100 * p(0))}% when level, ${Math.round(100 * p(2))}% two Prize cards ahead, ${Math.round(100 * p(-2))}% two behind.`}>
          <line className="grid" x1={pad} x2={w - pad} y1={Y(0.5)} y2={Y(0.5)} />
          <line className="grid" x1={X(0)} x2={X(0)} y1={pad / 2} y2={h - pad} />
          <path className="win-line" d={d} />
          <circle className="win-dot" cx={X(2)} cy={Y(p(2))} r={5} />
          <text className="axis" x={pad} y={h - 6}>−6</text>
          <text className="axis" x={X(0) - 4} y={h - 6}>0</text>
          <text className="axis" x={w - pad - 12} y={h - 6}>+6</text>
          <text className="axis" x={4} y={Y(1) + 5}>100%</text>
          <text className="axis" x={4} y={Y(0) + 5}>0%</text>
        </svg>
      </div>
      <p className="axis-caption">Your Prize lead (Prize cards they have left minus yours)</p>
      <figcaption>
        Two Prize cards ahead (the dot) reads as {Math.round(100 * p(2))}%. Whose Active Pokémon can attack, the Energy in play
        and who moves next{WIN_WEIGHTS.wentFirst ? ', and who went first,' : ''} nudge the curve left or right.
        {WIN_WEIGHTS.phase ? ' A lead counts for more late in the game; this curve is drawn for a game where the side behind hasn\'t taken a Prize card yet.' : ''}
      </figcaption>
    </figure>
  );
}

const GLOSSARY: [string, string][] = [
  ['Engine', 'The part of a program that does the thinking. Chess has engines; this is one for Pokémon TCG turns.'],
  ['Search', 'Trying many possible moves and keeping the good ones, instead of knowing the answer in advance.'],
  ['Heuristic', 'A rule of thumb a person wrote down, like “a Prize card is worth more than a Benched Pokémon”. Quick, but not perfect.'],
  ['Evaluation (scoring)', 'Turning a whole board into one number, so two boards can be compared.'],
  ['Look-ahead', 'Thinking a few turns further than the current one before deciding.'],
  ['Probability', 'How likely something is, from 0% (never) to 100% (certain).'],
  ['Expected value', 'The average result over everything that could happen, each weighted by how likely it is.'],
  ['Machine learning', 'A program finding its own rules from lots of examples. The reviewer doesn\'t use it yet.'],
  ['Calibration', 'Checking that “70%” really comes true about 70% of the time, and adjusting when it doesn\'t.'],
  ['Validation', 'Testing a program\'s answers against trusted answers (here, experienced players\' labels) to see how often it agrees.'],
];

/** The page's sections, in order, for the contents at the top: each heading's id (its address, /about#id) and title. */
const SECTIONS = [
  ['parts', 'The parts of a review'],
  ['not-a-chatbot', 'Not a chatbot'],
  ['log-to-review', 'From log to review'],
  ['rebuilding', 'Rebuilding your game'],
  ['hidden-cards', 'Hidden cards'],
  ['picking-a-move', 'How it picks a move'],
  ['other-turns', 'Imagining other turns'],
  ['scoring', 'Scoring a board'],
  ['looking-ahead', 'Looking ahead'],
  ['second-look', 'The slower second look'],
  ['labels', 'From scores to labels'],
  ['control', 'Who was in control'],
  ['luck', 'Luck'],
  ['your-calls', 'Your own calls'],
  ['profile', 'Your profile'],
  ['getting-better', 'How it gets better'],
  ['limits', "What it can't do yet"],
  ['glossary', 'Glossary'],
  ['legal', LEGAL_TITLE],
] as const;
type SectionId = (typeof SECTIONS)[number][0];
const TITLE = Object.fromEntries(SECTIONS) as Record<SectionId, string>;

/** A section's heading, with the id the contents link to. */
const Heading = ({ id }: { id: SectionId }) => <h2 id={id} className="section-title">{TITLE[id]}</h2>;

/** The contents: a link to each section, so a reader can jump to the part they want. */
function Contents() {
  return (
    <nav className="toc" aria-labelledby="toc-title">
      <b id="toc-title">On this page</b>
      <ol>{SECTIONS.map(([id, title]) => <li key={id}><a {...linkProps(`${PATHS.about}#${id}`)}>{title}</a></li>)}</ol>
    </nav>
  );
}

export function AboutPage({ footer, sampleHref }: { footer: ReactNode; sampleHref: string }) {
  return (
    <main className="review-screen about">
      <SiteBar title={<b>About</b>} sub={<span className="muted"> · how the reviewer works</span>} />
      <section className="page">
        <RotomSays mood="inspired" title={<h1 className="page-title">How I review your games</h1>}>
          <p>Zzt! I'm Rotom. I don't guess, and I'm not a chatbot. I replay your game move by move, then for each of your turns I imagine the other ways you could have played it, score the board each one leaves, and tell you how yours compares.</p>
          <p>Here's how each part works, with no jargon needed. Words in <b>blue</b> are in the glossary at the bottom.</p>
        </RotomSays>

        <Contents />

        <Heading id="parts" />
        <p>You paste a battle log and your deck list. These are the parts you get back, and where this page explains them.</p>
        <Parts />

        <Heading id="not-a-chatbot" />
        <p>
          Many “AI” tools today are large language models: programs trained on huge amounts of text to predict the next word.
          The reviewer works differently. It's an <b className="term">engine</b>, like the ones that play chess: a set of
          game rules and scoring rules, written by hand, plus a <b className="term">search</b> through possible moves. It
          hasn't learned anything from other players' games. It runs entirely on your device: the first review takes a
          moment, then a few slower checks fill in while you read.
        </p>
        <p>That makes its reasons easy to show: every label comes with the line it preferred and the score of each part of the board.</p>

        <Heading id="log-to-review" />
        <Pipeline />

        <Heading id="rebuilding" />
        <p>
          The log is only text, so the board has to be rebuilt from it. The player whose own draws are named in the log is
          you; your opponent's just say “drew a card”. HP, attacks, Weakness and card text come from a card database that
          ships with the site.
        </p>
        <p>
          The log leaves gaps. With two Benched Riolu, it won't say which one got the Energy. The replay makes its best
          guess, and when a later line proves it wrong, it goes back and tries the other one. If nothing in the log settles
          it, the turn says the board is uncertain. Lines the replay can't read are kept and shown in grey, and each saved
          game has a log check that lists them.
        </p>

        <Heading id="hidden-cards" />
        <p>Each turn is judged on what you could have known at that moment, so hidden cards are handled as odds. There are three kinds:</p>
        <ul className="plain-list">
          <li><span className="dot good" /> <span><b>Your hand.</b> The log names most of your draws, but not a hand you kept after a mulligan. If you play a card later that you never drew, you must have held it all along, so it's added to your hand on the earlier turns too.</span></li>
          <li><span className="dot good" /> <span><b>Your Prize cards.</b> Every card on your deck list that hasn't shown up is either in your deck or in your Prizes, and the replay works out the odds for each one. If you noticed a card missing while searching your deck, you can mark it as prized and the other odds adjust.</span></li>
          <li><span className="dot good" /> <span><b>Your opponent's hand.</b> The engine counts what they could still be holding.</span></li>
        </ul>
        <PrizeOdds />
        <p>
          For your opponent it uses <b className="term">probability</b>. Take Boss's Orders and other cards that drag a
          Benched Pokémon into the Active Spot. When the Pokémon they've shown match a deck type the engine knows, it knows
          about how many that deck runs (from tournament lists; about 3 when it can't tell), and takes away the ones they
          have already used. From the cards they haven't shown yet, it works out the chance they hold one, like drawing from
          a bag of cards. None left means none: then your Bench is safe from a gust. A card the log showed them putting in
          their hand counts as held. Energy works the same way, by the type their attacker still needs.
        </p>

        <Heading id="picking-a-move" />
        <p>
          Step 4 in more detail. The engine reviews a finished game one of your turns at a time, the way a chess engine
          reviews a game after it's over. For each turn it does four things:
        </p>
        <MovePicker />

        <Heading id="other-turns" />
        <p>
          At the start of each of your turns, the engine lists what you could do with the cards it knows you had: which
          Pokémon to play and evolve, where to attach Energy, whether to switch or drag up one of their Pokémon, and which
          attack to use. Put together, each choice makes a whole turn, called a <em>line</em>.
        </p>
        <SearchFan />

        <Heading id="scoring" />
        <p>
          To compare lines, the engine gives each board a score, an <b className="term">evaluation</b>. It adds up points
          for the things that win games. The points are a <b className="term">heuristic</b>: a person chose them, and they
          can be tuned.
        </p>
        <Weights />

        <Heading id="looking-ahead" />
        <p>
          A board can look great and still lose next turn. That's why the best lines get a <b className="term">look-ahead</b>
          (step 3 of <a {...linkProps(`${PATHS.about}#picking-a-move`)}>How it picks a move</a>): the engine plays out the
          next two turns in its head.
        </p>
        <p>
          What they can do depends on cards you can't see, so the engine uses the odds
          from <a {...linkProps(`${PATHS.about}#hidden-cards`)}>Hidden cards</a>. A Pokémon on your Bench counts as at risk
          by the chance they can reach it, not as safe and not as certainly lost. Adding up results weighted by their
          chances like this gives an <b className="term">expected value</b>. Your own next attack is weighed the same way:
          by the odds you'll have the Energy, the Evolution or the switch it needs.
        </p>

        <Heading id="second-look" />
        <p>
          Some questions take too long to answer while you wait, so they run in the background after the first review. The
          first two can change a turn's label when they finish.
        </p>
        <ul className="plain-list">
          <li><span className="dot good" /> <span><b>Was drawing right?</b> A card like Lillie's Determination, or an Ability like Trade, shouldn't look good because you drew well, or bad because you didn't. The engine deals {DRAW.samples} possible hands from the cards you hadn't seen, finds the best finish for each, and judges your choice on the average. How you played the cards you really drew is judged separately.</span></li>
          <li><span className="dot good" /> <span><b>What if the board was different?</b> When the log leaves a board uncertain, the turn is reviewed on every board it could have been. If they disagree, the rating is based on their average, and the turn says so.</span></li>
          <li><span className="dot good" /> <span><b>Was the order right?</b> Drawing before you attach or evolve is often better, since you might draw something that changes your mind. The engine tries both orders over possible draws and leaves a note when waiting would have been clearly better. This never changes the label.</span></li>
        </ul>

        <Heading id="labels" />
        <p>Your turn's label comes from the gap between the best line's score and your line's score.</p>
        <GapScale />
        <p>The average accuracy of your rated turns is the <b>Strategy</b> score on the summary.</p>
        <ul className="plain-list">
          <li><span className="badge small mistake">!</span> <span><b>Missed Knock Outs</b> that mattered are never Best. A missed winning Knock Out is a Mistake. A missed Knock Out on their only Pokémon ready to attack is at least an Inaccuracy. Otherwise a setup turn that scores about as well as the Knock Out keeps its label, because strong players skip Knock Outs for good reasons.</span></li>
          <li><span className="badge small unrated">?</span> <span><b>Unrated</b> means you used a card effect the engine can't simulate yet, and it found nothing better. Rather than claim your turn was Best, it says it can't tell. Unrated turns don't count toward your accuracy.</span></li>
        </ul>

        <Heading id="control" />
        <p>
          The summary's chart shows your chance of winning after every turn. It comes from a short formula, not from
          machine learning: it adds up your Prize lead (×{WIN_WEIGHTS.prizeLead}), whether your Active Pokémon can attack
          (×{WIN_WEIGHTS.activeReady}), the Energy lead (×{WIN_WEIGHTS.energyLead}) and who moves next
          (×{WIN_WEIGHTS.nextToAct}), then bends that total into a percentage with an S-shaped curve (a “logistic” curve).
        </p>
        <WinCurveDiagram />
        <p>
          Those weights are a first guess, so the chart says it isn't <b className="term">calibrated</b> yet. The Stats
          page can now fit them to who actually won your saved games, the simplest kind of <b className="term">machine
          learning</b>. It also tries three more inputs: a starting lean, who went first, and a Prize lead that counts for
          more near the end of the game{lateTerms ? ` (now ${lateTerms})` : ', all at 0 for now'}. The fit is checked on
          your latest games, which it never sees, and only a change made by hand puts it into the chart.
        </p>

        <Heading id="luck" />
        <p>
          Luck compares what happened with the odds: your coin flips against half heads, your mulligans against your deck
          list's chance of a hand with no Basic Pokémon, and how many of your draws and Prize cards were Supporters against
          your deck's share of them. Each becomes a measure of how surprising it was, and they're combined into one score
          where 50 means “as expected”, higher is luckier and lower is unluckier. Your opponent's draws are hidden, so their
          luck with cards can't be counted.
        </p>

        <Heading id="your-calls" />
        <p>
          Before I tell you what I found on a turn, I ask how you think you played it and how sure you are. My answer stays
          hidden until you've given yours, so it can't sway you. You can skip a turn, or skip the rating for the whole game.
        </p>
        <p>
          After {INSTINCT_MIN_CALLS} calls, how often yours match mine becomes <b>Instinct</b> on your skill chart. A match
          doesn't prove either of us right. It's practice at judging a turn before you see the answer.
        </p>

        <Heading id="profile" />
        <p>
          The top of Battle logs adds up your saved games: your record, how you do going first and second, and your decks and
          matchups. The skill chart splits your accuracy by what the points were for:
        </p>
        <ul className="plain-list">
          {[...AXES, INSTINCT].map(x => <li key={x.key}><span className="dot good" /> <span><b>{x.title}.</b> {x.about}</span></li>)}
        </ul>
        <p>
          Your level goes up with EXP, which comes from beating your own average, not from playing more games. TCG Live's logs
          don't include your league, so you set that yourself.
        </p>

        <Heading id="getting-better" />
        <p>
          The engine doesn't change by itself. Your ratings show where it and a player disagree, and the Stats page can use
          them to suggest new point values, which it then tests on games it didn't use. A person decides whether to adopt a
          suggestion.
        </p>
        <p>
          If you're signed in, you can also choose to share a game to help tune the engine. Both players' names are taken out
          first, only the site's admins can read it, and you can withdraw it at any time. Nothing is shared unless you ask.
        </p>

        <Heading id="limits" />
        <ul className="plain-list">
          <li><span className="dot learn" /> <span>Some card effects aren't simulated yet, and those turns are Unrated. Each engine version adds more.</span></li>
          <li><span className="dot learn" /> <span>Only the best {LOOK.top} lines by the one-turn score get the look-ahead. A setup turn that looks weak at the end of the turn but pays off the turn after can be cut before the engine sees its payoff.</span></li>
          <li><span className="dot learn" /> <span>Your opponent's hidden cards are counted one at a time. The engine knows the odds they hold a gust card, or the Energy they need, but not a chain like “draw with a Supporter, then find the Energy, then attack”.</span></li>
          <li><span className="dot learn" /> <span>It expects your opponent's next turn to be their best attack. It doesn't consider them setting up, healing or retreating instead.</span></li>
          <li><span className="dot learn" /> <span>Your opponent's turns aren't rated: the log shows too little of their hand to judge them.</span></li>
          <li><span className="dot learn" /> <span>It hasn't been <b className="term">validated</b> yet. The next step is comparing its labels with experienced players' labels, turn by turn, to measure how often they agree. Until then, read its labels as a second opinion.</span></li>
        </ul>
        <p className="muted small">Engine version {ENGINE_VERSION}. Labels you save record the version they were made with, so they can be compared when it changes.</p>

        <Heading id="glossary" />
        <dl className="glossary">
          {GLOSSARY.map(([t, d]) => <div key={t}><dt>{t}</dt><dd>{d}</dd></div>)}
        </dl>

        <RotomSays mood="joyous">
          <p>Want to see it on a real review? The sample game is a comeback win, with every turn rated.</p>
          <div className="rotom-actions"><a className="btn primary" {...linkProps(sampleHref)}>Open the sample game</a></div>
        </RotomSays>

        <LegalSection />
      </section>
      {footer}
    </main>
  );
}
