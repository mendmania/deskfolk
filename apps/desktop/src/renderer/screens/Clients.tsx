import type { ClientBriefing } from '@deskfolk/core/contracts';
import { FileText, Plus, Sparkles, UserPlus } from 'lucide-react';
import { useState } from 'react';
import type { ClientDetail } from '@deskfolk/core/contracts';
import { formatDateTime, formatLocal } from '../lib/format';
import { useLocale, useT } from '../lib/i18n';
import { STATUS_TONE, statusLabel } from '../lib/labels';
import { useAction, useQuery } from '../lib/query';
import { useUi } from '../lib/store';
import { Button, Field, Select, TextArea, TextInput } from '../ui/controls';
import { Empty, ErrorNote, Loading, Notice, Pill, Section } from '../ui/feedback';
import { Dialog } from '../ui/overlay';
import { MasterDetail } from '../ui/page';
import { ClientListButton } from './shared/ClientList';

function NewClientDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useT();
  const { run, busy } = useAction();
  const openClient = useUi((state) => state.openClient);
  const [name, setName] = useState('');
  const [contact, setContact] = useState('');
  const [email, setEmail] = useState('');
  const [language, setLanguage] = useState('');
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={t('New client')}
      width={480}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('Cancel')}
          </Button>
          <Button
            variant="primary"
            disabled={!name.trim()}
            busy={busy === 'clients.create'}
            onClick={async () => {
              const client = await run('clients.create', { name, preferredLanguage: language === 'en' || language === 'sq' ? language : null, contact: contact.trim() ? { name: contact, email: email || null } : undefined }, t('Client added'));
              if (client) {
                openClient(client.id);
                onClose();
              }
            }}
          >
            {t('Add client')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <Field label={t('Company name')}>{(id) => <TextInput id={id} data-autofocus value={name} onChange={(event) => setName(event.target.value)} />}</Field>
        <Field label={t('Main contact')}>{(id) => <TextInput id={id} value={contact} onChange={(event) => setContact(event.target.value)} />}</Field>
        <Field label={t('E-mail')} hint={t('Used to recognise who a pasted message is from.')}>
          {(id) => <TextInput id={id} type="email" value={email} onChange={(event) => setEmail(event.target.value)} />}
        </Field>
        <Field label={t('Preferred language')}>
          {(id) => (
            <Select id={id} value={language} onChange={(event) => setLanguage(event.target.value)}>
              <option value="">{t('Match the client’s message')}</option>
              <option value="en">English</option>
              <option value="sq">Shqip</option>
            </Select>
          )}
        </Field>
      </div>
    </Dialog>
  );
}

