/** Longer than a double click takes, and shorter than it takes to read a new button and decide. */
const DOUBLE_CLICK_MS = 500;

/**
 * Many people double-click everything. The second click must not press what
 * the first one has just put in its place: "I sent it" appears exactly where
 * "Approve and copy" was.
 */
export function countDoubleClicksOnce(): void {
  let last = Number.NEGATIVE_INFINITY;
  document.addEventListener(
    'click',
    (event) => {
      const second = event.detail > 1 && event.timeStamp - last < DOUBLE_CLICK_MS;
      last = event.timeStamp;
      if (!second || !(event.target instanceof Element) || !event.target.closest('button')) return;
      event.preventDefault();
      event.stopPropagation();
    },
    true,
  );
}
