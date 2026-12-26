import { it, expect } from 'vitest';
import { renderToString } from 'react-dom/server';
import { Library } from '../../components/Library';
import { Stats } from '../../components/Stats';
import { hashLog, normalizeGame, type GameRecord, type LabelRecord } from '../../library';
import { SAMPLE_LOG } from '../../sample/sampleLog';

const g: GameRecord = normalizeGame({
  id: hashLog(SAMPLE_LOG), log: SAMPLE_LOG, deck: '', swap: false, source: 'manual', addedAt: '2026-11-20T12:00:00Z',
  user: 'AshK', opponent: 'RivalM', userDeck: 'Gardevoir ex', oppDeck: 'Charizard ex', winner: 'RivalM', turns: 4,
});
const l: LabelRecord = { gameId: g.id, seq: 2, turn: 1, labeler: 'me', label: 'Good', confidence: 2, at: '2026-11-20T13:00:00Z', engine: { label: 'Best', gap: 0, version: 4 } };
const noop = () => {};

it('renders the library with who went first, the date played and the labeled count', () => {
  const html = renderToString(
    <Library games={[g]} labels={[l]} labeler="me" onLabeler={noop} onOpen={noop} onPlayedOn={noop}
      onExport={noop} onImport={noop} onStats={noop} bytes={1000} />,
  );
  expect(html).toContain('Went second');
  expect(html).not.toContain('>Label<');
  expect(html).toContain('value="2026-11-20"');
  expect(html.replace(/<!-- -->/g, '')).toContain('Labeled 1/');
  // Log checks fill in after the list shows (one game at a time), so the first render lists the game without one.
  expect(html).toContain('Gardevoir ex');
  // Imported games without addedAt or a date still sort without crashing.
  const bare = { ...g, addedAt: undefined as unknown as string, playedOn: undefined };
  expect(() => renderToString(
    <Library games={[bare, { ...bare, id: 'b2' }]} labels={[]} labeler="me" onLabeler={noop} onOpen={noop} onPlayedOn={noop}
      onExport={noop} onImport={noop} onStats={noop} bytes={0} />,
  )).not.toThrow();
});

it('renders stats with the first-player and month breakdowns and deck trust', () => {
  const html = renderToString(<Stats games={[g]} labels={[l]} onOpenTurn={noop} onBack={noop} />).replace(/<!-- -->/g, "");
  expect(html).toContain('By who went first');
  // The player's own track record of calls comes first.
  expect(html).toContain('Your calls');
  expect(html).toContain('You went second');
  expect(html).toContain('By month played');
  expect(html).toContain('2026-11');
  expect(html).toContain('can their labels be trusted?');
  // A game with no date goes under Unknown, listed after the dated months.
  const undated = { ...g, id: 'undated', playedOn: undefined, addedAt: '' };
  const two = renderToString(<Stats games={[g, undated]} labels={[l, { ...l, gameId: 'undated' }]} onOpenTurn={noop} onBack={noop} />).replace(/<!-- -->/g, '');
  const months = two.slice(two.indexOf('By month played'));
  expect(months.indexOf('2026-11')).toBeLessThan(months.indexOf('Unknown'));
});

it('leaves labels changed after seeing the engine\'s view out of You vs the engine', () => {
  const changed = { ...l, engine: { ...l.engine, call: l.label === 'Best' ? 'Mistake' as const : 'Best' as const } };
  const html = renderToString(<Stats games={[g]} labels={[changed]} onOpenTurn={noop} onBack={noop} />).replace(/<!-- -->/g, '');
  expect(html).toContain('0 labeled turns');
  expect(html).toContain('1 label was changed after seeing the engine&#x27;s view');
});

it('shows labeler x labeler agreement only once there are two labelers', () => {
  const one = renderToString(<Stats games={[g]} labels={[l]} onOpenTurn={noop} onBack={noop} />);
  expect(one).not.toContain('Labeler × labeler');
  const claude = { ...l, labeler: 'ai:claude', label: 'Mistake' as const };
  const two = renderToString(<Stats games={[g]} labels={[l, claude]} onOpenTurn={noop} onBack={noop} />).replace(/<!-- -->/g, '');
  expect(two).toContain('Labeler × labeler');
  expect(two).toContain('turns both labeled');
  expect(two).toContain('2 steps');
});