function BriefingView({ briefing }: { briefing: ClientBriefing }) {
  const t = useT();
  const { language, timeZone } = useLocale();
  return (
    <div className="flex flex-col gap-3 rounded-md border border-line bg-surface p-4">
      {briefing.stale ? <Notice tone="attention">{t('A memory used in this briefing has changed since. Generate it again to bring it up to date.')}</Notice> : null}
      <p className="text-lg font-semibold">{briefing.headline}</p>
      {briefing.lastContact ? (
        <p>
          <span className="text-muted">{briefing.lastContact.direction === 'inbound' ? t('They last wrote') : t('You last wrote')} {formatDateTime(briefing.lastContact.at, language, timeZone)}: </span>
          “{briefing.lastContact.excerpt}”
        </p>
      ) : null}
      {[
        [t('Open commitments'), briefing.commitments.map((c) => (c.dueAt ? `${c.title} (${c.dueAt})` : c.title))],
        [t('Outstanding questions'), briefing.outstanding],
        [t('Decisions made'), briefing.decisions],
        [t('Remembered'), briefing.memory.map((m) => `${m.category.replace(/-/g, ' ')}: ${m.value}`)],
      ].map(([title, lines]) =>
        (lines as string[]).length > 0 ? (
          <div key={title as string}>
            <p className="text-sm font-semibold text-muted">{title as string}</p>
            <ul className="list-disc pl-5">
              {(lines as string[]).map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </div>
        ) : null,
      )}
      <p className="text-xs text-faint">{t('Built from this client’s own records only, {when}. No AI was used.', { when: formatDateTime(briefing.generatedAt, language, timeZone) })}</p>
    </div>
  );
}

function ClientPane({ detail }: { detail: ClientDetail }) {
  const t = useT();
  const { language, timeZone } = useLocale();
  const { run, busy } = useAction();
  const openCase = useUi((state) => state.openCase);
  const openCapture = useUi((state) => state.openCapture);
  const go = useUi((state) => state.go);
  const [notes, setNotes] = useState(detail.client.communicationNotes);
  const [contactName, setContactName] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const { client } = detail;
  const open = detail.cases.filter((c) => c.status !== 'completed' && c.status !== 'cancelled');
  const confirmed = detail.memory.filter((m) => m.state === 'confirmed');
  const proposed = detail.memory.filter((m) => m.state === 'proposed');
  return (
    <div className="scroll-area h-full px-8 py-6">
      <div className="mx-auto flex max-w-[860px] flex-col gap-6">
        <header className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <h1 className="text-2xl font-semibold">{client.name}</h1>
            <p className="mt-0.5 text-muted">
              {detail.contacts[0] ? `${detail.contacts[0].name}${detail.contacts[0].email ? `, ${detail.contacts[0].email}` : ''}` : t('No contact yet')}
              {client.preferredLanguage ? `, ${client.preferredLanguage === 'sq' ? 'Shqip' : 'English'}` : ''}
            </p>
          </div>
          <Button icon={<Plus />} onClick={() => openCapture({ clientId: client.id })}>
            {t('New work for this client')}
          </Button>
          <Button variant="primary" icon={<Sparkles />} busy={busy === 'clients.briefing'} onClick={() => run('clients.briefing', { id: client.id }, t('The briefing is up to date'))}>
            {detail.briefing ? t('Refresh briefing') : t('Brief me')}
          </Button>
        </header>

        {detail.briefing ? <BriefingView briefing={detail.briefing} /> : null}

        <div className="grid grid-cols-2 gap-x-8 gap-y-6">
          <Section title={t('Open cases')} count={open.length}>
            {open.length === 0 ? <p className="text-muted">{t('No open work with this client.')}</p> : null}
            <ul>
              {open.map((item) => (
                <li key={item.id}>
                  <button type="button" onClick={() => openCase(item.id)} className="flex w-full items-start gap-2 border-b border-line py-2 text-left hover:bg-sunken">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{item.title}</span>
                      <span className="block truncate text-sm text-muted">{item.nextAction}</span>
                    </span>
                    <Pill tone={STATUS_TONE[item.status]}>{statusLabel(t, item.status)}</Pill>
                  </button>
                </li>
              ))}
            </ul>
          </Section>

          <Section
            title={t('What we remember')}
            count={confirmed.length}
            action={
              <Button size="sm" variant="ghost" onClick={() => go('memory')}>
                {t('Manage')}
              </Button>
            }
          >
            {proposed.length > 0 ? <p className="mb-1 text-sm text-attention">{t('{n} suggestion(s) waiting for your confirmation in Memory.', { n: proposed.length })}</p> : null}
            {confirmed.length === 0 ? <p className="text-muted">{t('Nothing confirmed yet. Facts are only kept after you confirm them.')}</p> : null}
            <ul>
              {confirmed.map((memory) => (
                <li key={memory.id} className="border-b border-line py-1.5 last:border-0">
                  <span className="text-muted">{memory.category.replace(/-/g, ' ')}: </span>
                  <span className="font-medium">{memory.value}</span>
                </li>
              ))}
            </ul>
          </Section>

          <Section title={t('Contacts')} count={detail.contacts.length}>
            <ul>
              {detail.contacts.map((contact) => (
                <li key={contact.id} className="flex items-center gap-2 border-b border-line py-1.5">
                  <span className="min-w-0 flex-1 truncate">
                    <span className="font-medium">{contact.name}</span>
                    {contact.email ? <span className="text-muted">, {contact.email}</span> : null}
                    {contact.role ? <span className="text-muted">, {contact.role}</span> : null}
                  </span>
                  {contact.isPrimary ? <Pill>{t('main')}</Pill> : null}
                </li>
              ))}
            </ul>
            <form
              className="mt-2 flex gap-1.5"
              onSubmit={async (event) => {
                event.preventDefault();
                if (!contactName.trim()) return;
                await run('clients.addContact', { clientId: client.id, name: contactName, email: contactEmail || null });
                setContactName('');
                setContactEmail('');
              }}
            >
              <TextInput value={contactName} onChange={(event) => setContactName(event.target.value)} placeholder={t('Name')} aria-label={t('Name')} className="h-8" />
              <TextInput value={contactEmail} onChange={(event) => setContactEmail(event.target.value)} placeholder={t('E-mail')} aria-label={t('E-mail')} className="h-8" />
              <Button size="sm" type="submit" icon={<UserPlus />} disabled={!contactName.trim()}>
                {t('Add')}
              </Button>
            </form>
          </Section>

          <Section title={t('Upcoming')} count={detail.reminders.length}>
            {detail.reminders.length === 0 ? <p className="text-muted">{t('No reminders for this client.')}</p> : null}
            <ul>
              {detail.reminders.map((reminder) => (
                <li key={reminder.id} className="border-b border-line py-1.5 last:border-0">
                  <span className="font-medium">{reminder.title}</span>
                  <span className="block text-sm text-muted">{formatLocal(reminder.localIntent.local, language)}</span>
                </li>
              ))}
            </ul>
          </Section>

          <Section title={t('How they like to communicate')} className="col-span-2">
            <TextArea value={notes} onChange={(event) => setNotes(event.target.value)} rows={3} aria-label={t('Communication notes')} placeholder={t('For example: prefers short emails, decisions go through Mira.')} />
            <div className="mt-1.5">
              <Button size="sm" disabled={notes === client.communicationNotes} onClick={() => run('clients.update', { id: client.id, patch: { communicationNotes: notes } }, t('Saved'))}>
                {t('Save notes')}
              </Button>
            </div>
          </Section>

          <Section title={t('Their documents')} count={detail.documents.length}>
            {detail.documents.length === 0 ? <p className="text-muted">{t('No documents scoped to this client.')}</p> : null}
            <ul>
              {detail.documents.map((document) => (
                <li key={document.id} className="flex items-center gap-2 border-b border-line py-1.5">
                  <FileText className="size-4 text-faint" aria-hidden />
                  <span className="truncate">{document.title}</span>
                </li>
              ))}
            </ul>
          </Section>

          <Section title={t('History')} count={detail.activity.length}>
            <ol>
              {detail.activity.slice(0, 12).map((event) => (
                <li key={event.id} className="border-b border-line py-1.5 text-sm last:border-0">
                  <span>{event.summary}</span>
                  <span className="block text-xs text-faint">{formatDateTime(event.at, language, timeZone)}</span>
                </li>
              ))}
            </ol>
          </Section>
        </div>
      </div>
    </div>
  );
}

export function Clients() {
  const t = useT();
  const clientId = useUi((state) => state.clientId);
  const openClient = useUi((state) => state.openClient);
  const [creating, setCreating] = useState(false);
  const clients = useQuery('clients.list', {}, ['clients', 'cases']);
  const selected = clientId ?? clients.data?.[0]?.id ?? null;
  const detail = useQuery('clients.get', { id: selected ?? '' }, ['clients', 'cases', 'memory', 'reminders', 'documents'], { enabled: selected !== null });

  const list = (
    <>
      <div className="flex shrink-0 items-center gap-2 border-b border-line px-4 py-3">
        <h2 className="flex-1 text-lg font-semibold">{t('Clients')}</h2>
        <ClientListButton size="sm" short />
        <Button size="sm" variant="primary" icon={<Plus />} onClick={() => setCreating(true)}>
          {t('New')}
        </Button>
      </div>
      <div className="scroll-area min-h-0 flex-1">
        {clients.error ? <div className="p-4"><ErrorNote message={clients.error} onRetry={clients.refetch} /></div> : null}
        {clients.data?.length === 0 ? <div className="px-4"><Empty title={t('No clients yet')}>{t('Add them all at once from a spreadsheet, or one by one. A new client is also added when you start work for them.')}</Empty></div> : null}
        <ul>
          {clients.data?.map((client) => (
            <li key={client.id}>
              <button
                type="button"
                onClick={() => openClient(client.id)}
                aria-current={client.id === selected ? 'true' : undefined}
                className={`block w-full border-b border-line px-4 py-2.5 text-left ${client.id === selected ? 'bg-accent-soft shadow-[inset_3px_0_0_var(--accent)]' : 'hover:bg-sunken'}`}
              >
                <span className="flex items-center gap-2">
                  <span className="min-w-0 flex-1 truncate font-semibold">{client.name}</span>
                  {client.openCases > 0 ? <Pill tone="accent">{t('{n} open', { n: client.openCases })}</Pill> : null}
                </span>
                <span className="block truncate text-sm text-muted">{client.primaryContact ?? t('No contact yet')}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
      <NewClientDialog open={creating} onClose={() => setCreating(false)} />
    </>
  );
  return (
    <MasterDetail
      listWidth={300}
      list={list}
      detail={detail.data ? <ClientPane key={detail.data.client.id} detail={detail.data} /> : selected ? <div className="p-8"><Loading label={t('Loading')} /></div> : <div className="p-8" />}
    />
  );
}
