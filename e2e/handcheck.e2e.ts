// The hand-check on the site and its database together: an admin loads a set, two players rate it, and each answer
// lands in the right account. supabase/tests/handcheck_rls.sql checks the access rules alone; this checks that the
// site's own calls work under them. Players sign in by password here (the site offers Google and an emailed link), so
// those two sign-in methods aren't covered.
import { readFileSync } from 'node:fs';
import { createClient, type Session } from '@supabase/supabase-js';
import { expect, test, type Browser, type Page } from '@playwright/test';

const { API_URL = '', ANON_KEY = '', SERVICE_ROLE_KEY = '' } = process.env;
// This test makes accounts and an admin, so it never runs against a hosted project.
if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(API_URL)) throw new Error(`API_URL has to be the local Supabase. Run scripts/e2e.sh. Got: ${API_URL || 'nothing'}`);

const options = { auth: { persistSession: false, autoRefreshToken: false } };
const service = createClient(API_URL, SERVICE_ROLE_KEY, options);
// New names each run, so it can run again on the same database.
const run = Date.now().toString(36);
const SET = `e2e-${run}`;
const LINK = `/handcheck/${SET}`;
const PASSWORD = 'local-test-only';

const games = ['NBQdwXa0-HF9BATv', 'apw_8T3-sTyWMstb', 'UOWHeEV6gyESEzu5'];
const turnsFile = JSON.stringify({
  set: SET,
  turns: [2, 4, 5].map((seq, i) => ({ n: i + 1, game: games[i], seq, arch: `Deck ${i + 1}` })),
  logs: Object.fromEntries(games.map(g => [g, readFileSync(`src/engine/__tests__/fixtures/fullbench/${g}.txt`, 'utf8')])),
});

type Player = { id: string; session: Session };
const made: string[] = [];
async function player(name: string): Promise<Player> {
  const email = `${name}-${run}@example.test`;
  const { data, error } = await service.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true });
  if (error) throw error;
  made.push(data.user.id);
  const signedIn = await createClient(API_URL, ANON_KEY, options).auth.signInWithPassword({ email, password: PASSWORD });
  if (signedIn.error) throw signedIn.error;
  return { id: data.user.id, session: signedIn.data.session };
}

/** Puts the player's session where the site keeps it, as if they had just signed in. */
const signIn = (page: Page, p: Player) => page.evaluate(
  ([key, value]) => localStorage.setItem(key, value), [`sb-${new URL(API_URL).hostname.split('.')[0]}-auth-token`, JSON.stringify(p.session)]);

const errors: string[] = [];
async function open(browser: Browser, p?: Player): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  page.on('pageerror', e => errors.push(e.message));
  if (p) { await page.goto('/about'); await signIn(page, p); }
  return page;
}

const turn = (page: Page, n: number) => page.getByText(`Turn ${n} of 3`);
const rating = (page: Page, label: string) => page.locator('.hc-right .hc-btns').first().getByRole('button', { name: label, exact: true });
const verdict = (page: Page, label: string) => page.locator('.hc-reveal').getByRole('button', { name: label, exact: true });
/** Rates the turn showing, then says whether the player agrees. Returns the engine's rating. */
async function rate(page: Page, blind: string, agree: string): Promise<string> {
  await expect(page.locator('.hc-reveal')).toHaveCount(0); // the engine's rating stays hidden until the player's is in
  await rating(page, blind).click();
  await verdict(page, agree).click();
  await expect(verdict(page, agree)).toHaveClass('on');
  return (await page.locator('.hc-eng').innerText()).split(' ')[0];
}
const saved = async (p: Player) => {
  const { data, error } = await service.from('handcheck_answers').select('blind,agree,note,engine,handcheck_turns!inner(n,set_name)').eq('user_id', p.id).eq('handcheck_turns.set_name', SET);
  if (error) throw error;
  return (data as unknown as { blind: string; agree: string | null; note: string; engine: string; handcheck_turns: { n: number } }[])
    .map(r => ({ n: r.handcheck_turns.n, blind: r.blind, agree: r.agree, note: r.note, engine: r.engine })).sort((a, b) => a.n - b.n);
};

test.afterAll(async () => {
  await service.from('handcheck_turns').delete().like('set_name', `${SET}%`);
  for (const id of made) await service.auth.admin.deleteUser(id);
});

