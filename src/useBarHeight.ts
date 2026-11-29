import { useEffect, type RefObject } from 'react';

/**
 * Publishes a fixed or sticky bar's height as a CSS variable on the page (for example --pager-h), kept up to date as the
 * bar resizes, so the layout can make room for it: space at the end of the page, or a pinned panel that fits between the
 * bars. The variable is removed when the bar goes away.
 */
export function useBarHeight(ref: RefObject<HTMLElement | null>, name: string) {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const root = document.documentElement;
    const set = () => root.style.setProperty(name, `${Math.ceil(el.getBoundingClientRect().height)}px`);
    set();
    if (typeof ResizeObserver !== 'function') return () => root.style.removeProperty(name);
    const watch = new ResizeObserver(set);
    watch.observe(el);
    return () => { watch.disconnect(); root.style.removeProperty(name); };
  }, [ref, name]);
}
