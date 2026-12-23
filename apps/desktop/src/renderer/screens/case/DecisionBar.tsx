import type { CaseDetail } from '@deskfolk/core/contracts';
import { BellRing, Check, CircleStop, ClipboardCopy, FlaskConical, Hourglass, Reply, RotateCw, Send, X } from 'lucide-react';
import { useState } from 'react';
import { formatLocal } from '../../lib/format';
import { useLocale, useT } from '../../lib/i18n';
import { useAction, useQuery } from '../../lib/query';
import { useUi } from '../../lib/store';
import { Button, TextArea, TextInput } from '../../ui/controls';
import { Dialog } from '../../ui/overlay';
import { AskClaude } from '../shared/ClaudeApp';
import { ApprovedActions } from './ApprovedActions';
import { waitsForClaude } from './CaseGuide';
import type { useDraftEdit } from './useDraftEdit';
import { approveLabel, handoverOf, needsCheck, useApproval } from './useReply';

function RecordReplyDialog({ caseId, inChat, open, onClose }: { caseId: string; inChat: boolean; open: boolean; onClose: () => void }) {
  const t = useT();
  const { run, busy } = useAction();
  const [text, setText] = useState('');
  const demo = useUi((state) => state.app?.mode === 'demo');
  const samples = useQuery('demo.samples', {}, [], { enabled: Boolean(demo) && open });
  const sample = samples.data?.find((entry) => entry.kind === 'reply')?.text;
  const readsInbox = useUi((state) => Boolean(state.app?.settings.mailbox.readInbox && state.app.settings.mailbox.canRead));
  const viaChat = useUi((state) => inChat && Boolean(state.app?.settings.mailbox.readChat && state.app.settings.mailbox.canReadChat));
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={t('Record the client’s reply')}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('Cancel')}
          </Button>
          <Button
            variant="primary"
            disabled={!text.trim()}
            busy={busy === 'cases.recordReply'}
            onClick={async () => {
              const ok = await run('cases.recordReply', { id: caseId, text }, t('Reply recorded. The follow-up reminder was cancelled.'));
              if (ok !== undefined) {
                setText('');
                onClose();
              }
            }}
          >
            {t('Record reply')}
          </Button>
        </>
      }
    >
      <p className="mb-2 text-muted">{viaChat ? t('Messages from the client’s chat appear in your Inbox, and you add them to this case there. Paste one only if it came another way.') : readsInbox ? t('Answers to your Gmail conversation arrive here by themselves. Paste one only if it came another way.') : t('Deskfolk does not read your mailbox, so it cannot see replies. Paste what the client wrote.')}</p>
      <TextArea data-autofocus value={text} onChange={(event) => setText(event.target.value)} rows={10} aria-label={t('Client reply')} placeholder={t('Paste the reply here')} />
      {sample && !text ? (
        <Button size="sm" className="mt-2" icon={<FlaskConical />} onClick={() => setText(sample)}>
          {t('Use a sample reply')}
        </Button>
      ) : null}
    </Dialog>
  );
}

/**
 * The one place a decision on a case is taken. What it offers follows the
 * case status exactly, so approving, copying and "I sent it" can never be
 * confused with one another.
 */
