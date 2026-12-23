import { useUi } from './store';

/** The message box on the first screen. */
export const MESSAGE_BOX = 'message-box';

/** Whether the first screen shows its message box, so that nothing else has to offer one. */
export function showsMessageBox(state: Pick<ReturnType<typeof useUi.getState>, 'screen' | 'view' | 'room' | 'caseDrawer'>): boolean {
  return state.screen === 'home' && !state.caseDrawer && (state.view === 'queue' || state.room === null);
}

/** Leads to the one place where work begins: the box, or the same box in a window on every other screen. */
export function newWork(): void {
  const ui = useUi.getState();
  // The window is open already, perhaps with something typed in it.
  if (ui.capture.open) return;
  const box = showsMessageBox(ui) ? document.getElementById(MESSAGE_BOX) : null;
  if (box) box.focus();
  else ui.openCapture();
}
