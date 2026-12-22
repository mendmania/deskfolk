import type { CaseDetail } from '@deskfolk/core/contracts';
import { useEffect } from 'react';
import { useUi } from '../../lib/store';

/** The draft text being edited for a case: the saved version, or the employee's unsaved changes, which survive switching views. */
export function useDraftEdit(detail: CaseDetail) {
  const caseId = detail.summary.id;
  const current = detail.drafts.find((d) => d.isCurrent) ?? null;
  const edit = useUi((state) => state.draftEdits[caseId]);
  const setDraftEdit = useUi((state) => state.setDraftEdit);
  const subject = edit?.subject ?? current?.subject ?? '';
  const body = edit?.body ?? current?.body ?? '';
  const dirty = current !== null && edit !== undefined && (edit.subject !== current.subject || edit.body !== current.body);

  // If a newer saved version arrives and the employee has no changes of their own, follow it.
  useEffect(() => {
    if (edit && current && edit.baseVersionId !== current.id && edit.subject === current.subject && edit.body === current.body) setDraftEdit(caseId, null);
  }, [edit, current, caseId, setDraftEdit]);

  const change = (next: { subject?: string; body?: string }) =>
    setDraftEdit(caseId, { subject: next.subject ?? subject, body: next.body ?? body, baseVersionId: edit?.baseVersionId ?? current?.id ?? null });
  const discard = () => setDraftEdit(caseId, null);
  return { current, subject, body, dirty, change, discard, basedOnOlder: Boolean(edit && current && edit.baseVersionId !== current.id && dirty) };
}