it('starts You vs the engine on your own labels, and warns off labeling under an AI model\'s name', () => {
  const claude = { ...l, labeler: 'ai:claude', label: 'Mistake' as const };
  const html = renderToString(<Stats games={[g]} labels={[l, claude]} labeler="me" onOpenTurn={noop} onBack={noop} />).replace(/<!-- -->/g, '');
  expect(html).toContain(' 1 labeled turns');
  expect(html).toMatch(/<option value="me" selected="">/);
  const lib = (labeler: string) => renderToString(
    <Library games={[g]} labels={[l, claude]} labeler={labeler} onLabeler={noop} onOpen={noop} onPlayedOn={noop}
      onExport={noop} onImport={noop} onStats={noop} bytes={0} />,
  );
  const warning = 'is an AI model&#x27;s labeler name';
  expect(lib('ai:claude')).toContain(warning);
  expect(lib(' AI:Gemini ')).toContain(warning);
  expect(lib('claude')).toContain(warning); // an older name for Claude's labels
  // An emptied box (while typing a new name) means the default name, and shows it as the placeholder.
  expect(lib('')).toContain('placeholder="me"');
  expect(lib('')).not.toContain(warning);
  expect(lib('me')).not.toContain(warning);
});

it('offers the weight fit on Stats, and not to an AI model as the reference', async () => {
  const { Tuning } = await import('../../components/Tuning');
  const html = renderToString(<Stats games={[g]} labels={[l]} labeler="me" onDownload={noop} onOpenTurn={noop} onBack={noop} />);
  expect(html).toContain('Refine the engine');
  expect(html).toContain('Fit weights');
  expect(renderToString(<Stats games={[g]} labels={[l]} labeler="me" onOpenTurn={noop} onBack={noop} />)).not.toContain('Refine the engine');
  const aiRef = renderToString(<Tuning games={[g]} labels={[{ ...l, labeler: 'ai:gpt' }]} labeler="ai:gpt" onOpenTurn={noop} onDownload={noop} />);
  expect(aiRef).toContain('looks like an AI model');
});

it('renders the AI labeling card, for any model, without anything from the engine', async () => {
  const { AiLabels } = await import('../../components/AiLabels');
  const { analyze } = await import('../analyze');
  const a = analyze(SAMPLE_LOG, '');
  if ('error' in a) throw new Error(a.error);
  const html = renderToString(<AiLabels a={a} gameId={g.id} existing={() => new Set()} onImport={() => undefined} onDownload={noop} />);
  expect(html).toContain('Copy for the AI');
  expect(html).toContain('Label with an AI model');
  expect(html).toContain('<option value="gemini">');
  expect(html).not.toMatch(/Mistake|Inaccuracy/);
});

it('ships the TCGdex licence notice with the app, on the About page the footer links to', async () => {
  const { default: App } = await import('../../App');
  const { AboutPage } = await import('../../components/About');
  expect(renderToString(<App />)).toContain('href="/about#legal"');
  const html = renderToString(<AboutPage footer={null} sampleHref="/reviewer/sample" />);
  expect(html).toContain('id="legal"');
  expect(html).toContain('Card data: TCGdex, MIT License');
  expect(html).toContain('Copyright (c) 2021 TCGdex');
});

it('gives the About page a contents that links to every section, and says the site is unofficial on it and in the footer', async () => {
  const { default: App } = await import('../../App');
  const { AboutPage } = await import('../../components/About');
  const html = renderToString(<AboutPage footer={null} sampleHref="/reviewer/sample" />);
  const links = [...html.matchAll(/class="toc"[\s\S]*?<\/nav>/g)][0][0].match(/href="\/about#([\w-]+)"/g)!.map(m => m.slice(13, -1));
  expect(links.length).toBeGreaterThan(10);
  // The sections that explain each part of the review, and the Prize odds worked out from the sample game.
  for (const id of ['parts', 'rebuilding', 'hidden-cards', 'second-look', 'your-calls', 'profile', 'getting-better']) expect(links).toContain(id);
  expect(html).toContain('>Prized</th>');
  for (const id of links) expect(html).toContain(`id="${id}"`);
  expect(html).toContain('endorsed, sponsored or approved by Nintendo, The Pokémon Company, Creatures or GAME FREAK');
  expect(renderToString(<App />)).toContain('Unofficial fan tool. Not affiliated with');
});

