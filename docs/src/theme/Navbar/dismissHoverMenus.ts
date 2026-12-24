/** Set while a hover-opened menu is dismissed; `switchers.css` keeps the menu closed. */
const DISMISSED = 'data-dbs-dismissed';

/**
 * The stock dropdowns open on hover in CSS alone, so Escape could not close one without moving the
 * pointer (WCAG 1.4.13, dismissible). The menu can open again once the pointer has left it. Focus
 * inside the menu returns to its trigger, because hiding a focused link would drop focus (2.4.3).
 */
export function dismissHoverMenusOnEscape(navbar: HTMLElement): () => void {
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape') return;
    const open = `.dropdown--hoverable:hover:not(.dropdown--show, [${DISMISSED}])`;
    for (const dropdown of Array.from(navbar.querySelectorAll(open))) {
      if (dropdown.querySelector('.dropdown__menu')?.contains(document.activeElement)) {
        dropdown.querySelector<HTMLElement>('[aria-haspopup="true"]')?.focus();
      }
      dropdown.setAttribute(DISMISSED, '');
      dropdown.addEventListener('pointerleave', () => dropdown.removeAttribute(DISMISSED), {
        once: true,
      });
    }
  };
  document.addEventListener('keydown', onKeyDown);
  return () => document.removeEventListener('keydown', onKeyDown);
}
