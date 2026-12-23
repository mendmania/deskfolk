import { useEffect } from 'react';
import { call } from '../lib/api';
import { useT } from '../lib/i18n';
import { useUi } from '../lib/store';

/** Shows a message the employee copied in another program and asked for with the keyboard shortcut. */
export function useCopiedMessage(): void {
  const t = useT();
  useEffect(() => {
    const take = async () => {
      const text = await call('host.takeCopied');
      if (text === null) return;
      const ui = useUi.getState();
      const found = text.trim() !== '';
      // Both would cover the window this opens.
      ui.setPalette(false);
      ui.showEvidence(null);
      ui.openCapture({ text: found ? text : '', arrived: found });
      if (!found) ui.toast('info', t('There was no text to take. Copy the message first, then press the keys again.'));
    };
    // The window may have been closed when the keys were pressed.
    void take();
    return window.deskfolk.onNavigate(({ screen }) => {
      if (screen === 'new-work') void take();
    });
  }, [t]);
}
