import type { MemoryFact, MemoryScope } from '@deskfolk/core/contracts';
import { Check, Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { formatDateTime } from '../lib/format';
import { useLocale, useT, type Translate } from '../lib/i18n';
import { useAction, useQuery } from '../lib/query';
import { useUi } from '../lib/store';
import { Button, Field, Select, TextInput } from '../ui/controls';
import { Empty, Notice, Pill, Section } from '../ui/feedback';
import { Dialog } from '../ui/overlay';
import { Page } from '../ui/page';

function scopeLabel(t: Translate, memory: MemoryFact): string {
  if (memory.scope === 'client') return t('Only {client}', { client: memory.clientName ?? '' });
  if (memory.scope === 'case') return t('One case only');
  if (memory.scope === 'organization') return t('Whole company');
  return t('About how I work');
}

function MemoryEditor({ memory, onClose }: { memory: MemoryFact | 'new' | null; onClose: () => void }) {
  const t = useT();
  const { language, timeZone } = useLocale();
  const { run, busy } = useAction();
  const openCase = useUi((state) => state.openCase);
  const clients = useQuery('clients.list', {}, ['clients']);
  const existing = memory !== 'new' ? memory : null;
  const uses = useQuery('memory.uses', { id: existing?.id ?? '' }, ['memory'], { enabled: existing !== null });
  const [category, setCategory] = useState(existing?.category ?? '');
  const [value, setValue] = useState(existing?.value ?? '');
  const [scope, setScope] = useState<MemoryScope>(existing?.scope ?? 'employee');
  const [clientId, setClientId] = useState(existing?.clientId ?? '');
  const [expires, setExpires] = useState(existing?.expiresAt?.slice(0, 10) ?? '');
  if (memory === null) return null;

  const save = async () => {
    const expiresAt = expires ? `${expires}T23:59:00.000Z` : null;
    const result = existing
      ? await run('memory.update', { id: existing.id, patch: { category, value, scope, clientId: scope === 'client' ? clientId || null : null, expiresAt } }, t('Memory updated'))
      : await run('memory.add', { category: category || 'note', value, scope, clientId: scope === 'client' ? clientId || null : null, expiresAt }, t('Remembered'));
    if (result) onClose();
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title={existing ? t('Edit memory') : t('Add a memory')}
      width={520}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('Cancel')}
          </Button>
          <Button variant="primary" disabled={!value.trim() || (scope === 'client' && !clientId)} busy={busy !== null} onClick={save}>
            {t('Save')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <Field label={t('What is it about?')}>{(id) => <TextInput id={id} value={category} onChange={(event) => setCategory(event.target.value)} placeholder={t('for example: preferred currency')} />}</Field>
        <Field label={t('What should be remembered?')}>{(id) => <TextInput id={id} data-autofocus value={value} onChange={(event) => setValue(event.target.value)} />}</Field>
        <Field label={t('Who it applies to')} hint={t('A fact about one client is never used for another client.')}>
          {(id) => (
            <Select id={id} value={scope} onChange={(event) => setScope(event.target.value as MemoryScope)}>
              <option value="employee">{t('About how I work')}</option>
              <option value="client">{t('One client')}</option>
              <option value="organization">{t('Whole company')}</option>
            </Select>
          )}
        </Field>
        {scope === 'client' ? (
          <Field label={t('Client')}>
            {(id) => (
              <Select id={id} value={clientId} onChange={(event) => setClientId(event.target.value)}>
                <option value="">{t('Choose a client')}</option>
                {(clients.data ?? []).map((client) => (
                  <option key={client.id} value={client.id}>
                    {client.name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        ) : null}
        <Field label={t('Forget automatically after')} hint={t('Leave empty to keep it until you remove it.')}>
          {(id) => <TextInput id={id} type="date" value={expires} onChange={(event) => setExpires(event.target.value)} />}
        </Field>
        {existing ? (
          <div className="rounded-md border border-line bg-sunken px-3 py-2.5 text-sm">
            <p className="font-semibold">{t('Where it came from')}</p>
            <p className="text-muted">{existing.sourceLabel ?? t('Added by you')}</p>
            {existing.sourceQuote ? <p className="mt-0.5">“{existing.sourceQuote}”</p> : null}
            {existing.sourceCaseId ? (
              <button type="button" className="mt-0.5 text-accent underline decoration-accent-line underline-offset-2" onClick={() => { openCase(existing.sourceCaseId); onClose(); }}>
                {t('Open the case')}
              </button>
            ) : null}
            <p className="mt-2 font-semibold">{t('Where it was used')}</p>
            {uses.data?.length === 0 ? <p className="text-muted">{t('Not used yet.')}</p> : null}
            <ul>
              {uses.data?.slice(0, 6).map((use, index) => (
                <li key={`${use.caseId}-${index}`} className="text-muted">
                  {use.purpose}: {use.caseTitle}, {formatDateTime(use.usedAt, language, timeZone)}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
    </Dialog>
  );
}

function DeleteDialog({ memory, onClose }: { memory: MemoryFact | null; onClose: () => void }) {
  const t = useT();
  const { run, busy } = useAction();
  if (!memory) return null;
  return (
    <Dialog
      open
      onClose={onClose}
      title={t('Forget this?')}
      width={480}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('Keep it')}
          </Button>
          <Button variant="danger" busy={busy === 'memory.delete'} onClick={async () => { await run('memory.delete', { id: memory.id }, t('Forgotten')); onClose(); }}>
            {t('Forget')}
          </Button>
        </>
      }
    >
      <p className="font-semibold">
        {memory.category.replace(/-/g, ' ')}: {memory.value}
      </p>
      <ul className="mt-2 list-disc space-y-1 pl-5 text-muted">
        <li>{t('Assistants stop using it immediately, and it leaves search.')}</li>
        <li>{t('Briefings that relied on it are marked out of date.')}</li>
        <li>{t('It will not be suggested again from the same message or document.')}</li>
        <li>{t('The activity history keeps a line saying a memory was forgotten, without its content. Backups made earlier still contain it.')}</li>
      </ul>
    </Dialog>
  );
}

export function Memory() {
  const t = useT();
  const { language, timeZone } = useLocale();
  const { run } = useAction();
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<MemoryFact | 'new' | null>(null);
  const [deleting, setDeleting] = useState<MemoryFact | null>(null);
  const memories = useQuery('memory.list', { query: query || undefined }, ['memory']);
  const proposed = (memories.data ?? []).filter((m) => m.state === 'proposed');
  const confirmed = (memories.data ?? []).filter((m) => m.state === 'confirmed');
  return (
    <Page
      title={t('Memory')}
      lead={t('What your assistants remember between cases. You can see all of it, correct it, and remove it.')}
      actions={
        <Button variant="primary" icon={<Plus />} onClick={() => setEditing('new')}>
          {t('Add a memory')}
        </Button>
      }
    >
      <div className="flex flex-col gap-6">
        <TextInput value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t('Search memories')} aria-label={t('Search memories')} className="max-w-sm" />
        {proposed.length > 0 ? (
          <Section title={t('Suggested, waiting for you')} count={proposed.length}>
            <ul className="flex flex-col gap-2">
              {proposed.map((memory) => (
                <li key={memory.id} className="flex items-start gap-3 rounded-md border border-attention/40 bg-attention-soft px-3 py-2.5">
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold">
                      {memory.category.replace(/-/g, ' ')}: {memory.value}
                    </p>
                    {memory.sourceQuote ? <p className="text-sm text-muted">“{memory.sourceQuote}”</p> : null}
                    <p className="mt-0.5 text-sm">{scopeLabel(t, memory)}</p>
                  </div>
                  <Button size="sm" variant="primary" icon={<Check />} onClick={() => run('memory.confirm', { id: memory.id }, t('Remembered'))}>
                    {t('Remember')}
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => run('memory.dismiss', { id: memory.id })}>
                    {t('Do not remember')}
                  </Button>
                </li>
              ))}
            </ul>
          </Section>
        ) : null}
        <Section title={t('Remembered')} count={confirmed.length}>
          {confirmed.length === 0 ? (
            <Empty title={t('Nothing remembered yet')}>{t('When a client states a lasting preference, an assistant will suggest remembering it. Nothing is kept until you confirm.')}</Empty>
          ) : (
            <Notice tone="info">{t('Cases, tasks and deadlines are saved automatically as part of your work. This page is for lasting facts and preferences.')}</Notice>
          )}
          <ul className="mt-1">
            {confirmed.map((memory) => (
              <li key={memory.id} className="flex items-start gap-3 border-b border-line py-2.5">
                <div className="min-w-0 flex-1">
                  <p>
                    <span className="text-muted">{memory.category.replace(/-/g, ' ')}: </span>
                    <span className="font-semibold">{memory.value}</span>
                  </p>
                  <p className="text-sm text-muted">
                    {memory.sourceLabel ?? t('Added by you')}
                    {memory.lastUsedAt ? `, ${t('last used {when}', { when: formatDateTime(memory.lastUsedAt, language, timeZone) })}` : ''}
                    {memory.expiresAt ? `, ${t('forgotten after {date}', { date: memory.expiresAt.slice(0, 10) })}` : ''}
                  </p>
                </div>
                <Pill tone={memory.scope === 'client' ? 'accent' : 'neutral'}>{scopeLabel(t, memory)}</Pill>
                <Button size="sm" variant="ghost" icon={<Pencil />} aria-label={t('Edit memory')} onClick={() => setEditing(memory)} />
                <Button size="sm" variant="ghost" icon={<Trash2 />} aria-label={t('Forget')} onClick={() => setDeleting(memory)} />
              </li>
            ))}
          </ul>
        </Section>
      </div>
      <MemoryEditor key={editing === 'new' ? 'new' : (editing?.id ?? 'none')} memory={editing} onClose={() => setEditing(null)} />
      <DeleteDialog memory={deleting} onClose={() => setDeleting(null)} />
    </Page>
  );
}
