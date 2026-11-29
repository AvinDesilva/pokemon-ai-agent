// The site's pages, read from the address bar. A small History API router: the app is one page, and these paths pick the
// screen. The host serves index.html for every path (see docs/hosting-aws.md, "Page addresses").
//   /home                 paste a log (the landing page; / goes here)
//   /battlelogs           saved games          /battlelogs/stats   label agreement stats
//   /reviewer             pick a game          /reviewer/<id>      one game's review (id = hashLog of its log)
//   /about                how the reviewer decides
//   /signin               sign in
// Opened from disk (the single-file build, `npm run build:single`), there's no server to answer these paths, so the
// page keeps them after a # instead: index.html#/about.
import { useEffect, useState } from 'react';

export type Route =
  | { name: 'home' } | { name: 'battlelogs' } | { name: 'stats' } | { name: 'reviewer' }
  | { name: 'game'; id: string } | { name: 'about' } | { name: 'signin' } | { name: 'notfound'; path: string };

/** The section of the site a route belongs to, for the menu. */
export type Section = 'home' | 'battlelogs' | 'reviewer' | 'about';

export const PATHS = { home: '/home', battlelogs: '/battlelogs', stats: '/battlelogs/stats', reviewer: '/reviewer', about: '/about', signin: '/signin' } as const;
export const gamePath = (id: string) => `${PATHS.reviewer}/${encodeURIComponent(id)}`;

/** The route for a path. Trailing slashes are ignored (the host adds one to some paths). */
export function parseRoute(pathname: string): Route {
  const p = pathname.replace(/\/+$/, '') || '/';
  if (p === '/' || p === '/index.html' || p === PATHS.home) return { name: 'home' };
  if (p === PATHS.battlelogs) return { name: 'battlelogs' };
  if (p === PATHS.stats) return { name: 'stats' };
  if (p === PATHS.reviewer) return { name: 'reviewer' };
  if (p === PATHS.about) return { name: 'about' };
  if (p === PATHS.signin) return { name: 'signin' };
  const g = p.match(/^\/reviewer\/([^/]+)$/);
  if (g) {
    // A hand-edited or cut-off link can hold a broken % escape, which decoding would throw on.
    try { return { name: 'game', id: decodeURIComponent(g[1]) }; } catch { return { name: 'notfound', path: p }; }
  }
  return { name: 'notfound', path: p };
}

export function sectionOf(r: Route): Section | undefined {
  if (r.name === 'home') return 'home';
  if (r.name === 'battlelogs' || r.name === 'stats') return 'battlelogs';
  if (r.name === 'reviewer' || r.name === 'game') return 'reviewer';
  if (r.name === 'about') return 'about';
  return undefined;
}

/** The address a route is shown at (the canonical one: / and trailing slashes become their page's path). */
export function pathOf(r: Route): string {
  switch (r.name) {
    case 'game': return gamePath(r.id);
    case 'notfound': return r.path;
    case 'stats': return PATHS.stats;
    default: return PATHS[r.name];
  }
}

const hasWindow = typeof window !== 'undefined';
const EVENT = 'tcgr:navigate';
/** Addresses go after a # (opened from disk, where only the file itself exists). */
const HASH = hasWindow && window.location.protocol === 'file:';

/** The path of the page showing now. */
const currentPath = () => (HASH ? window.location.hash.replace(/^#/, '') || '/' : window.location.pathname);
/** What to put in a link or the address bar for a path. */
export const hrefOf = (path: string) => (HASH ? `#${path}` : path);

/** Go to a path. `replace` swaps the current history entry instead of adding one. */
export function navigate(path: string, { replace = false } = {}) {
  if (!hasWindow) return;
  if (path !== currentPath()) {
    if (replace) window.history.replaceState(null, '', hrefOf(path)); else window.history.pushState(null, '', hrefOf(path));
  }
  window.dispatchEvent(new Event(EVENT));
}

/** The current route, kept in step with the address bar (links, Back and Forward). Rendered on a server: the home page. */
export function useRoute(): Route {
  const [path, setPath] = useState(() => (hasWindow ? currentPath() : PATHS.home));
  useEffect(() => {
    const sync = () => setPath(currentPath());
    window.addEventListener('popstate', sync);
    window.addEventListener('hashchange', sync);
    window.addEventListener(EVENT, sync);
    // Show the canonical address: / becomes /home, and a trailing slash is dropped. The search and hash (a sign-in
    // redirect can carry one) are kept.
    const canonical = pathOf(parseRoute(currentPath()));
    if (canonical !== currentPath()) {
      window.history.replaceState(null, '', HASH ? `${window.location.pathname}#${canonical}` : canonical + window.location.search + window.location.hash);
      sync();
    }
    return () => { window.removeEventListener('popstate', sync); window.removeEventListener('hashchange', sync); window.removeEventListener(EVENT, sync); };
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
