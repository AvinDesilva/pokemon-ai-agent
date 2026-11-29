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
 * `live` announces changes to screen readers (for messages that appear after an action).
 */
export function RotomSays({ mood = 'standard', children, live, className = '' }: {
  mood?: Mood; children: ReactNode; live?: boolean; className?: string;
}) {
  return (
    <div className={`rotom ${className}`} role={live ? 'status' : undefined}>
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
