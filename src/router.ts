// The site's pages, read from the address bar. A small History API router: the app is one page, and these paths pick the
// screen. The host serves index.html for every path (see docs/hosting-aws.md, "Page addresses").
//   /home                 paste a log (the landing page; / goes here)
//   /battlelogs           saved games          /battlelogs/stats   label agreement stats
//   /reviewer             pick a game          /reviewer/<id>      one game's review (id = hashLog of its log)
//   /about                how the reviewer works         /about#legal  its privacy and licences section
//   /signin               sign in
//   /calibrate            label gold games blind (signed in)   /calibrate/<id>     one gold game
//   /handcheck            rate chosen turns blind, then the engine's (signed in)   /handcheck/<set>   one set
//   /admin                the gold set (admins)                /admin/gold/<id>    label one gold game
//   /admin/pool           the shared games queue (admins)      /admin/pool/<id>    one shared game, to decide
// Opened from disk (the single-file build, `npm run build:single`), there's no server to answer these paths, so the
// page keeps them after a # instead: index.html#/about (and index.html#/about#legal for a section).
import { useEffect, useState } from 'react';
import { scrollToElement } from './viewport';

export type Route =
  | { name: 'home' } | { name: 'battlelogs' } | { name: 'stats' } | { name: 'reviewer' }
  | { name: 'game'; id: string } | { name: 'about' } | { name: 'signin' }
  | { name: 'calibrate'; id?: string } | { name: 'handcheck'; id?: string } | { name: 'admin'; id?: string } | { name: 'pool'; id?: string } | { name: 'notfound'; path: string };

/** The section of the site a route belongs to, for the menu. */
export type Section = 'home' | 'battlelogs' | 'reviewer' | 'calibrate' | 'admin' | 'about';

export const PATHS = {
  home: '/home', battlelogs: '/battlelogs', stats: '/battlelogs/stats', reviewer: '/reviewer', about: '/about', signin: '/signin',
  calibrate: '/calibrate', handcheck: '/handcheck', admin: '/admin', pool: '/admin/pool',
} as const;
export const gamePath = (id: string) => `${PATHS.reviewer}/${encodeURIComponent(id)}`;
/** A gold game on the calibration page, and on the admin page (where the admin labels it). */
export const calibratePath = (id: string) => `${PATHS.calibrate}/${encodeURIComponent(id)}`;
/** A set of turns on the hand-check page: the link to share with players. */
export const handcheckPath = (set: string) => `${PATHS.handcheck}/${encodeURIComponent(set)}`;
export const goldPath = (id: string) => `${PATHS.admin}/gold/${encodeURIComponent(id)}`;
/** A shared game in the admins' queue. */
export const poolPath = (id: string) => `${PATHS.pool}/${encodeURIComponent(id)}`;
/** The About page's section on privacy and the licences the card data and the font ship with. */
export const LEGAL_PATH = `${PATHS.about}#legal`;

/** The route for a path. Trailing slashes are ignored (the host adds one to some paths). */
export function parseRoute(pathname: string): Route {
  const p = pathname.replace(/\/+$/, '') || '/';
  if (p === '/' || p === '/index.html' || p === PATHS.home) return { name: 'home' };
  if (p === PATHS.battlelogs) return { name: 'battlelogs' };
  if (p === PATHS.stats) return { name: 'stats' };
  if (p === PATHS.reviewer) return { name: 'reviewer' };
  if (p === PATHS.about) return { name: 'about' };
  if (p === PATHS.signin) return { name: 'signin' };
  if (p === PATHS.calibrate) return { name: 'calibrate' };
  if (p === PATHS.handcheck) return { name: 'handcheck' };
  if (p === PATHS.admin) return { name: 'admin' };
  if (p === PATHS.pool) return { name: 'pool' };
  // A hand-edited or cut-off link can hold a broken % escape, which decoding would throw on.
  const id = (re: RegExp) => { const m = p.match(re); if (!m) return undefined; try { return decodeURIComponent(m[1]); } catch { return null; } };
  for (const [re, name] of [[/^\/reviewer\/([^/]+)$/, 'game'], [/^\/calibrate\/([^/]+)$/, 'calibrate'], [/^\/handcheck\/([^/]+)$/, 'handcheck'], [/^\/admin\/gold\/([^/]+)$/, 'admin'], [/^\/admin\/pool\/([^/]+)$/, 'pool']] as const) {
    const x = id(re);
    if (x === null) return { name: 'notfound', path: p };
    if (x !== undefined) return { name, id: x };
  }
  return { name: 'notfound', path: p };
}

export function sectionOf(r: Route): Section | undefined {
  if (r.name === 'home') return 'home';
  if (r.name === 'battlelogs' || r.name === 'stats') return 'battlelogs';
  if (r.name === 'reviewer' || r.name === 'game') return 'reviewer';
  if (r.name === 'about') return 'about';
  if (r.name === 'calibrate' || r.name === 'handcheck') return 'calibrate';
  if (r.name === 'admin' || r.name === 'pool') return 'admin';
  return undefined;
}

const RETURN_KEY = 'tcgr:after-signin';
/**
 * Where to go once signed in, for a page that sends the player to sign in (a shared hand-check link), kept an hour.
 * Kept on the device, not the tab: an emailed sign-in link can open in a new tab.
 */
