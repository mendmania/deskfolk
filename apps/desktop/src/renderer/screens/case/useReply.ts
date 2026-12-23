import type { AppSettings, CaseDetail, DraftWarning } from '@deskfolk/core/contracts';
import { useState } from 'react';
import { useT, type Translate } from '../../lib/i18n';
import { useAction } from '../../lib/query';
import { useUi } from '../../lib/store';
import type { useDraftEdit } from './useDraftEdit';

/** How an approved reply leaves Deskfolk. The employee sends it themselves in every case. */
export type Handover = 'gmail' | 'chat' | 'copy';

export function handoverOf(detail: CaseDetail, mailbox: AppSettings['mailbox'] | undefined): Handover {
  // The client wrote in Google Chat, so the answer belongs there and not in an e-mail.
  if (detail.chat && !detail.mailboxDraft) return 'chat';
  const connected = mailbox?.provider === 'gmail' && Boolean(mailbox.account);
  // Nobody receives the example, and a Gmail draft needs an address.
  return connected && !detail.example && detail.replyTo?.email ? 'gmail' : 'copy';
}

export const approveLabel = (t: Translate, handover: Handover): string => (handover === 'gmail' ? t('Approve and put in Gmail') : t('Approve and copy'));

/** Points only the employee can vouch for. */
export const needsCheck = (warning: DraftWarning): boolean => warning.severity === 'block' && warning.code !== 'unresolved-conflict';

/** The ways a reply leaves Deskfolk. None of them sends it, and none of them says that it was sent. */
export function useHandover(detail: CaseDetail) {
  const t = useT();
  const { run, busy } = useAction();
  const toast = useUi((state) => state.toast);
  const caseId = detail.summary.id;
  const copy = async () => {
    if (!(await run('host.copyApproved', { caseId }))) return;
    toast('ok', detail.example ? t('Copied. With a real client, you now paste it into your e-mail.') : detail.chat ? t('Copied. Paste it into Google Chat and send it yourself.') : t('Copied. Paste it into your email and send it yourself.'));
  };
  const place = () => run('mailbox.placeDraft', { caseId }, t('The draft is in Gmail. Check it and send it there.'));
  return { copy, place, busy };
}

/** Approves exactly the text on the screen and hands it over, in one click. */
export function useApproval(detail: CaseDetail, draft: ReturnType<typeof useDraftEdit>, acknowledged: string[]) {
  const t = useT();
  const { run } = useAction();
  const toast = useUi((state) => state.toast);
  const { copy, place } = useHandover(detail);
  const [approving, setApproving] = useState(false);
  const caseId = detail.summary.id;

  /** The request for the text on the screen. Changes are saved and checked first, and what that finds has to be seen before anything is approved. */
  const request = async (): Promise<{ id: string; acknowledged: string[] } | null> => {
    const before = draft.current;
    if (!draft.dirty || !before) {
      const pending = detail.approvals.find((approval) => approval.status === 'pending');
      return pending ? { id: pending.id, acknowledged } : null;
    }
    const saved = await run('cases.saveDraft', { id: caseId, subject: draft.subject, body: draft.body });
    const fresh = saved ? await run('cases.get', { id: caseId }) : undefined;
    if (!saved || !fresh) return null;
    draft.discard();
    // Ticks belong to one exact version.
    const ticked = saved.id === before.id ? acknowledged : [];
    const unseen = saved.warnings.some((warning) => !before.warnings.some((known) => known.key === warning.key) || (needsCheck(warning) && !ticked.includes(warning.key)));
    const pending = fresh.approvals.find((approval) => approval.status === 'pending' && approval.draftVersionId === saved.id);
    if (unseen || !pending) {
      toast('info', unseen ? t('Saved, but not approved yet: look at the points marked below your text.') : t('Saved as a new version'));
      return null;
    }
    return { id: pending.id, acknowledged: ticked };
  };

  const approve = async (handover: Handover) => {
    setApproving(true);
    try {
      const pending = await request();
      if (!pending || (await run('approvals.approve', pending)) === undefined) return;
      await (handover === 'gmail' ? place() : copy());
    } finally {
      setApproving(false);
    }
  };
  return { approve, approving };
}