it('renders the summary, key turns and a turn page, hiding the engine while labeling', async () => {
  const { SummaryPage, KeyTurnsPage, TurnPage } = await import('../../components/Summary');
  const { analyze } = await import('../analyze');
  const { winCurve, luck, halfTurns, keyTurnList, playedSteps } = await import('../summary');
  const a = analyze(SAMPLE_LOG, '');
  if ('error' in a) throw new Error(a.error);
  const curve = winCurve(a);
  const clean = (h: string) => h.replace(/<!-- -->/g, '');
  const sum = (hidden: boolean) => clean(renderToString(
    <SummaryPage a={a} curve={curve} mine={luck(a)} hidden={hidden} labeled={1} onOpen={noop} />,
  ));
  expect(sum(false)).toContain('Control of game');
  expect(sum(false)).toContain(`<strong>${a.accuracy}</strong>`);
  expect(sum(false)).toContain('isn&#x27;t calibrated yet');
  expect(sum(true)).toContain('hidden while labeling');
  // While turns wait for a rating, Rotom invites the player through them, or to skip rating altogether.
  const invite = clean(renderToString(<SummaryPage a={a} curve={curve} mine={luck(a)} hidden labeled={0} onOpen={noop} onStart={noop} onRevealAll={noop} />));
  expect(invite).toContain('Let&#x27;s go.');
  expect(invite).toContain('Just show me everything.');
  expect(sum(true)).not.toContain(`<strong>${a.accuracy}</strong>`);
  const items = keyTurnList(a, curve);
  expect(clean(renderToString(<KeyTurnsPage a={a} items={items} turns={halfTurns(a)} hidden={false} labeled={0} onOpen={noop} />))).toContain('The key turns we&#x27;ll review');
  expect(renderToString(<KeyTurnsPage a={a} items={items} turns={halfTurns(a)} hidden labeled={1} onOpen={noop} />)).toContain('stay hidden until you finish labeling');
  const t = halfTurns(a).find(x => x.mine && x.turn === 4)!;
  const r = a.reviews.find(x => x.seq === t.seq)!;
  const page = clean(renderToString(<TurnPage a={a} t={t} review={r} labelMode={false} onSaveLabel={noop} />));
  expect(page).toContain('You used Miracle Force on Charmander');
  // Rotom's verdict, the lines and labeling are one talk: Rotom speaks, and the reader picks a reply.
  expect(page).toContain('What would you have played?');
  expect(page).toContain('Show me what I did again.');
  expect(page).toContain('Why that rating?');
  // Your line says what you did, worded like the engine's lines, so the two can be compared.
  const played = playedSteps(a, t).map(s => s.text);
  expect(played.some(s => / uses Miracle Force on Charmander/.test(s))).toBe(true);
  expect(played.length).toBeGreaterThan(1);
  // Title, then Rotom's replies, then the board.
  const at = (x: string) => page.indexOf(x);
  expect(at('page-title')).toBeLessThan(at('talk-replies'));
  expect(at('talk-replies')).toBeLessThan(at('class="turn-board"'));
  // Labeling a turn not labeled yet: Rotom only asks for a rating, and the engine's lines stay hidden.
  const blind = clean(renderToString(<TurnPage a={a} t={t} review={r} labelMode onSaveLabel={noop} />));
  expect(blind).not.toContain('What would you have played?');
  expect(blind).not.toContain(r.reason);
  expect(blind).toContain('how do you think you played turn 4?');
  // What you did is recapped there, so the turn needn't be replayed to rate it; it goes once the turn is rated.
  expect(blind).toContain('What you did this turn');
  expect(blind).toMatch(/uses Miracle Force on Charmander for \d+ damage/);
  expect(blind).toContain('aria-label="Watch it on the board below"');
  expect(page).not.toContain('What you did this turn');
  // On the player's own games a turn can be skipped, to hear what Rotom found; a gold game (no onPeek) can't.
  expect(blind).not.toContain('Just tell me what you found.');
  expect(clean(renderToString(<TurnPage a={a} t={t} review={r} labelMode onSaveLabel={noop} onPeek={noop} />))).toContain('Just tell me what you found.');
  expect(blind).toContain('I played it perfectly.');
  // A missed Knock Out lowers the rating even when the scores are close: the page says so, not "the best line".
  const missed = { ...r, label: 'Mistake' as const, engineBetter: false, notes: ['You had a KO that would have won the game.'] };
  const mp = clean(renderToString(<TurnPage a={a} t={t} review={missed} labelMode={false} onSaveLabel={noop} />));
  expect(mp).toContain('You missed a Knock Out that would have won the game.');
  expect(mp).not.toContain('You played the best line');
  // Labeling offers the next unlabeled turn, before and after saving.
  expect(clean(renderToString(<TurnPage a={a} t={t} review={r} labelMode onSaveLabel={noop} onNextUnlabeled={noop} />))).toContain('skip this one for now');
  const saved: LabelRecord = { ...l, seq: t.seq, turn: t.turn };
  const after = clean(renderToString(<TurnPage a={a} t={t} review={r} labelMode mine={saved} onSaveLabel={noop} onNextUnlabeled={noop} />));
  expect(after).toContain('On to the next turn to label.');
  // Once labeled, Rotom says what you said next to what it thinks, and offers to change the label.
  expect(after).toContain('You said');
  expect(after).toContain('change my label');
  // On the latest call, Rotom cheers a run of agreement and says how the player's calls add up.
  if (r.label !== 'Unrated') {
    const agreed: LabelRecord = { ...saved, label: r.label, engine: { ...saved.engine, label: r.label } };
    const record = { calls: 5, agreed: 4, close: 5, streak: 3, best: 3, recent: { calls: 5, agreed: 4 }, lastAt: agreed.at, rolling: [], trend: null, xp: 60, gain: 25 };
    const cheer = clean(renderToString(<TurnPage a={a} t={t} review={r} labelMode mine={agreed} onSaveLabel={noop} record={record} />));
    // Reopening the latest call later doesn't tell of its run again: that's only in the visit it was made.
    expect(cheer).not.toContain('in a row');
    const { Streak } = await import('../../components/Talk');
    const run = clean(renderToString(<Streak r={record} agreed />));
    expect(run).toContain('3 calls in a row');
    expect(run).toContain('Your best run yet.');
    expect(clean(renderToString(<Streak r={record} agreed={false} />))).toBe('');
    // The EXP it earned pops up after a save in the browser, not in the dialogue box.
    expect(cheer).not.toContain('EXP');
  }
  // The opponent's turns are shown but not rated.
  const theirs = halfTurns(a).find(x => !x.mine && x.turn === 4)!;
  const tp = clean(renderToString(<TurnPage a={a} t={theirs} labelMode={false} onSaveLabel={noop} />));
  expect(tp).not.toContain('talk-replies');
  expect(tp).toContain('doesn&#x27;t rate their turns');
  expect(sum(false)).not.toContain('Them');
});

