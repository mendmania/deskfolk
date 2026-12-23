import type { CaseDetail } from '@deskfolk/core/contracts';
import { ClipboardCopy, ExternalLink, MailCheck, MailPlus, RefreshCw, Trash2 } from 'lucide-react';
import { useEffect } from 'react';
import { call } from '../../lib/api';
import { useT } from '../../lib/i18n';
import { useAction } from '../../lib/query';
import { useUi } from '../../lib/store';
import { Button } from '../../ui/controls';
import { useHandover } from './useReply';

/**
 * What can be done with an approved reply: place it in Gmail as a draft (when
 * connected) or copy it, then confirm it was sent. Deskfolk never sends.
 */
export function ApprovedActions({ detail, followUp, onFollowUpChange, followUpDays }: { detail: CaseDetail; followUp: boolean; onFollowUpChange: (next: boolean) => void; followUpDays: number }) {
  const t = useT();
  const { run, busy } = useAction();
  const { copy, place, busy: handing } = useHandover(detail);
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

  // Once it is copied, and for the example that nobody receives, saying it was sent is the next step.
  const onlySending = detail.copied || detail.example;
  const sentButton = (
    <Button variant={onlySending ? 'primary' : 'secondary'} icon={<MailCheck />} busy={busy === 'cases.confirmSent'} onClick={() => run('cases.confirmSent', { id: caseId, scheduleFollowUp: followUp }, t('Marked as sent'))}>
      {t('I sent it')}
    </Button>
  );
  const followUpToggle = (
    <label className="flex items-center gap-2 text-sm">
      <input type="checkbox" checked={followUp} onChange={(event) => onFollowUpChange(event.target.checked)} className="accent-[var(--accent)]" />
      {t('Remind me to follow up in {n} business days', { n: followUpDays })}
    </label>
  );
  const copyButton = (
    <Button variant={onlySending || connected ? 'secondary' : 'primary'} icon={<ClipboardCopy />} busy={handing === 'host.copyApproved'} onClick={copy}>
      {detail.copied ? t('Copy again') : t('Copy the reply')}
    </Button>
  );
  const placeButton = (label: string) => (
    <Button variant={detail.copied ? 'secondary' : 'primary'} icon={<MailPlus />} busy={handing === 'mailbox.placeDraft'} onClick={place}>
      {label}
    </Button>
  );
  const hint = (text: string) => <p className="ml-1 min-w-[18rem] flex-1 text-sm text-muted">{text}</p>;

  // The client wrote in Google Chat, so the answer belongs there and not in an e-mail.
  if (detail.chat && !draft) {
    return (
      <>
        {detail.copied ? null : copyButton}
        {detail.chat.canOpen ? (
          <Button icon={<ExternalLink />} onClick={() => run('host.openChat', { id: detail.chat?.id ?? '' })}>
            {t('Open in Google Chat')}
          </Button>
        ) : null}
        {sentButton}
        {detail.copied ? copyButton : null}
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
        {detail.copied ? sentButton : null}
        {placeButton(olderInGmail ? t('Replace the Gmail draft') : t('Put in Gmail as a draft'))}
        {copyButton}
        {detail.copied ? null : sentButton}
        {followUpToggle}
        {hint(olderInGmail ? t('Gmail has an older version of this reply. Replace it with the version you just approved.') : detail.repliesInConversation ? t('Deskfolk adds a draft to the client’s conversation in your Gmail. You check it and send it there.') : t('Deskfolk creates a draft in your Gmail. You check it and send it there.'))}
      </>
    );
  }

  return (
    <>
      {onlySending ? sentButton : copyButton}
      {onlySending ? copyButton : sentButton}
      {followUpToggle}
    </>
  );
}
