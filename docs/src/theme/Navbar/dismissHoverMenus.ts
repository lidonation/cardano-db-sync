/** Set while a hover-opened menu is dismissed; `switchers.css` keeps the menu closed. */
const DISMISSED = 'data-dbs-dismissed';

/**
 * The stock dropdowns open on hover in CSS alone, so Escape could not close one without moving the
 * pointer (WCAG 1.4.13, dismissible). The menu can open again once the pointer has left it.
 */
export function dismissHoverMenusOnEscape(navbar: HTMLElement): () => void {
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape') return;
    for (const dropdown of Array.from(navbar.querySelectorAll('.dropdown--hoverable:hover'))) {
      dropdown.setAttribute(DISMISSED, '');
      dropdown.addEventListener('pointerleave', () => dropdown.removeAttribute(DISMISSED), {
        once: true,
      });
    }
  };
  document.addEventListener('keydown', onKeyDown);
  return () => document.removeEventListener('keydown', onKeyDown);
}
