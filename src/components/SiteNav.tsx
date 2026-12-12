// The site's menu (a hamburger button in every top bar that opens a side bar of the site's pages), footer, and the
// privacy and licences section the footer and the menu link to (at the end of the About page).
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { LEGAL_PATH, PATHS, linkProps, type Section } from '../router';
import FONT_LICENSE from '../assets/fonts/pmd/license.txt?raw';
import FONT_README from '../assets/fonts/pmd/readme.txt?raw';
// The MIT notice has to ship with the card data, so the About page's legal section carries it.
import TCGDEX_LICENSE from '../data/LICENSE-tcgdex.txt?raw';
import { RotomSays } from './Rotom';
import { AccountButton } from './AccountButton';

/** Opens the side menu. Provided once by SiteMenu, so any top bar can hold the button. */
const MenuContext = createContext<() => void>(() => {});

/**
 * Holds whether the side menu is open, around the whole app. The state lives here, not in the app, so opening and
 * closing the menu re-renders only the menu: the page under it is passed in as children and left as it is.
 * `page` is the address showing: when it changes (a choice in the menu, or Back while it's open), the menu closes.
 */
export function SiteMenu({ current, page, children, signedIn = false, admin = false }: {
  current?: Section; page: string; children: ReactNode;
  /** Calibration is for signed-in players, and the admin page for admins (the database is the real gate). */
  signedIn?: boolean; admin?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const show = useCallback(() => setOpen(true), []);
  const hide = useCallback(() => setOpen(false), []);
  const [shownFor, setShownFor] = useState(page);
  if (shownFor !== page) { setShownFor(page); setOpen(false); }
  return (
    <MenuContext.Provider value={show}>
      {children}
      <SideMenu open={open} onClose={hide} current={current} signedIn={signedIn} admin={admin} />
    </MenuContext.Provider>
  );
}

/** The hamburger button that opens the side menu. */
export function MenuButton() {
  const open = useContext(MenuContext);
  return (
    <button className="icon-btn menu-btn" onClick={open} aria-label="Open the menu" aria-haspopup="dialog">
      <span className="burger" aria-hidden />
    </button>
  );
}

/**
 * A top bar with the menu button: a page's name, an optional line under it, buttons on the right, and the account
 * button at the right end (when the app has accounts).
 */
export function SiteBar({ title, sub, children, barRef, back, account = true }: {
  title: ReactNode; sub?: ReactNode; children?: ReactNode; barRef?: React.Ref<HTMLElement>;
  /** A sub-page's way back to its parent page (Stats goes back to Battle logs). */
  back?: { label: string; onClick: () => void };
  /** False leaves out the account button (the sign-in page itself). */
  account?: boolean;
}) {
  return (
    <header className="topbar" ref={barRef}>
      <MenuButton />
      {back && <button className="icon-btn" onClick={back.onClick} aria-label={back.label}>←</button>}
      <div className="matchup">{title}{sub}</div>
      {children}
      {account && <AccountButton />}
    </header>
  );
}

const ITEMS: { section: Section; path: string; label: string; hint: string; who?: 'signedIn' | 'admin' }[] = [
  { section: 'home', path: PATHS.home, label: 'Home', hint: 'Paste a battle log' },
  { section: 'battlelogs', path: PATHS.battlelogs, label: 'Battle logs', hint: 'Your saved games' },
  { section: 'reviewer', path: PATHS.reviewer, label: 'Reviewer', hint: 'Go through a game' },
  { section: 'calibrate', path: PATHS.calibrate, label: 'Calibrate', hint: 'Rate gold games blind', who: 'signedIn' },
  { section: 'admin', path: PATHS.admin, label: 'Admin', hint: 'The gold set and shared games', who: 'admin' },
  { section: 'about', path: PATHS.about, label: 'About', hint: 'How the reviewer decides' },
];

/**
 * The side bar: the site's pages as a menu, the current one marked with the cursor, as in the games' menus. A modal
 * <dialog>, so the page behind it can't be reached until it closes (Esc, the close button, a tap outside or a choice).
 */
function SideMenu({ open, onClose, current, signedIn, admin }: { open: boolean; onClose: () => void; current?: Section; signedIn: boolean; admin: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open) {
      d.classList.remove('closing');
      if (!d.open) d.showModal(); // slides in by its CSS animation
      return;
    }
    if (!d.open) return;
    // Closing slides the panel out first (the "closing" animation in index.css), then closes the dialog. With reduced
    // motion, or no Web Animations, it closes at once.
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches || typeof d.getAnimations !== 'function') { d.close(); return; }
    let live = true;
    const finish = () => { if (!live) return; live = false; d.classList.remove('closing'); if (d.open) d.close(); };
    d.classList.add('closing');
    // The dialog's own animation only: the panel's blinking cursor and Rotom's arrow run forever.
    Promise.all(d.getAnimations().map(a => a.finished)).then(finish, finish);
    const fallback = setTimeout(finish, 400);
    // Opened again before the slide out ended: keep it open.
    return () => { live = false; clearTimeout(fallback); };
  }, [open]);
  return (
    <dialog
      ref={ref} className="side-menu" aria-label="Site menu" onClose={onClose}
      // Esc: slide out like the other ways of closing, instead of the browser closing it at once.
      onCancel={e => { e.preventDefault(); onClose(); }}
      // A tap on the dimmed backdrop lands on the dialog itself, outside its panel.
      onClick={e => { if (e.target === e.currentTarget) onClose(); }}
    >
      <nav className="side-panel" aria-label="Pages">
        <div className="side-head">
          <RotomSays mood="grin"><p>Where to?</p></RotomSays>
          <button className="icon-btn" onClick={onClose} aria-label="Close the menu">✕</button>
        </div>
        <ul className="side-list">
          {ITEMS.filter(i => !i.who || (i.who === 'admin' ? admin : signedIn)).map(i => (
            <li key={i.section}>
              <a className={`side-item ${current === i.section ? 'on' : ''}`} aria-current={current === i.section ? 'page' : undefined} {...linkProps(i.path, onClose)}>
                <span className="cursor" aria-hidden>▶</span>
                <span><b>{i.label}</b><small>{i.hint}</small></span>
              </a>
            </li>
          ))}
        </ul>
        <a className="side-legal small" {...linkProps(LEGAL_PATH, onClose)}>{LEGAL_TITLE}</a>
      </nav>
    </dialog>
  );
}

