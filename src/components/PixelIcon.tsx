// The step controls' icons, drawn as pixel art. The site's pixel font has no ⏮ ◀ ▶ ⏭, so those characters came from
// the system's fonts instead, and iOS drew ⏮ ⏭ as colour emoji. Drawn here, they look the same on every device and
// match the font: each art pixel is 2 CSS pixels, in the button's text colour.

/** Each icon's art: its size in art pixels and its filled rectangles [x, y, width, height]. */
const ART = {
  first: { w: 6, rects: [[0, 0, 1, 7], [2, 3, 1, 1], [3, 2, 1, 3], [4, 1, 1, 5], [5, 0, 1, 7]] },
  prev: { w: 4, rects: [[0, 3, 1, 1], [1, 2, 1, 3], [2, 1, 1, 5], [3, 0, 1, 7]] },
  next: { w: 4, rects: [[0, 0, 1, 7], [1, 1, 1, 5], [2, 2, 1, 3], [3, 3, 1, 1]] },
  last: { w: 6, rects: [[0, 0, 1, 7], [1, 1, 1, 5], [2, 2, 1, 3], [3, 3, 1, 1], [5, 0, 1, 7]] },
} as const;

export type PixelIconName = keyof typeof ART;

/** A step icon (start, previous, next, end). Decorative: the button around it carries the label. */
export function PixelIcon({ name }: { name: PixelIconName }) {
  const { w, rects } = ART[name];
  const d = rects.map(([x, y, rw, rh]) => `M${x} ${y}h${rw}v${rh}h${-rw}z`).join('');
  return (
    <svg className="pixel-icon" viewBox={`0 0 ${w} 7`} width={w * 2} height={14} aria-hidden focusable="false" shapeRendering="crispEdges">
      <path d={d} fill="currentColor" />
    </svg>
  );
}
