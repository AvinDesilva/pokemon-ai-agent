// The step controls' icons, drawn as pixel art. The site's pixel font has no ⏮ ◀ ▶ ⏭, so those characters came from
// the system's fonts instead, and iOS drew ⏮ ⏭ as colour emoji. Drawn here, they look the same on every device and
// match the font (play, pause and replay join them for playing a suggested line): each art pixel is 2 CSS pixels, in the button's text colour.

/** Each icon's art: its size in art pixels and its filled rectangles [x, y, width, height]. */
const ART = {
  first: { w: 6, rects: [[0, 0, 1, 7], [2, 3, 1, 1], [3, 2, 1, 3], [4, 1, 1, 5], [5, 0, 1, 7]] },
  prev: { w: 4, rects: [[0, 3, 1, 1], [1, 2, 1, 3], [2, 1, 1, 5], [3, 0, 1, 7]] },
  next: { w: 4, rects: [[0, 0, 1, 7], [1, 1, 1, 5], [2, 2, 1, 3], [3, 3, 1, 1]] },
  last: { w: 6, rects: [[0, 0, 1, 7], [1, 1, 1, 5], [2, 2, 1, 3], [3, 3, 1, 1], [5, 0, 1, 7]] },
  play: { w: 5, rects: [[0, 0, 1, 7], [1, 1, 1, 5], [2, 1, 1, 5], [3, 2, 1, 3], [4, 3, 1, 1]] },
  pause: { w: 5, rects: [[0, 0, 2, 7], [3, 0, 2, 7]] },
  replay: { w: 7, rects: [[1, 0, 4, 1], [0, 1, 1, 5], [5, 1, 1, 1], [1, 6, 5, 1], [6, 3, 1, 3], [4, 2, 3, 1], [5, 3, 1, 1]] },
} as const;

export type PixelIconName = keyof typeof ART;

/** What a screen reader says for an icon set in running text. */
const SPOKEN: Record<PixelIconName, string> = { first: 'start', prev: 'previous', next: 'next', last: 'end', play: 'play', pause: 'pause', replay: 'replay' };

/**
 * A step icon (start, previous, next, end). In a button it's decorative: the button carries the label. `inline` sets it
 * in running text (a help line naming the buttons), with the icon's name for screen readers.
 */
export function PixelIcon({ name, inline }: { name: PixelIconName; inline?: boolean }) {
  const { w, rects } = ART[name];
  const d = rects.map(([x, y, rw, rh]) => `M${x} ${y}h${rw}v${rh}h${-rw}z`).join('');
  const a11y = inline ? { role: 'img', 'aria-label': SPOKEN[name] } : { 'aria-hidden': true };
  return (
    <svg className={`pixel-icon ${inline ? 'inline' : ''}`} {...a11y} viewBox={`0 0 ${w} 7`} width={w * 2} height={14} focusable="false" shapeRendering="crispEdges">
      <path d={d} fill="currentColor" />
    </svg>
  );
}