test('an admin loads a set, and two players rate it into their own accounts', async ({ browser }) => {
  const [admin, friend] = [await player('admin'), await player('friend')];
  const { error } = await service.from('admins').insert({ user_id: admin.id });
  expect(error).toBeNull();

  const a = await open(browser, admin);
  await test.step('the admin uploads the turns', async () => {
    await a.goto('/handcheck');
    await expect(a.getByText('Loading…')).toHaveCount(0);
    await a.locator('input[type=file]').setInputFiles({ name: 'turns.json', mimeType: 'application/json', buffer: Buffer.from(turnsFile) });
    // Choosing the file is all it takes: the page goes to the new set and shows the link to share.
    await expect(a).toHaveURL(LINK);
    await expect(a.locator('.hc-card[role=status]')).toContainText(`3 turns are ready. Send players this link: ${new URL(a.url()).origin}${LINK}`);
  });

  let engine1 = '';
  await test.step('the admin rates turn 1, with a note, a name and a level', async () => {
    await a.goto(LINK);
    await expect(turn(a, 1)).toBeVisible();
    engine1 = await rate(a, 'Good', 'Disagree');
    await a.locator('.hc-reveal textarea').fill('Missed the gust');
    await a.getByLabel('Name or handle').fill('Ash');
    await a.getByLabel('Your level').focus();
    await a.getByLabel('Your level').selectOption('Casual');
    await expect.poll(() => saved(admin)).toEqual([{ n: 1, blind: 'Good', agree: 'Disagree', note: 'Missed the gust', engine: engine1 }]);
  });

  const f = await open(browser);
  await test.step('a player with the link signs in and comes back to it', async () => {
    await f.goto(LINK);
    await f.locator('.page').getByRole('link', { name: 'Sign in' }).click();
    await expect(f).toHaveURL('/signin');
    await signIn(f, friend);
    await f.reload();
    await expect(f).toHaveURL(LINK);
    await expect(turn(f, 1)).toBeVisible();
    await expect(f.getByText('Only admins see this')).toHaveCount(0);
  });

  await test.step("the player's answer is their own, and is there on another device", async () => {
    await rating(f, 'Mistake').click();
    // Saved as soon as it's given, before the player says whether they agree.
    await expect.poll(async () => (await saved(friend)).map(r => [r.n, r.blind, r.agree])).toEqual([[1, 'Mistake', null]]);
    await verdict(f, 'Agree').click();
    await expect.poll(() => saved(friend)).toEqual([{ n: 1, blind: 'Mistake', agree: 'Agree', note: '', engine: engine1 }]);
    expect((await saved(admin))[0].blind).toBe('Good');
    const other = await open(browser, friend); // a new browser context holds nothing from the first
    await other.goto(LINK);
    await expect(other.getByText('1 of 3 done')).toBeVisible();
    await expect(rating(other, 'Mistake')).toHaveClass('on');
    await expect(rating(other, 'Best')).toBeDisabled();
    await other.context().close();
  });

  await test.step('a turn retired while the player is on it stops only that turn from saving', async () => {
    await f.getByRole('button', { name: 'Next', exact: true }).click();
    await expect(turn(f, 2)).toBeVisible();
    await a.goto(LINK);
    await a.getByText('Retire or bring back turns').click();
    await a.getByRole('listitem').filter({ hasText: 'Deck 2' }).getByRole('button', { name: 'Retire' }).click();
    await expect(a.getByRole('listitem').filter({ hasText: 'Deck 2' }).getByRole('button', { name: 'Bring back' })).toBeAttached();
    await rate(f, 'Best', 'Not sure');
    await expect(f.getByText('Turn 2 saved on this device only')).toBeVisible();
    await f.getByLabel('Turn to check').selectOption('3. Deck 3');
    await expect(turn(f, 3)).toBeVisible();
    await rate(f, 'Good', 'Agree');
    await expect.poll(async () => (await saved(friend)).map(r => [r.n, r.agree])).toEqual([[1, 'Agree'], [3, 'Agree']]);
  });

  await test.step('an answer given with no connection is sent with the next one', async () => {
    await f.route('**/rest/v1/handcheck_answers*', r => r.abort());
    await verdict(f, 'Disagree').click();
    await expect(f.getByText('Turns 2, 3 saved on this device only')).toBeVisible();
    await f.unroute('**/rest/v1/handcheck_answers*');
    await f.getByLabel('Turn to check').selectOption('1. Deck 1 (done)');
    await verdict(f, 'Not sure').click();
    await expect.poll(async () => (await saved(friend)).map(r => [r.n, r.agree])).toEqual([[1, 'Not sure'], [3, 'Disagree']]);
  });

  await test.step('choosing the same file again keeps the set and its answers', async () => {
    await a.locator('input[type=file]').setInputFiles({ name: 'turns.json', mimeType: 'application/json', buffer: Buffer.from(turnsFile) });
    await expect(a.locator('.hc-card[role=status]')).toContainText(LINK);
    const { count } = await service.from('handcheck_turns').select('id', { count: 'exact', head: true }).like('set_name', `${SET}%`);
    expect(count).toBe(3);
    expect(await saved(friend)).toHaveLength(2);
  });

  await test.step('with two sets, a player picks one from the list', async () => {
    const other = `${SET}-other`;
    const { error: e } = await service.from('handcheck_turns').insert({ set_name: other, n: 1, game: games[0], seq: 2, arch: 'Deck 1', log: JSON.parse(turnsFile).logs[games[0]] });
    expect(e).toBeNull();
    await f.goto('/handcheck');
    await f.getByLabel('Set of turns').selectOption(SET);
    await expect(f).toHaveURL(LINK);
    await expect(f.getByText('2 of 2 done')).toBeVisible();
    await f.getByLabel('Set of turns').selectOption(other);
    await expect(f.getByText('0 of 1 done')).toBeVisible();
  });

  await test.step("the admin sees each player's score", async () => {
    await a.goto(LINK);
    const answers = await saved(friend);
    const mistakes = answers.filter(r => r.engine === 'Mistake').length;
    const row = (who: string) => a.locator('table.hc-res tr').filter({ hasText: who });
    await expect(row('No name given')).toContainText('2 of 2');
    await expect(row('No name given').locator('td').nth(3)).toHaveText(String(mistakes));
    await expect(row('Ash')).toContainText('Casual');
    await expect(row('Ash')).toContainText('1 of 2');
  });

  expect(errors).toEqual([]);
});