it('renders the share consent, a shared game\'s status, and the share card', async () => {
  const { ShareCard, ShareConsent, ShareStatus } = await import('../../components/Share');
  const none = async () => null;
  const ai: LabelRecord = { ...l, labeler: 'ai:claude', label: 'Best' };
  const consent = renderToString(<ShareConsent person="me" labels={[l, ai]} onShare={none} />).replace(/<!-- -->/g, '');
  expect(consent).toContain('Yours (“me”): 1 turn');
  expect(consent).toContain('ai:claude: 1 turns');
  expect(consent).toContain('both players&#x27; names taken out');
  expect(consent).toContain('withdraw it at any time');
  expect(consent).toContain("can&#x27;t be unlearned");
  expect(consent).toContain('Agree and share');
  // Nothing labeled: nothing to share yet.
  expect(renderToString(<ShareConsent person="me" labels={[]} onShare={none} />)).toContain('Label some of your turns first');
  const held = renderToString(<ShareStatus share={{ id: 'p1', logKey: 'k', status: 'held', reason: 'finish calibration', createdAt: '' }} onWithdraw={none} />);
  expect(held).toContain('Shared: on hold');
  expect(held).toContain('finish calibration');
  expect(held).toContain('Withdraw');
  expect(renderToString(<ShareCard share={undefined} person="me" labels={[l]} onShare={none} onWithdraw={none} />)).toContain('Checking whether');
  expect(renderToString(<ShareCard share={null} person="me" labels={[l]} onShare={none} onWithdraw={none} />)).toContain('Share for training</button>');
});

it('renders the library with sharing on, before the games\' pool keys are worked out', () => {
  const html = renderToString(
    <Library games={[g]} labels={[l]} labeler="me" onLabeler={noop} onOpen={noop} onPlayedOn={noop}
      onExport={noop} onImport={noop} onStats={noop} bytes={1000} signedIn
      pool={{ shares: new Map(), onShare: async () => null, onWithdraw: async () => null }} />,
  );
  expect(html).toContain('Gardevoir ex');
  // Until its key is known, a game shows neither a status nor a Share button.
  expect(html).not.toContain('>Share<');
});

