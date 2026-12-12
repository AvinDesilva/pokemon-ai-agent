import { it, expect } from 'vitest';
import { renderToString } from 'react-dom/server';
import { AccountButton } from '../../components/AccountButton';
import { AccountContext, type AccountState } from '../../components/accountContext';
import { SiteBar } from '../../components/SiteNav';

const noop = () => {};
const html = (state: AccountState, bar = false) => renderToString(
  <AccountContext.Provider value={state}>{bar ? <SiteBar title="Home" account={false} /> : <AccountButton />}</AccountContext.Provider>,
);

it('shows no account button when the app has no accounts', () => {
  expect(html(null)).toBe('');
});

it('offers to sign in with an outline person when signed out', () => {
  const out = html({ onSignIn: noop, onSignOut: noop });
  expect(out).toContain('aria-label="Sign in"');
  expect(out).not.toContain('signed-in');
});

it('shows a filled person, and unsaved changes, when signed in', () => {
  const out = html({ email: 'player@example.com', unsaved: true, onSignIn: noop, onSignOut: noop });
  expect(out).toContain('signed-in');
  expect(out).toContain('signed in as player@example.com');
  expect(out).toContain('account-dot');
  // The two looks draw different art.
  const outline = html({ onSignIn: noop, onSignOut: noop }).match(/ d="([^"]+)"/)?.[1];
  const filled = out.match(/ d="([^"]+)"/)?.[1];
  expect(outline && filled && outline !== filled).toBe(true);
});

it('leaves the button out of a top bar that asks it to (the sign-in page)', () => {
  expect(html({ onSignIn: noop, onSignOut: noop }, true)).not.toContain('account-btn');
});
