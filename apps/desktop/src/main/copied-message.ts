import { clipboard, globalShortcut } from 'electron';
import { MAX_MESSAGE } from '@deskfolk/core';

/** R, because Albanian and Serbian keyboards on Windows need Ctrl+Alt with many other letters to type characters such as @ and €. */
const KEYS = 'Control+Alt+R';

interface Window {
  /** Brings Deskfolk in front of the program the employee is in. */
  show(): void;
  /** Whether the employee can start work already. During the welcome there is no place for a message yet. */
  ready(): boolean;
  /** Tells the interface that a copied text waits for it. */
  announce(): void;
}

/**
 * Lets the employee copy a message in any program and go on with it in Deskfolk.
 *
 * The clipboard is read only when they press these keys. What was in it goes
 * into the message box and nowhere else: nothing is stored, started or given
 * to an assistant before they say so.
 */
export class CopiedMessage {
  private listening = false;
  private waiting: string | null = null;

  constructor(private readonly window: Window) {}

  listen(wanted: boolean): void {
    this.listening = wanted;
    if (wanted && !globalShortcut.isRegistered(KEYS)) globalShortcut.register(KEYS, () => void this.arrive());
    if (!wanted) globalShortcut.unregister(KEYS);
  }

  /** "taken" when another program was first to ask for these keys. */
  state(): 'on' | 'off' | 'taken' {
    if (!this.listening) return 'off';
    return globalShortcut.isRegistered(KEYS) ? 'on' : 'taken';
  }

  /** Hands the text over once. Null when none waits. */
  take(): string | null {
    const text = this.waiting;
    this.waiting = null;
    return text;
  }

  private async arrive(): Promise<void> {
    // First to the front: macOS may ask whether Deskfolk may read what another program copied.
    this.window.show();
    if (!this.window.ready()) return;
    // A refusal, or a picture, leaves nothing to take, and the interface says so.
    const text = await clipboard.readText().catch(() => '');
    // One character too many is enough for the message box to see that the text is too long.
    this.waiting = text.slice(0, MAX_MESSAGE + 1);
    this.window.announce();
  }
}
