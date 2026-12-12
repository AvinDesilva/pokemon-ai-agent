// The account button at the right end of every top bar: a pixel-art person that shows whether you're signed in.
// Signed out, it's an outline and opens the sign-in page. Signed in, it's filled in yellow on a badge and opens a small
// menu with who is signed in, whether changes are saved, and Sign out.
import { useContext, useEffect, useId, useRef, useState } from 'react';
import { AccountContext } from './accountContext';


/** The person's art, 11 by 10 art pixels: filled when signed in, an outline when signed out. */
const FILLED = [
  '....###....',
  '...#####...',
  '...#####...',
  '...#####...',
  '....###....',
  '...........',
  '..#######..',
  '.#########.',
  '.#########.',
  '.#########.',
];
const OUTLINE = [
  '....###....',
  '...#...#...',
  '...#...#...',
  '...#...#...',
  '....###....',
  '...........',
  '..#######..',
  '.#.......#.',
  '.#.......#.',
  '.#########.',
];

function pathOf(art: string[]) {
  let d = '';
  art.forEach((row, y) => {
    // Runs of filled pixels in a row, one rectangle each.
    for (let x = 0; x < row.length;) {
      if (row[x] !== '#') { x++; continue; }
      let w = 0;
      while (row[x + w] === '#') w++;
      d += `M${x} ${y}h${w}v1h${-w}z`;
      x += w;
    }
  });
  return d;
}
const PATHS = { filled: pathOf(FILLED), outline: pathOf(OUTLINE) };

/** The person icon; decorative, since its button carries the label. */
export function PersonIcon({ filled }: { filled: boolean }) {
  return (
    <svg className="person-icon" viewBox="0 0 11 10" width={22} height={20} aria-hidden focusable="false" shapeRendering="crispEdges">
      <path d={filled ? PATHS.filled : PATHS.outline} fill="currentColor" />
    </svg>
  );
}

/** The button, and the account menu it opens when signed in. Nothing when the app has no accounts. */
export function AccountButton() {
  const account = useContext(AccountContext);
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const signedIn = !!account?.email;
  // A tap anywhere else, or Esc, closes the menu.
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!wrap.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', esc); };
  }, [open]);
  // Signing out (or being signed out by another tab) closes it too.
  if (open && !signedIn) setOpen(false);
  if (!account) return null;
  if (!signedIn) {
    return (
      <div className="account-wrap">
        <button className="icon-btn account-btn" onClick={account.onSignIn} aria-label="Sign in" title="Sign in">
          <PersonIcon filled={false} />
        </button>
      </div>
    );
  }
  const label = `Account: signed in as ${account.email}${account.unsaved ? ". Some changes aren't saved" : ''}`;
  return (
    <div className="account-wrap" ref={wrap}>
      <button
        className={`icon-btn account-btn signed-in ${open ? 'open' : ''}`} onClick={() => setOpen(o => !o)}
        aria-label={label} title={label} aria-expanded={open} aria-controls={menuId}
      >
        <PersonIcon filled />
        {account.unsaved && <span className="account-dot" aria-hidden />}
      </button>
      {open && (
        <div className="account-menu" id={menuId} role="group" aria-label="Account">
          <p className="small">Signed in as <b>{account.email}</b></p>
          {account.loading && <p className="small muted">Loading your games…</p>}
          {account.unsaved && (
            <div className="row gap">
              <span className="small unsaved">Some changes aren't saved.</span>
              {account.onRetry && <button className="btn small" onClick={account.onRetry}>Retry</button>}
            </div>
          )}
          <button className="btn small ghost" onClick={() => { setOpen(false); account.onSignOut(); }}>Sign out</button>
        </div>
      )}
    </div>
  );
}