it('labels a gold game: final answers and no better line in calibration', async () => {
  const { LabelCard, CompareCard } = await import('../../components/Panels');
  const { analyze } = await import('../analyze');
  const a = analyze(SAMPLE_LOG, '');
  if ('error' in a) throw new Error(a.error);
  const r = a.reviews[0];
  const card = (opts?: { final?: boolean; betterLine?: boolean }) => renderToString(<LabelCard turn={1} onSave={noop} onJumpEnd={noop} atTurnEnd opts={opts} />);
  expect(card()).toContain('Better line');
  expect(card({ final: true, betterLine: false })).not.toContain('Better line');
  expect(card({ final: true, betterLine: false })).toContain('final once saved');
  const mine: LabelRecord = { ...l, seq: r.seq, turn: r.turn };
  expect(renderToString(<CompareCard mine={mine} r={r} onEdit={noop} />)).toContain('>Edit<');
  expect(renderToString(<CompareCard mine={mine} r={r} />)).not.toContain('>Edit<');
});

it('renders the calibration and admin pages signed out, and the menu for each kind of player', async () => {
  const { CalibratePage } = await import('../../components/Calibrate');
  const { AdminPage } = await import('../../components/Admin');
  const { SiteMenu } = await import('../../components/SiteNav');
  const foot = () => null;
  expect(renderToString(<CalibratePage c={null} onDownload={noop} footer={foot} />)).toContain('no calibration');
  expect(renderToString(<AdminPage c={null} games={[]} labels={[]} labeler="me" libraryReady footer={foot} />)).toContain('Admins only');
  // The side menu is a dialog that renders its items even while closed.
  const menu = (signedIn: boolean, admin: boolean) => renderToString(<SiteMenu page="/home" signedIn={signedIn} admin={admin}><p /></SiteMenu>);
  expect(menu(false, false)).not.toContain('Calibrate');
  expect(menu(true, false)).toContain('Calibrate');
  expect(menu(true, false)).not.toContain('>Admin<');
  expect(menu(true, true)).toContain('>Admin<');
});

it('asks for only the player\'s own calibration answers and tiers (an admin can read everyone\'s)', async () => {
  const { loadCalibration } = await import('../../cloud');
  const filters: Record<string, string[]> = {};
  const query = (table: string) => {
    const q = {
      select: () => q, order: () => q,
      eq: (col: string, v: string) => { (filters[table] ??= []).push(`${col}=${v}`); return q; },
      range: async () => ({ data: [], error: null }),
    };
    return q;
  };
  const r = await loadCalibration({ from: query } as never, 'me-id');
  expect(r).toEqual({ games: [], answers: [], tiers: [] });
  expect(filters.calibration_labels).toEqual(['user_id=me-id']);
  expect(filters.labeler_tiers).toEqual(['user_id=me-id']);
  expect(filters.gold_games).toBeUndefined();
});

it('keeps a gold game whose labels failed: its id comes back with the error', async () => {
  const { addGoldGame } = await import('../../cloud');
  const c = { from: (t: string) => (t === 'gold_games'
    ? { insert: async () => ({ error: null }) }
    : { upsert: async () => ({ error: { message: 'network' } }) }) };
  const r = await addGoldGame(c as never, 'me-id', { log: 'x', deck: '', note: '' }, [{ seq: 1, turn: 1, label: 'Good', confidence: 2, at: '' }]);
  expect('id' in r && r.id).toBeTruthy();
  expect(r.error).toMatch(/added, but its labels weren't: Couldn't save the gold label: network/);
});

it('tells the admin what happens after a game goes into the gold set', async () => {
  const { GoldSteps } = await import('../../components/Admin');
  const start = renderToString(<GoldSteps games={0} rated={0} labeled={0} total={0} />);
  expect(start).toContain('What happens next');
  expect(start).toContain('Label every turn of it blind');
  expect(start).not.toContain('✓');
  const mid = renderToString(<GoldSteps games={2} rated={12} labeled={12} total={20} />).replace(/<!-- -->/g, '');
  expect(mid).toContain('8 turns left');
  expect(mid).toContain('Now: 2 games, 12 turns.');
  expect(mid.match(/✓/g)).toHaveLength(1);
});

