import type { InboxMail } from '@deskfolk/core/contracts';
import { ExternalLink, Paperclip } from 'lucide-react';
import { useT } from '../../lib/i18n';
import { useAction } from '../../lib/query';

/** What the text on screen does not show about an e-mail: attachments, quoted history, a cut. */
export function MailNotes({ mail }: { mail: Pick<InboxMail, 'attachments' | 'quotedLeftOut' | 'truncated' | 'messageId'> }) {
  const t = useT();
  const { run } = useAction();
  const messageId = mail.messageId;
  return (
    <div className="mt-2 flex flex-col gap-1 text-sm text-muted">
      {mail.attachments.length > 0 ? (
        <p className="flex items-start gap-1.5">
          <Paperclip className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          <span>
            <span className="font-medium text-ink">{mail.attachments.join(', ')}</span>. {t('Deskfolk does not open attachments. If the reply needs one, save it from Gmail and add it to the case.')}
          </span>
        </p>
      ) : null}
      {mail.truncated ? <p className="text-attention">{t('This e-mail was too long to show completely. Read the rest in Gmail.')}</p> : null}
      <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
        {mail.quotedLeftOut ? <span>{t('Older messages quoted below it are left out.')}</span> : null}
        {messageId ? (
          <button type="button" onClick={() => run('host.openMailbox', { messageId })} className="inline-flex items-center gap-1 text-accent underline decoration-accent-line underline-offset-2">
            <ExternalLink className="size-3.5" aria-hidden />
            {t('Show in Gmail')}
          </button>
        ) : null}
      </p>
    </div>
  );
}
