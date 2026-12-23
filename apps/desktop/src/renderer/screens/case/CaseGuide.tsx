import { isReplyWorkflow, type CaseDetail } from '@deskfolk/core/contracts';
import { ArrowRight, Check } from 'lucide-react';
import type { Translate } from '../../lib/i18n';
import { useT } from '../../lib/i18n';
import { useUi } from '../../lib/store';
import { approveLabel, handoverOf, needsCheck, type Handover } from './useReply';

/** Where a client's request stands, in the order the work happens. */
export type Stage = 'preparing' | 'ask-claude' | 'read-message' | 'missing' | 'decide' | 'check' | 'send' | 'wait' | 'remind';

const STEP_OF: Record<Stage, number> = { preparing: 0, 'ask-claude': 0, 'read-message': 0, missing: 0, decide: 1, check: 1, send: 2, wait: 3, remind: 3 };

/** Null when the case is closed, or is not about answering a client. */
export function stageOf(detail: CaseDetail): Stage | null {
  const { status, workflow } = detail.summary;
  if (!isReplyWorkflow(workflow) || status === 'completed' || status === 'cancelled') return null;
  if (detail.runs.some((run) => run.status === 'running' || run.status === 'queued')) return 'preparing';
  if (detail.unreadReply) return 'read-message';
  if (detail.conflicts.some((conflict) => conflict.status === 'open')) return 'decide';
  if (waitsForClaude(detail)) return 'ask-claude';
  if (status === 'awaiting_review') return 'check';
  if (status === 'approved_for_copy') return 'send';
  if (status === 'waiting_for_customer') return 'wait';
  if (status === 'follow_up_due') return 'remind';
  return status === 'waiting_for_information' ? 'missing' : 'preparing';
}

/** Work of this case is ready for the employee's Claude app, which nobody has asked yet. */
export function waitsForClaude(detail: CaseDetail): boolean {
  return detail.runs.some((run) => run.status === 'waiting_for_input');
}

/** What colleagues said that the employee has not decided on. */
export function waitingNotes(detail: CaseDetail): number {
  return detail.colleagueNotes.filter((note) => note.status === 'unconfirmed').length;
}

interface Channels {
  handover: Handover;
  /** Answers to a Gmail conversation arrive by themselves. */
  readsInbox: boolean;
  /** New messages of this client's chat appear in the Inbox. */
  readsChat: boolean;
}

/** The last step is always the employee's own: Deskfolk cannot send anything. */
function howToSend(t: Translate, detail: CaseDetail, handover: Handover): string {
  if (detail.example) return t('With a real client, you now paste the reply into your e-mail and send it there. Nobody gets this one, so just click “I sent it”.');
  if (detail.mailboxDraft?.status === 'in-mailbox' && detail.mailboxDraft.matchesApproval) return t('Deskfolk cannot send e-mails. The reply waits in Gmail as a draft: open it, check it and press Send there.');
  if (detail.copied) {
    return handover === 'chat'
      ? t('The reply is copied. Paste it into Google Chat and send it there, then come back and click “I sent it”.')
      : t('The reply is copied. Paste it into your e-mail and send it there, then come back and click “I sent it”.');
  }
  if (handover === 'chat') return t('Deskfolk cannot send messages. Copy the reply, paste it into Google Chat and send it there, then come back and click “I sent it”.');
  return handover === 'gmail'
    ? t('Deskfolk cannot send e-mails. Put the reply in Gmail as a draft and press Send there.')
    : t('Deskfolk cannot send e-mails. Copy the reply, send it from your own e-mail, then come back and click “I sent it”.');
}