it('shows the player\'s track record, named Instinct, under the skill chart: what unlocks it, then whether it\'s rising', async () => {
  const { TrackRecord } = await import('../../components/Profile');
  const clean = (h: string) => h.replace(/<!-- -->/g, '');
  const base = { calls: 6, agreed: 3, close: 5, streak: 1, best: 3, recent: { calls: 6, agreed: 3 }, rolling: [], trend: null, xp: 120, gain: 10 };
  const early = clean(renderToString(<TrackRecord r={base} />));
  expect(early).toContain('Instinct');
  expect(early).toContain('50%');
  // Under ten calls it isn't on the chart yet; then it's the trend that's next.
  expect(early).toContain('Rate 4 more turns');
  expect(early).toContain('Instinct joins your skill chart');
  expect(clean(renderToString(<TrackRecord r={{ ...base, calls: 12 }} />))).toContain('Rate 8 more turns before Rotom tells you, and your trend unlocks');
  // The level isn't Instinct's alone any more: it's under the player's name, for the whole skill chart.
  expect(early).not.toContain('Lv.');
  // The bar alone fills from where it was before the call: 35 EXP is level 1, and the 25 just earned reach level 2.
  const { ExpBar } = await import('../../components/ExpBar');
  const bar = clean(renderToString(<ExpBar xp={60} gain={25} animate />));
  expect(bar).toContain('Lv. 1');
  expect(bar).toContain('+25 EXP');
  const rolling = [0.4, 0.4, 0.5, 0.5, 0.5, 0.6, 0.6, 0.6, 0.6, 0.7, 0.7, 0.8];
  const rising = clean(renderToString(<TrackRecord r={{ ...base, calls: 21, agreed: 13, rolling, trend: 0.4 }} />));
  expect(rising).toContain('▲ +40 pts');
  expect(rising).toContain('New high!');
  expect(rising).toContain('getting sharper');
  const falling = clean(renderToString(<TrackRecord r={{ ...base, calls: 21, agreed: 10, rolling: [...rolling].reverse(), trend: -0.4 }} />));
  expect(falling).toContain('▼ -40 pts');
  expect(falling).not.toContain('New high!');
});

it('shows the player\'s level under their name, with where its EXP came from', async () => {
  const { Profile } = await import('../../components/Profile');
  const clean = (h: string) => h.replace(/<!-- -->/g, '');
  const games = [{ id: 'g1', log: '', deck: '', swap: false, source: 'manual' as const, addedAt: '2026-12-01T00:00:00Z', user: 'Me', opponent: 'Opp', userDeck: 'Deck A', oppDeck: 'Deck X', turns: 5 }];
  const record = { calls: 6, agreed: 3, close: 5, streak: 1, best: 3, recent: { calls: 6, agreed: 3 }, rolling: [], trend: null, xp: 120, gain: 0 };
  const html = clean(renderToString(<Profile games={games} facts={new Map()} onOpen={() => {}} record={record} />));
  // 120 EXP, all from Instinct: level 2, 30 short of level 3. It has its own box, between the profile data and the skill chart,
  // with the explanation folded away.
  expect(html).toContain('Lv. 2');
  expect(html).toContain('30 to Lv. 3');
  expect(html).toContain('So far: Instinct 120.');
  expect(html).toContain('<summary>How EXP works</summary>');
  expect(html.indexOf('Lv. 2')).toBeLessThan(html.indexOf('Skill chart'));
  expect(html).toContain('>League</label>');
  expect(html).not.toContain('>Rank</label>');
  expect(clean(renderToString(<Profile games={games} facts={new Map()} onOpen={() => {}} />))).not.toContain('So far');
  // The tags sit on the League and Games row, before the stat tiles and the Level box; none, no Tags label.
  const won = [{ ...games[0], winner: 'Me' }];
  const facts = new Map([['g1', { accuracy: 80, labels: { Best: 1, Good: 0, Inaccuracy: 0, Mistake: 0, Unrated: 0 }, axes: { prizes: { sum: 0, n: 0 }, pressure: { sum: 0, n: 0 }, setup: { sum: 0, n: 0 }, defence: { sum: 0, n: 0 } }, taken: 6, given: 4, worstDeficit: 2 }]]);
  const tagged = clean(renderToString(<Profile games={won} facts={facts} onOpen={() => {}} />));
  expect(tagged).toContain('aria-label="Player tags"');
  expect(tagged.indexOf('profile-range')).toBeLessThan(tagged.indexOf('aria-label="Player tags"'));
  expect(tagged.indexOf('aria-label="Player tags"')).toBeLessThan(tagged.indexOf('stat-tiles'));
  expect(tagged.indexOf('stat-tiles')).toBeLessThan(tagged.indexOf('Lv. 1'));
  expect(html).not.toContain('Player tags');
});
