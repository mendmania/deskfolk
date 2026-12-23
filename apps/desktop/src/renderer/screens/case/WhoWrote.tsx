import type { CaseDetail, ClientQuestion } from '@deskfolk/core/contracts';
import { Check } from 'lucide-react';
import { useState } from 'react';
import { useT } from '../../lib/i18n';
import { useAction, useQuery } from '../../lib/query';
import { Button, Select, TextInput } from '../../ui/controls';
import { Notice } from '../../ui/feedback';

const NEW = 'new';

/** One of the employee's clients, or a new one. A similar name is offered first, but never chosen for them. */
function ChooseClient({ caseId, question, onBack }: { caseId: string; question: ClientQuestion; onBack?: () => void }) {
  const t = useT();
  const { run, busy } = useAction();
  const clients = useQuery('clients.list', {}, ['clients']);
  const [choice, setChoice] = useState(question.similar.length > 0 ? '' : NEW);
  const [name, setName] = useState(question.guess ? '' : (question.company ?? ''));
  const first = new Set(question.similar.map((client) => client.id));
  const others = (clients.data ?? []).filter((client) => !first.has(client.id) && client.id !== question.guess?.id);
  const ready = choice === NEW ? name.trim() !== '' : choice !== '';
  return (
    <form
      className="mt-2 flex flex-wrap items-center gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        void run('cases.setClient', { id: caseId, ...(choice === NEW ? { newClientName: name.trim() } : { clientId: choice }) }, t('Client saved'));
      }}
    >
      <Select aria-label={t('Client')} value={choice} onChange={(event) => setChoice(event.target.value)} className="h-9 w-56">
        {choice === '' ? <option value="">{t('Choose…')}</option> : null}
        <option value={NEW}>{t('New client')}</option>
        {[...question.similar, ...others].map((client) => (
          <option key={client.id} value={client.id}>
            {client.name}
          </option>
        ))}
      </Select>
      {choice === NEW ? <TextInput aria-label={t('Name of the new client')} placeholder={t('Name of the new client')} value={name} onChange={(event) => setName(event.target.value)} className="h-9 w-60" /> : null}
      <Button type="submit" variant="primary" icon={<Check />} disabled={!ready} busy={busy === 'cases.setClient'}>
        {t('Save')}
      </Button>
      {onBack ? (
        <Button variant="ghost" onClick={onBack}>
          {t('Back')}
        </Button>
      ) : null}
    </form>
  );
}

/** Found by name alone. The reply waits for a yes, because it may use what is known about this client. */
function ConfirmClient({ caseId, question, client }: { caseId: string; question: ClientQuestion; client: { id: string; name: string } }) {
  const t = useT();
  const { run, busy } = useAction();
  const [other, setOther] = useState(false);
  return (
    <Notice tone="attention" title={other ? t('Who is this message from?') : t('Is this message from {client}?', { client: client.name })}>
      <p className="max-w-[68ch]">
        {other
          ? t('Your assistants then prepare the reply again, without anything about {client}.', { client: client.name })
          : t('Deskfolk found this client only by name. The reply can use what it knows about them, so say yes only if you are sure.')}
      </p>
      {other ? (
        <ChooseClient caseId={caseId} question={question} onBack={() => setOther(false)} />
      ) : (
        <div className="mt-2 flex flex-wrap gap-2">
          <Button variant="primary" icon={<Check />} busy={busy === 'cases.setClient'} onClick={() => run('cases.setClient', { id: caseId, clientId: client.id }, t('Client saved'))}>
            {t('Yes, {client}', { client: client.name })}
          </Button>
          <Button onClick={() => setOther(true)}>{t('No, somebody else')}</Button>
        </div>
      )}
    </Notice>
  );
}

/** Asks whom a case is for when no known address says so. Disappears once it is answered. */
export function WhoWrote({ detail }: { detail: CaseDetail }) {
  const t = useT();
  const question = detail.clientQuestion;
  if (!question) return null;
  const caseId = detail.summary.id;
  if (question.guess) return <ConfirmClient key={question.guess.id} caseId={caseId} question={question} client={question.guess} />;
  const similar = question.similar[0];
  return (
    <Notice tone="info" title={t('Who is this message from?')}>
      <p className="max-w-[68ch]">
        {similar
          ? t('You have a client with a similar name: {client}. Is it the same company?', { client: similar.name })
          : t('Deskfolk does not know this client yet. Once you save it, the next message is recognised.')}
      </p>
      <ChooseClient caseId={caseId} question={question} />
    </Notice>
  );
}
