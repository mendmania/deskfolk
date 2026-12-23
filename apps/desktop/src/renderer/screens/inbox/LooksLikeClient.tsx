import { useT } from '../../lib/i18n';
import { useAction } from '../../lib/query';
import { Button } from '../../ui/controls';
import { Notice } from '../../ui/feedback';

/** Asked when a chat set to colleagues looks like a client's. Either answer ends the question. */
export function LooksLikeClient({ chatId, client }: { chatId: string; client: { id: string; name: string } }) {
  const t = useT();
  const { run, busy } = useAction();
  return (
    <Notice tone="attention" title={t('Is this a chat with your client {name}?', { name: client.name })}>
      <p>{t('It is set to colleagues, so you cannot answer the client from here.')}</p>
      <div className="mt-2 flex flex-wrap gap-2">
        <Button size="sm" variant="primary" busy={busy === 'chat.choose'} disabled={busy !== null} onClick={() => run('chat.choose', { id: chatId, clientId: client.id }, t('Now shown as a chat with {name}.', { name: client.name }))}>
          {t('Yes, it is the client')}
        </Button>
        <Button size="sm" busy={busy === 'chat.keepColleagues'} disabled={busy !== null} onClick={() => run('chat.keepColleagues', { id: chatId })}>
          {t('No, only colleagues')}
        </Button>
      </div>
    </Notice>
  );
}
