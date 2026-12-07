/**
 * Scrolling that keeps iOS's two viewports together.
 *
 * iOS Safari has a layout viewport (what position: fixed and sticky are placed against) and a visual viewport (what is
 * on screen). Normally they move together. element.scrollIntoView() can move the visual viewport on its own, and on
 * iOS 26 (Safari and home-screen web apps alike) the gap it leaves, visualViewport.offsetTop, can stay until the
 * reader scrolls by hand. While it lasts, the sticky top bar sits above the screen and the fixed page bar floats
 * partway up it, over the page.
 *
 * So the app scrolls the window itself (scrollToElement) rather than calling scrollIntoView, and watchViewports puts
 * the two viewports back together whenever a gap is left over at rest.
 */

/** Scrolls the window so el's top sits at the top of the screen, less its scroll-margin-top (which clears the top bar). */
export function scrollToElement(el: Element, smooth = false) {
  const margin = parseFloat(getComputedStyle(el).scrollMarginTop) || 0;
  const top = Math.max(0, el.getBoundingClientRect().top + window.scrollY - margin);
  window.scrollTo({ top, left: window.scrollX, behavior: smooth ? 'smooth' : 'auto' });
}

/** Whether something being typed in has focus: the keyboard is up, and the visual viewport is meant to be offset. */
function typing(): boolean {
  const el = document.activeElement as HTMLElement | null;
  if (!el) return false;
  if (el.isContentEditable || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') return true;
  return el.tagName === 'INPUT' && !/^(button|checkbox|radio|range|submit|reset|color|file|image)$/.test((el as HTMLInputElement).type);
}

/**
 * Once scrolling settles, if the visual viewport is still offset from the layout viewport (and the reader hasn't
 * pinch-zoomed or opened the keyboard, where an offset is expected), scrolls the window to what is on screen. The
 * content stays where it is, and the fixed and sticky bars go back to the screen's edges. Returns a function that
 * stops watching.
 */
export function watchViewports(): () => void {
  const vv = typeof window !== 'undefined' ? window.visualViewport : null;
  if (!vv) return () => {};
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** Whether this gap has had its one correction. If the gap outlives it, scrolling again would only walk the page
   * down by the gap each time, so the watcher waits for the viewports to meet before it tries again. */
  let tried = false;
  const check = () => {
    timer = undefined;
    if (Math.abs(vv.offsetTop) < 1 && Math.abs(vv.offsetLeft) < 1) { tried = false; return; }
    if (tried || Math.abs(vv.scale - 1) > 0.01 || typing()) return;
    tried = true;
    window.scrollTo({ top: vv.pageTop, left: vv.pageLeft, behavior: 'auto' });
  };
  const later = () => { clearTimeout(timer); timer = setTimeout(check, 150); };
  vv.addEventListener('scroll', later);
  vv.addEventListener('resize', later);
  window.addEventListener('scroll', later, { passive: true });
  // Tapping a control (or the keyboard closing) is another moment the viewports can be left apart.
  window.addEventListener('focusout', later);
  return () => {
    clearTimeout(timer);
    vv.removeEventListener('scroll', later);
    vv.removeEventListener('resize', later);
    window.removeEventListener('scroll', later);
    window.removeEventListener('focusout', later);
  };
}

/**
 * The section after `from` on the page: its next sibling with something on screen, or its parent's, and so on up, that
 * starts below `from` and below `below` (a distance from the top of the screen). Hidden elements (a screen reader's
 * status line, an empty box), fixed or sticky ones (bars, toasts), ones laid out beside `from`, and sections already
 * scrolled up to the top are passed over. It stays inside a dialog, which the window's scroll doesn't move. Undefined
 * when nothing follows.
 */
export function nextSection(from: Element, below = -Infinity): Element | undefined {
  const after = from.getBoundingClientRect().bottom - 1;
  for (let at: Element | null = from; at && at !== document.body && at.tagName !== 'DIALOG'; at = at.parentElement) {
    for (let el = at.nextElementSibling; el; el = el.nextElementSibling) {
      const r = el.getBoundingClientRect();
      if (r.height <= 1 || r.width <= 1 || r.top < after || r.top <= below) continue;
      const style = getComputedStyle(el);
      if (style.visibility === 'hidden' || style.position === 'fixed' || style.position === 'sticky') continue;
      return el;
    }
  }
  return undefined;
}

/** Scrolls the window down so the section after `from` sits just under the top bar (if the page has one). */
export function scrollToNextSection(from: Element) {
  if (from.closest('dialog')) return;
  // The top bar (the site menu, or a game's players) stays on screen over the page: land the section just below it.
  const bar = Math.max(0, ...[...document.querySelectorAll('.topbar')].map(b => b.getBoundingClientRect().bottom));
  const gap = 12;
  const el = nextSection(from, bar + gap + 4);
  if (!el) return;
  const top = Math.max(0, el.getBoundingClientRect().top + window.scrollY - bar - gap);
  const smooth = !matchMedia('(prefers-reduced-motion: reduce)').matches;
  window.scrollTo({ top, left: window.scrollX, behavior: smooth ? 'smooth' : 'auto' });
}