export function returnAfterSignIn(path: string) {
  try { localStorage.setItem(RETURN_KEY, JSON.stringify({ path, at: Date.now() })); } catch { /* storage blocked */ }
}
/** The page to go to after signing in, if one was kept in the last hour, and forgets it. */
export function takeReturnAfterSignIn(): string | undefined {
  try {
    const v = JSON.parse(localStorage.getItem(RETURN_KEY) || 'null') as { path?: unknown; at?: unknown } | null;
    localStorage.removeItem(RETURN_KEY);
    // Only a path on this site.
    if (v && typeof v.path === 'string' && /^\/(?!\/)/.test(v.path) && typeof v.at === 'number' && Date.now() - v.at < 3600_000) return v.path;
  } catch { /* storage blocked or bad value */ }
  return undefined;
}

/** The address a route is shown at (the canonical one: / and trailing slashes become their page's path). */
export function pathOf(r: Route): string {
  switch (r.name) {
    case 'game': return gamePath(r.id);
    case 'notfound': return r.path;
    case 'stats': return PATHS.stats;
    case 'calibrate': return r.id ? calibratePath(r.id) : PATHS.calibrate;
    case 'handcheck': return r.id ? handcheckPath(r.id) : PATHS.handcheck;
    case 'admin': return r.id ? goldPath(r.id) : PATHS.admin;
    case 'pool': return r.id ? poolPath(r.id) : PATHS.pool;
    default: return PATHS[r.name];
  }
}

const hasWindow = typeof window !== 'undefined';
const EVENT = 'tcgr:navigate';
/** Addresses go after a # (opened from disk, where only the file itself exists). */
const HASH = hasWindow && window.location.protocol === 'file:';

/** The path of the page showing now, without a section's #id. */
const currentPath = () => (HASH ? window.location.hash.replace(/^#/, '').split('#')[0] || '/' : window.location.pathname);
/** The id of the section the address points to (/about#legal), if any. */
const sectionId = () => (HASH ? window.location.hash.replace(/^#/, '').split('#')[1] : window.location.hash.replace(/^#/, '')) ?? '';
/** What to put in a link or the address bar for a path. */
export const hrefOf = (path: string) => (HASH ? `#${path}` : path);

// The app puts the scroll position back itself (scrollForPage), once the page it belongs to has rendered: the browser's
// own restoring runs before a page drawn by script is there to scroll.
if (hasWindow && 'scrollRestoration' in window.history) window.history.scrollRestoration = 'manual';
/** Set when the page changed by Back or Forward, until scrollForPage reads it. */
let fromHistory = false;

/** Go to a path, which can end in a section's #id. `replace` swaps the current history entry instead of adding one. */
export function navigate(path: string, { replace = false } = {}) {
  if (!hasWindow) return;
  const [page, id] = path.split('#');
  const samePage = page === currentPath();
  if (!samePage || (id ?? '') !== sectionId()) {
    if (replace) window.history.replaceState(null, '', hrefOf(path));
    else {
      // Remember where the page being left was scrolled to, for coming Back to it.
      window.history.replaceState({ ...(window.history.state ?? {}), scrollY: window.scrollY }, '');
      window.history.pushState(null, '', hrefOf(path));
    }
  }
  fromHistory = false;
  // Already on the page: the page doesn't change, so go to the section here.
  if (samePage && id) { const el = document.getElementById(id); if (el) scrollToElement(el); }
  window.dispatchEvent(new Event(EVENT));
}

/**
 * Where a page that just appeared should scroll to: where it was left, after Back or Forward; otherwise the section the
 * address names (less its scroll-margin-top, which clears the top bar), or the page's top.
 */
export function scrollForPage(): number {
  const back = fromHistory;
  fromHistory = false;
  const saved = window.history.state?.scrollY;
  if (back && typeof saved === 'number') return saved;
  const el = sectionId() ? document.getElementById(sectionId()) : null;
  if (!el) return 0;
  return el.getBoundingClientRect().top + window.scrollY - (parseFloat(getComputedStyle(el).scrollMarginTop) || 0);
}

/** The current route, kept in step with the address bar (links, Back and Forward). Rendered on a server: the home page. */
export function useRoute(): Route {
  const [path, setPath] = useState(() => (hasWindow ? currentPath() : PATHS.home));
  useEffect(() => {
    /** The page showing, and the full address last handled (opened from disk, Back fires both popstate and hashchange). */
    let shown = currentPath();
    let seen = window.location.href;
    const sync = () => { shown = currentPath(); seen = window.location.href; setPath(shown); };
    const back = () => {
      if (window.location.href === seen) return;
      fromHistory = true;
      // Back or Forward between a page and one of its sections (/about and /about#legal): the page doesn't change, so
      // the app's scrolling for a new page doesn't run. Scroll here: to where it was left, or to the section.
      if (currentPath() === shown) window.scrollTo(0, scrollForPage());
      sync();
    };
    window.addEventListener('popstate', back);
    window.addEventListener('hashchange', back);
    window.addEventListener(EVENT, sync);
    // Show the canonical address: / becomes /home, and a trailing slash is dropped. The search and hash (a sign-in
    // redirect can carry one) are kept.
    const canonical = pathOf(parseRoute(currentPath()));
    if (canonical !== currentPath()) {
      window.history.replaceState(null, '', HASH ? `${window.location.pathname}#${canonical}` : canonical + window.location.search + window.location.hash);
      sync();
    }
    return () => { window.removeEventListener('popstate', back); window.removeEventListener('hashchange', back); window.removeEventListener(EVENT, sync); };
  }, []);
  return parseRoute(path);
}

/** A link to one of the site's pages: a real link (so it can open in a new tab), followed in place when clicked. */
export function linkProps(path: string, after?: () => void) {
  return {
    href: hrefOf(path),
    onClick: (e: React.MouseEvent<HTMLAnchorElement>) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      navigate(path);
      after?.();
    },
  };
}
