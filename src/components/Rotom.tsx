// Rotom, the app's guide: a portrait in a dialogue box, styled after the Pokémon Mystery Dungeon text box.
// The portraits are 40×40 pixel art in src/assets/rotom/, one per mood, drawn at twice their size. They are tiny, so
// the build inlines them into the bundle (the single-file build included).
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { nextSection, scrollToNextSection } from '../viewport';

const PORTRAITS = import.meta.glob<string>('../assets/rotom/*.png', { eager: true, import: 'default' });

export type Mood =
  | 'standard' | 'grin' | 'pained' | 'angry' | 'worried' | 'sad' | 'crying' | 'shouting'
  | 'teary-eyed' | 'determined' | 'joyous' | 'inspired' | 'surprised' | 'dizzy' | 'sigh' | 'stunned';

/** Rotom's portrait for a mood, from src/assets/rotom/<mood>.png. */
const portrait = (mood: Mood) => PORTRAITS[`../assets/rotom/${mood}.png`];

/**
 * Rotom saying something: its portrait above the left end of a dialogue box, the name in yellow, the words in white.
 * `title` (the page's heading) sits to the right of the portrait, filling the space beside it.
 * A box that appears after an action isn't announced by itself: pair it with <Announce>.
 * `noNext` leaves out the arrow under the text, for a box that ends in replies to pick from instead.
 */
export function RotomSays({ mood = 'standard', title, children, className = '', noNext }: {
  mood?: Mood; title?: ReactNode; children: ReactNode; className?: string; noNext?: boolean;
}) {
  const root = useRef<HTMLDivElement>(null);
  // Whether anything follows Rotom to scroll to, checked once it's on the page: a box in a dialog (the site menu) or at
  // the end of a page keeps the arrow only as decoration.
  const [canGo, setCanGo] = useState(true);
  useEffect(() => {
    const el = root.current;
    if (!el || el.closest('dialog') || !nextSection(el)) setCanGo(false);
  }, []);
  const frame = (
    <div className="rotom-frame">
      <img src={portrait(mood)} alt="" width={80} height={80} />
    </div>
  );
  return (
    <div className={`rotom ${className}`} ref={root}>
      {title ? <div className="rotom-head">{frame}<div className="rotom-title">{title}</div></div> : frame}
      <div className="rotom-box">
        <span className="rotom-name">Rotom</span>
        <div className="rotom-text">{children}</div>
        {/* The blinking arrow under the text, as in the games. It looks like it moves things on, so it does: it brings the
            next part of the page into view. */}
        {noNext ? null : canGo
          ? <button type="button" className="rotom-next" aria-label="Go to the next section" onClick={() => root.current && scrollToNextSection(root.current)} />
          : <span className="rotom-next" aria-hidden />}
      </div>
    </div>
  );
}

/**
 * Tells screen readers about a message that appears after an action. Screen readers announce changes inside a live
 * region that is already on the page, so this stays mounted on its screen and only its text changes.
 */
export function Announce({ text }: { text?: string }) {
  return <p className="sr-only" role="status" aria-live="polite">{text ?? ''}</p>;
}