/**
 * A page's footer: a note about the page (optional), where games are kept, and links to the privacy policy and to the
 * licences (the About page's legal section). One short line, so it doesn't crowd the end of a page.
 */
export function SiteFooter({ note, signedIn }: { note?: ReactNode; signedIn: boolean }) {
  return (
    <footer className="site-footer muted small center">
      {note && <p>{note}</p>}
      <p>
        {signedIn ? 'Games you review are saved to your account, where only you can see them.' : 'Everything runs in your browser. Nothing is uploaded.'}
        {' '}<a href={`${import.meta.env.BASE_URL}privacy.html`}>Privacy policy</a>
        {' · '}<a {...linkProps(LEGAL_PATH)}>Legal and licences</a>
      </p>
      <p>{NOT_AFFILIATED}</p>
    </footer>
  );
}

/** The unofficial-fan-tool notice, in full on the About page and as one line in every footer. */
export const NOT_AFFILIATED = 'Unofficial fan tool. Not affiliated with, endorsed or sponsored by Nintendo, The Pokémon Company, Creatures or GAME FREAK.';
export const LEGAL_TITLE = 'Legal, privacy and licences';

/**
 * The About page's last section: the unofficial-fan-tool notice, the privacy policy, and the licences the card data and
 * the font ship with.
 */
export function LegalSection() {
  return (
    <section id="legal" className="legal">
      <h2 className="section-title">{LEGAL_TITLE}</h2>
      <p>
        This is an unofficial fan tool. It isn't affiliated with, endorsed, sponsored or approved by Nintendo, The Pokémon
        Company, Creatures or GAME FREAK. Pokémon, Pokémon TCG Live, and the names of Pokémon and cards are trademarks of
        their owners, used here only to name what appears in your own battle logs. It shows no card images.
      </p>
      <p>
        Signed out, everything runs in your browser and nothing is uploaded. Signed in, the games you review are saved to
        your account, where only you can see them. The <a href={`${import.meta.env.BASE_URL}privacy.html`}>privacy policy</a> has the details.
      </p>
      <details className="licence">
        <summary>Card data: TCGdex, MIT License</summary>
        <pre>{TCGDEX_LICENSE}</pre>
      </details>
      <details className="licence">
        <summary>Font: PKMN Mystery Dungeon by N0tHumqn, SIL Open Font License</summary>
        {/* The font's terms: it travels with every file from its archive, so the readme ships beside the licence. */}
        <pre>{FONT_README}</pre>
        <pre>{FONT_LICENSE}</pre>
      </details>
    </section>
  );
}