function explain(t: Translate, stage: Stage, detail: CaseDetail, { handover, readsInbox, readsChat }: Channels): string {
  const button = approveLabel(t, handover);
  switch (stage) {
    case 'preparing':
      return detail.runs.some((run) => run.status === 'running' || run.status === 'queued')
        ? t('You do not have to do anything yet. The reply appears here when it is ready.')
        : t('No reply is being prepared right now. Use the buttons at the bottom to continue.');
    case 'ask-claude':
      return t('Click “Open Claude” at the bottom, then press Enter in the Claude app. Claude does everything that is waiting, and the reply appears here.');
    case 'read-message':
      return t('The client wrote again. Read the message below, then choose at the bottom what to do.');
    case 'missing':
      return t('Your files do not have the answer. Find it out or add a file that has it, then prepare the reply again.');
    case 'decide':
      return t('Your files disagree. Choose the right value below, and the reply will use it.');
    case 'check':
      if (detail.clientQuestion?.guess) return t('Answer the question below first. Then read the reply and click “{button}”.', { button });
      return detail.drafts.some((draft) => draft.isCurrent && draft.warnings.some(needsCheck))
        ? t('The reply below has points marked “Check”. Look them up yourself, tick them, then click “{button}”.', { button })
        : t('Your assistants wrote the reply below. Read it and change what you like, then click “{button}”. That does not send it.', { button });
    case 'send':
      return howToSend(t, detail, handover);
    case 'wait':
      if (detail.example) return t('With a real client, Deskfolk now reminds you if no answer comes. Remove the example above, then paste your first real message.');
      if (detail.chat && readsChat) return t('Nothing to do now. When the client writes in Google Chat, the message appears in your Inbox. You will be reminded if none comes.');
      return readsInbox
        ? t('Nothing to do now. The client’s answer will appear here, and you will be reminded if none comes.')
        : t('Nothing to do now. When the client answers, click “Record client reply” and paste the answer.');
    case 'remind':
      return t('Send the client a short reminder with “Prepare a follow-up”. If they did answer, click “Record client reply”.');
  }
}

/** What to do now, in a few words. Null when that is nothing. */
function nextStep(t: Translate, stage: Stage, detail: CaseDetail, showAction: boolean): string | null {
  if (stage === 'ask-claude') return t('Ask Claude to prepare this');
  if (stage === 'check' && detail.clientQuestion?.guess) return t('Say who this message is from');
  if (detail.example && stage === 'send') return t('Now you would send it yourself');
  if (detail.example && stage === 'wait') return t('That is all there is to it');
  // Without anyone at work, "your assistants are preparing" would be wrong.
  return stage === 'preparing' || !showAction ? null : detail.summary.nextAction;
}

/** Says in one place what has happened, what to do now, and what comes after. */
export function CaseGuide({ detail, stage, showAction }: { detail: CaseDetail; stage: Stage; showAction: boolean }) {
  const t = useT();
  const mailbox = useUi((state) => state.app?.settings.mailbox);
  const connected = mailbox?.provider === 'gmail' && Boolean(mailbox.account);
  const readsInbox = Boolean(connected && mailbox?.readInbox && mailbox.canRead);
  const readsChat = Boolean(connected && mailbox?.readChat && mailbox.canReadChat);
  const notes = stage === 'preparing' || stage === 'ask-claude' ? 0 : waitingNotes(detail);
  const steps = [t('Assistants write'), t('You check'), t('You send'), t('Client answers')];
  const current = STEP_OF[stage];
  const action = nextStep(t, stage, detail, showAction);
  return (
    <div className="mt-3">
      <ol className="flex items-center gap-1.5" aria-label={t('Progress')}>
        {steps.map((step, index) => (
          <li key={step} aria-current={index === current ? 'step' : undefined} className={`flex min-w-0 items-center gap-1.5 text-sm ${index < steps.length - 1 ? 'flex-1' : ''}`}>
            <span
              aria-hidden
              className={`flex size-5 shrink-0 items-center justify-center rounded-xs text-xs font-semibold ${index === current ? 'bg-accent text-accent-ink' : index < current ? 'bg-accent-soft text-accent' : 'border border-line-strong text-muted'}`}
            >
              {index < current ? <Check className="size-3.5" /> : index + 1}
            </span>
            <span className={`truncate ${index === current ? 'font-semibold text-ink' : 'text-muted'}`}>{step}</span>
            {index < steps.length - 1 ? <span aria-hidden className={`h-px min-w-3 flex-1 ${index < current ? 'bg-accent-line' : 'bg-line-strong'}`} /> : null}
          </li>
        ))}
      </ol>
      {action ? (
        <p className="mt-3 flex items-start gap-2 text-[0.9375rem] font-semibold">
          <ArrowRight className="mt-0.5 size-4 shrink-0 text-accent" aria-hidden />
          <span>{action}</span>
        </p>
      ) : null}
      <p className={`max-w-[72ch] text-muted ${action ? 'mt-0.5 pl-6' : 'mt-2'}`}>{explain(t, stage, detail, { handover: handoverOf(detail, mailbox), readsInbox, readsChat })}</p>
      {notes > 0 ? <p className="mt-1.5 pl-6 font-medium text-attention">{t('A colleague’s answer waits for you below. It is not in the reply until you say so.')}</p> : null}
    </div>
  );
}
