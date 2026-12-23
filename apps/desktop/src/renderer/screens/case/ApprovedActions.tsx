import type { CaseDetail } from '@deskfolk/core/contracts';
import { ClipboardCopy, ExternalLink, MailCheck, MailPlus, RefreshCw, Trash2 } from 'lucide-react';
import { useEffect } from 'react';
import { call } from '../../lib/api';
import { useT } from '../../lib/i18n';
import { useAction } from '../../lib/query';
import { useUi } from '../../lib/store';
import { Button } from '../../ui/controls';

/**
 * What can be done with an approved reply: place it in Gmail as a draft (when
 * connected) or copy it, then confirm it was sent. Deskfolk never sends.
 */
export function ApprovedActions({ detail, followUp, onFollowUpChange, followUpDays }: { detail: CaseDetail; followUp: boolean; onFollowUpChange: (next: boolean) => void; followUpDays: number }) {
  const t = useT();
  const { run, busy } = useAction();
  const toast = useUi((state) => state.toast);
  const mailbox = useUi((state) => state.app?.settings.mailbox);
  const caseId = detail.summary.id;
  const draft = detail.mailboxDraft;
  const connected = !detail.example && mailbox?.provider === 'gmail' && Boolean(mailbox.account);
  const readsInbox = connected && Boolean(mailbox?.readInbox && mailbox.canRead);
  const inGmail = draft?.status === 'in-mailbox' && draft.matchesApproval;
  const olderInGmail = draft?.status === 'in-mailbox' && !draft.matchesApproval;

  // When a draft is waiting in Gmail, look once whether it is still there (it disappears when sent or deleted).
  useEffect(() => {
    if (draft?.status === 'in-mailbox') void call('mailbox.check', { caseId }).catch(() => undefined);
  }, [caseId, draft?.status]);

  // Nobody receives the example, so there is nothing to copy it into: saying it was sent is the next step.
  const sentButton = (
    <Button variant={detail.example ? 'primary' : 'secondary'} icon={<MailCheck />} busy={busy === 'cases.confirmSent'} onClick={() => run('cases.confirmSent', { id: caseId, scheduleFollowUp: followUp }, t('Marked as sent'))}>
      {t('I sent it')}
    </Button>
  );
  const followUpToggle = (
    <label className="flex items-center gap-2 text-sm">
      <input type="checkbox" checked={followUp} onChange={(event) => onFollowUpChange(event.target.checked)} className="accent-[var(--accent)]" />
      {t('Remind me to follow up in {n} business days', { n: followUpDays })}
    </label>
  );
  const copyButton = (variant: 'primary' | 'secondary') => (
    <Button
      variant={variant}
      icon={<ClipboardCopy />}
      busy={busy === 'host.copyApproved'}
      onClick={async () => {
        const copied = await run('host.copyApproved', { caseId });
        if (copied) toast('ok', detail.chat ? t('Copied. Paste it into Google Chat and send it yourself.') : t('Copied. Paste it into your email and send it yourself.'));
      }}
    >
      {t('Copy approved reply')}
    </Button>
  );
  const placeButton = (label: string) => (
    <Button variant="primary" icon={<MailPlus />} busy={busy === 'mailbox.placeDraft'} onClick={() => run('mailbox.placeDraft', { caseId }, t('The draft is in Gmail. Check it and send it there.'))}>
      {label}
    </Button>
  );
  const hint = (text: string) => <p className="ml-1 min-w-[18rem] flex-1 text-sm text-muted">{text}</p>;

  // The client wrote in Google Chat, so the answer belongs there and not in an e-mail.
  if (detail.chat && !draft) {
    return (
      <>
        {copyButton('primary')}
        {detail.chat.canOpen ? (
          <Button icon={<ExternalLink />} onClick={() => run('host.openChat', { id: detail.chat?.id ?? '' })}>
            {t('Open in Google Chat')}
          </Button>
        ) : null}
        {sentButton}
        {followUpToggle}
      </>
    );
  }

  if (draft?.status === 'uncertain') {
    return (
      <>
        <Button variant="primary" onClick={() => run('mailbox.resolve', { caseId, outcome: 'found' })}>
          {t('It is in my Gmail drafts')}
        </Button>
        <Button onClick={() => run('mailbox.resolve', { caseId, outcome: 'not-found' })}>{t('It is not there')}</Button>
        <Button variant="ghost" icon={<ExternalLink />} onClick={() => run('host.openMailbox', {})}>
          {t('Open Gmail')}
        </Button>
        {hint(t('Gmail did not confirm the draft, so Deskfolk did not try again. Look in your Gmail drafts and say what you find.'))}
      </>
    );
  }

  if (draft?.status === 'gone') {
    return (
      <>
        {sentButton}
        <Button icon={<Trash2 />} onClick={() => run('mailbox.resolve', { caseId, outcome: 'deleted' })}>
          {t('It was deleted')}
        </Button>
        {followUpToggle}
        {hint(
          readsInbox
            ? t('The draft is no longer in Gmail, and no sent message to the client was found. Say what happened to it.')
            : t('The draft is no longer in Gmail: it was sent or deleted. Deskfolk cannot see which, so tell it.'),
        )}
      </>
    );
  }

  if (connected && inGmail) {
    return (
      <>
        <Button variant="primary" icon={<ExternalLink />} onClick={() => run('host.openMailbox', {})}>
          {t('Open Gmail')}
        </Button>
        {sentButton}
        <Button variant="ghost" icon={<RefreshCw />} busy={busy === 'mailbox.check'} onClick={() => run('mailbox.check', { caseId })}>
          {t('Check Gmail')}
        </Button>
        {readsInbox ? null : followUpToggle}
        {hint(
          readsInbox
            ? t('The draft to {to} is in Gmail ({account}). Press Send there. Deskfolk notices within a few minutes and sets the follow-up reminder.', { to: draft?.recipient ?? '', account: draft?.account ?? '' })
            : t('The draft to {to} is in Gmail ({account}). Check it and press Send there. Deskfolk never sends.', { to: draft?.recipient ?? '', account: draft?.account ?? '' }),
        )}
      </>
    );
  }

  if (connected) {
    return (
      <>
        {placeButton(olderInGmail ? t('Replace the Gmail draft') : t('Put in Gmail as a draft'))}
        {copyButton('secondary')}
        {sentButton}
        {followUpToggle}
        {hint(olderInGmail ? t('Gmail has an older version of this reply. Replace it with the version you just approved.') : detail.repliesInConversation ? t('Deskfolk adds a draft to the client’s conversation in your Gmail. You check it and send it there.') : t('Deskfolk creates a draft in your Gmail. You check it and send it there.'))}
      </>
    );
  }

  return (
    <>
      {copyButton(detail.example ? 'secondary' : 'primary')}
      {sentButton}
      {followUpToggle}
    </>
  );
}
