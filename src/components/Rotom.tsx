// Rotom, the app's guide: a portrait in a dialogue box, styled after the Pokémon Mystery Dungeon text box.
// The portraits are 40×40 pixel art in src/assets/rotom/, one per mood, drawn at twice their size. They are tiny, so
// the build inlines them into the bundle (the single-file build included).
import type { ReactNode } from 'react';

const PORTRAITS = import.meta.glob<string>('../assets/rotom/*.png', { eager: true, import: 'default' });

export type Mood =
  | 'standard' | 'grin' | 'pained' | 'angry' | 'worried' | 'sad' | 'crying' | 'shouting'
  | 'teary-eyed' | 'determined' | 'joyous' | 'inspired' | 'surprised' | 'dizzy' | 'sigh' | 'stunned';

/** Rotom's portrait for a mood, from src/assets/rotom/<mood>.png. */
const portrait = (mood: Mood) => PORTRAITS[`../assets/rotom/${mood}.png`];

/**
 * Rotom saying something: its portrait above the left end of a dialogue box, the name in yellow, the words in white.
 * A box that appears after an action isn't announced by itself: pair it with <Announce>.
 */
export function RotomSays({ mood = 'standard', children, className = '' }: {
  mood?: Mood; children: ReactNode; className?: string;
}) {
  return (
    <div className={`rotom ${className}`}>
      <div className="rotom-frame">
        <img src={portrait(mood)} alt="" width={80} height={80} />
      </div>
      <div className="rotom-box">
        <span className="rotom-name">Rotom</span>
        <div className="rotom-text">{children}</div>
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