export function DecisionBar({ detail, draft, acknowledged }: { detail: CaseDetail; draft: ReturnType<typeof useDraftEdit>; acknowledged: string[] }) {
  const t = useT();
  const { language } = useLocale();
  const { run, busy } = useAction();
  const { approve, approving } = useApproval(detail, draft, acknowledged);
  const handover = handoverOf(detail, useUi((state) => state.app?.settings.mailbox));
  const followUpDays = useUi((state) => state.app?.profile.preferences.followUpBusinessDays ?? 2);
  const [followUp, setFollowUp] = useState(true);
  const [replyOpen, setReplyOpen] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');
  const { summary } = detail;
  const caseId = summary.id;
  const pending = detail.approvals.find((a) => a.status === 'pending');
  const current = detail.drafts.find((d) => d.isCurrent);
  const working = detail.runs.some((r) => r.status === 'running' || r.status === 'queued');
  const openConflicts = detail.conflicts.some((c) => c.status === 'open');
  const whoWrote = Boolean(detail.clientQuestion?.guess);
  // Changed text is checked again when it is saved, so old points do not hold it back.
  const unchecked = !draft.dirty && (current?.warnings ?? []).some((warning) => needsCheck(warning) && !acknowledged.includes(warning.key));
  const changedAfterApproval = summary.status === 'approved_for_copy' && draft.dirty;
  const followUpReminder = detail.reminders.find((r) => r.kind === 'follow-up' && (r.status === 'scheduled' || r.status === 'due'));

  let content: React.ReactNode = null;
  let hint: string | null = null;

  if (summary.status === 'completed' || summary.status === 'cancelled') {
    content = (
      <Button icon={<RotateCw />} onClick={() => run('cases.setStatus', { id: caseId, status: 'in_progress' })}>
        {t('Reopen case')}
      </Button>
    );
  } else if (working) {
    hint = t('Your assistants are working on this case.');
  } else if (detail.unreadReply) {
    const answer = (choice: 'prepare' | 'keep-draft' | 'keep-waiting') => run('cases.answerReply', { id: caseId, choice });
    hint = t('No assistant has read the new message yet. It is sent to your AI only when you choose to prepare an answer.');
    content = (
      <>
        <Button variant="primary" icon={<Send />} busy={busy === 'cases.answerReply'} onClick={() => answer('prepare')}>
          {t('Prepare the answer')}
        </Button>
        {detail.unreadReply.unsentDraft ? (
          <Button icon={<Check />} onClick={() => answer('keep-draft')}>
            {t('Keep the reply I have')}
          </Button>
        ) : detail.messages.some((message) => message.direction === 'outbound') ? (
          <Button icon={<Hourglass />} onClick={() => answer('keep-waiting')}>
            {t('No answer needed now')}
          </Button>
        ) : null}
      </>
    );
  } else if (openConflicts) {
    hint = t('Decide which value applies above. Until then nothing can be approved.');
  } else if (waitsForClaude(detail)) {
    content = (
      <>
        <AskClaude />
        <Button variant="ghost" icon={<CircleStop />} onClick={() => detail.runs.filter((r) => r.status === 'waiting_for_input').forEach((r) => void run('runs.cancel', { id: r.id }))}>
          {t('Stop waiting')}
        </Button>
      </>
    );
  } else if (current && (pending || changedAfterApproval)) {
    hint = whoWrote
      ? t('Say above who this message is from. Until then nothing can be approved.')
      : changedAfterApproval
        ? t('You changed the text after approving it.')
        : unchecked
          ? t('Tick the points you have checked yourself to approve.')
          : null;
    content = rejecting && pending ? (
      <>
        <TextInput data-autofocus value={reason} onChange={(event) => setReason(event.target.value)} placeholder={t('What should change? (optional)')} aria-label={t('Reason')} className="h-9 w-72" />
        <Button variant="danger" busy={busy === 'approvals.reject'} onClick={async () => { await run('approvals.reject', { id: pending.id, note: reason || null }); setRejecting(false); }}>
          {t('Reject draft')}
        </Button>
        <Button variant="ghost" onClick={() => setRejecting(false)}>
          {t('Cancel')}
        </Button>
      </>
    ) : (
      <>
        {/* Without the list the reply only says that the employee will find out, so adding the list comes first. */}
        <Button variant={detail.missingLists.length > 0 ? 'secondary' : 'primary'} icon={<Check />} disabled={whoWrote || unchecked} busy={approving} onClick={() => approve(handover)}>
          {approveLabel(t, handover)}
        </Button>
        {handover === 'gmail' ? (
          <Button icon={<ClipboardCopy />} disabled={whoWrote || unchecked} busy={approving} onClick={() => approve('copy')}>
            {approveLabel(t, 'copy')}
          </Button>
        ) : null}
        {pending ? (
          <>
            <Button icon={<X />} onClick={() => setRejecting(true)}>
              {t('Reject')}
            </Button>
            <Button variant="ghost" onClick={() => run('approvals.snooze', { id: pending.id, hours: 3 }, t('Snoozed for 3 hours'))}>
              {t('Snooze')}
            </Button>
          </>
        ) : null}
      </>
    );
  } else if (summary.status === 'approved_for_copy') {
    content = <ApprovedActions detail={detail} followUp={followUp} onFollowUpChange={setFollowUp} followUpDays={followUpDays} />;
  } else if (summary.status === 'waiting_for_customer' || summary.status === 'follow_up_due') {
    hint =
      summary.status === 'follow_up_due'
        ? t('No reply has been recorded since you sent it.')
        : followUpReminder
          ? t('Follow-up reminder: {when}', { when: formatLocal(followUpReminder.localIntent.local, language) })
          : t('No follow-up is scheduled.');
    content = (
      <>
        <Button variant={summary.status === 'follow_up_due' ? 'secondary' : 'primary'} icon={<Reply />} onClick={() => setReplyOpen(true)}>
          {t('Record client reply')}
        </Button>
        {summary.status === 'follow_up_due' ? (
          <>
            <Button variant="primary" icon={<Send />} onClick={() => run('cases.prepareReply', { id: caseId, mode: 'nudge' })}>
              {t('Prepare a follow-up')}
            </Button>
            {followUpReminder ? (
              <Button variant="ghost" icon={<BellRing />} onClick={() => run('reminders.snooze', { id: followUpReminder.id, minutes: 24 * 60 }, t('Snoozed until tomorrow'))}>
                {t('Remind me tomorrow')}
              </Button>
            ) : null}
          </>
        ) : null}
      </>
    );
  } else if (summary.workflow === 'meeting-notes' || summary.workflow === 'document-summary' || summary.workflow === 'personal-task' || summary.workflow === 'client-briefing') {
    content = (
      <Button icon={<Check />} onClick={() => run('cases.setStatus', { id: caseId, status: 'completed' }, t('Case completed'))}>
        {t('Mark case as done')}
      </Button>
    );
  } else {
    const hasDraft = Boolean(current);
    content = (
      <>
        <Button variant="primary" icon={<Send />} onClick={() => run('cases.prepareReply', { id: caseId, mode: hasDraft ? 'recompose' : 'full' })}>
          {hasDraft ? t('Prepare a new reply') : t('Prepare reply')}
        </Button>
        <Button icon={<Reply />} onClick={() => setReplyOpen(true)}>
          {t('Record client reply')}
        </Button>
      </>
    );
  }

  return (
    <div className="flex min-h-[56px] shrink-0 flex-wrap items-center gap-x-2 gap-y-1.5 border-t border-line-strong bg-surface px-5 py-2.5">
      {content}
      {hint ? <p className="ml-1 min-w-[18rem] flex-1 text-sm text-muted">{hint}</p> : null}
      <RecordReplyDialog inChat={detail.chat !== null} caseId={caseId} open={replyOpen} onClose={() => setReplyOpen(false)} />
    </div>
  );
}
