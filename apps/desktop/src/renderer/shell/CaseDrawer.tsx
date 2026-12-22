import { X } from 'lucide-react';
import { useT } from '../lib/i18n';
import { useUi } from '../lib/store';
import { CaseWorkspace } from '../screens/case/CaseWorkspace';
import { IconButton } from '../ui/controls';
import { Drawer } from '../ui/overlay';

/**
 * In Office view (and from any screen other than Cases) a case opens beside
 * the current context instead of replacing it. It opens at once: nothing
 * waits for a character to walk anywhere.
 */
export function CaseDrawer() {
  const t = useT();
  const caseId = useUi((state) => state.caseId);
  const open = useUi((state) => state.caseDrawer && state.caseId !== null && state.screen !== 'cases');
  const openCase = useUi((state) => state.openCase);
  return (
    <Drawer open={open} onClose={() => openCase(null)} label={t('Case')} width={820}>
      <div className="absolute top-3 right-3 z-10">
        <IconButton label={t('Close')} onClick={() => openCase(null)}>
          <X />
        </IconButton>
      </div>
      {caseId ? <CaseWorkspace caseId={caseId} compact /> : null}
    </Drawer>
  );
}
