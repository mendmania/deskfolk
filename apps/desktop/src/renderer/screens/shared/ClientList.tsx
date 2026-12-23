import { MAX_CLIENT_ROWS, type ClientListColumns, type ClientListFile, type ClientListRow, type ClientPlan, type PlannedClient } from '@deskfolk/core/contracts';
import { FileSpreadsheet } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { call, messageOf } from '../../lib/api';
import { useT } from '../../lib/i18n';
import { useAction } from '../../lib/query';
import { Button, Field, Select } from '../../ui/controls';
import { ErrorNote, Loading, Notice } from '../../ui/feedback';
import { Dialog } from '../../ui/overlay';

const LIMIT = { name: 160, contact: 120, email: 200, language: 40 } as const;
const SHOWN = 6;

/** Only the chosen columns leave the file; everything else in it is ignored. */
function pick(file: ClientListFile, columns: ClientListColumns): ClientListRow[] {
  const cell = (row: Record<string, string>, field: keyof ClientListColumns) => (columns[field] ? (row[columns[field]] ?? '') : '').slice(0, LIMIT[field]);
  return file.rows.map((row) => ({ name: cell(row, 'name'), contact: cell(row, 'contact'), email: cell(row, 'email'), language: cell(row, 'language') }));
}

function PlannedRow({ client }: { client: PlannedClient }) {
  const t = useT();
  const people = client.contacts.map((contact) => contact.email ?? contact.name).join(', ');
  return (
    <span className="min-w-0 flex-1">
      <span className="block truncate font-medium">{client.name}</span>
      <span className="block truncate text-sm text-muted">{people || t('No contact yet')}</span>
    </span>
  );
}

function PlanView({ plan, chosen, onToggle }: { plan: ClientPlan; chosen: string[]; onToggle: (name: string) => void }) {
  const t = useT();
  const newContacts = plan.known.reduce((sum, client) => sum + client.contacts.length, 0);
  const left = [
    plan.left.noName > 0 ? t('{n} row(s) without a company name are left out.', { n: plan.left.noName }) : null,
    plan.left.badEmail > 0 ? t('{n} e-mail address(es) could not be read. Those clients are added without one.', { n: plan.left.badEmail }) : null,
    plan.left.takenEmail > 0 ? t('{n} e-mail address(es) already belong to another client and stay there.', { n: plan.left.takenEmail }) : null,
  ].filter((line) => line !== null);
  return (
    <div className="flex flex-col gap-4">
      <section>
        <h3 className="font-semibold">{t('New clients: {n}', { n: plan.fresh.length })}</h3>
        <ul>
          {plan.fresh.slice(0, SHOWN).map((client) => (
            <li key={client.name} className="flex border-b border-line py-1.5">
              <PlannedRow client={client} />
            </li>
          ))}
        </ul>
        {plan.fresh.length > SHOWN ? <p className="mt-1 text-sm text-muted">{t('and {n} more', { n: plan.fresh.length - SHOWN })}</p> : null}
      </section>
      {plan.similar.length > 0 ? (
        <section>
          <h3 className="font-semibold">{t('Perhaps already here: {n}', { n: plan.similar.length })}</h3>
          <p className="text-sm text-muted">{t('Tick only those that are a different company.')}</p>
          <ul>
            {plan.similar.map((client) => (
              <li key={client.name} className="border-b border-line">
                <label className="flex items-center gap-2.5 py-1.5">
                  <input type="checkbox" className="size-4 accent-[var(--accent)]" checked={chosen.includes(client.name)} onChange={() => onToggle(client.name)} />
                  <PlannedRow client={client} />
                  <span className="shrink-0 text-sm text-muted">{t('like {client}', { client: client.similarTo ?? '' })}</span>
                </label>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {plan.known.length > 0 ? <p>{newContacts > 0 ? t('{n} are already in Deskfolk. They get {m} new contact(s).', { n: plan.known.length, m: newContacts }) : t('{n} are already in Deskfolk and stay as they are.', { n: plan.known.length })}</p> : null}
      {left.length > 0 ? (
        <Notice tone="attention">
          {left.map((line) => (
            <p key={line}>{line}</p>
          ))}
        </Notice>
      ) : null}
    </div>
  );
}

function ClientListDialog({ file, onClose }: { file: ClientListFile; onClose: () => void }) {
  const t = useT();
  const { run, busy } = useAction();
  const [columns, setColumns] = useState<ClientListColumns>(file.guess);
  const [alsoAdd, setAlsoAdd] = useState<string[]>([]);
  const [plan, setPlan] = useState<ClientPlan | null>(null);
  const [error, setError] = useState<string | null>(null);
  const rows = useMemo(() => (columns.name ? pick(file, columns) : []), [file, columns]);

  useEffect(() => {
    let cancelled = false;
    setPlan(null);
    setError(null);
    setAlsoAdd([]);
    if (rows.length === 0) return;
    call('clients.planImport', { rows })
      .then((next) => !cancelled && setPlan(next))
      .catch((reason: unknown) => !cancelled && setError(messageOf(reason)));
    return () => {
      cancelled = true;
    };
  }, [rows]);

  const labels: [keyof ClientListColumns, string][] = [
    ['name', t('Company name')],
    ['contact', t('Contact person')],
    ['email', t('E-mail')],
    ['language', t('Preferred language')],
  ];
  const adding = plan ? plan.fresh.length + alsoAdd.length : 0;
  const contacts = plan ? plan.known.reduce((sum, client) => sum + client.contacts.length, 0) : 0;
  const add = async () => {
    const done = adding > 0 ? t('Clients added: {n}', { n: adding }) : t('Contacts added: {n}', { n: contacts });
    if (await run('clients.import', { filename: file.filename, rows, alsoAdd }, done)) onClose();
  };
  return (
    <Dialog
      open
      onClose={onClose}
      title={t('Clients from {file}', { file: file.filename })}
      width={600}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('Cancel')}
          </Button>
          <Button variant="primary" disabled={adding + contacts === 0} busy={busy === 'clients.import'} onClick={add}>
            {adding === 0 && contacts > 0 ? t('Add {n} contact(s)', { n: contacts }) : t('Add {n} client(s)', { n: adding })}
          </Button>
        </>
      }
    >
      <p className="text-muted">{t('Check that each field takes the right column. Deskfolk keeps only these four; the rest of the file is not stored.')}</p>
      <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3">
        {labels.map(([field, label]) => (
          <Field key={field} label={label}>
            {(id) => (
              <Select id={id} value={columns[field] ?? ''} onChange={(event) => setColumns((now) => ({ ...now, [field]: event.target.value || null }))}>
                <option value="">{field === 'name' ? t('Choose a column') : t('Not in this file')}</option>
                {file.columns.map((column) => (
                  <option key={column} value={column}>
                    {column}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        ))}
      </div>
      <div className="mt-5">
        {!columns.name ? <Notice tone="info">{t('Choose the column with the company names to continue.')}</Notice> : null}
        {columns.name && !columns.email ? (
          <div className="mb-4">
            <Notice tone="info">{t('Without e-mail addresses, Deskfolk cannot tell which e-mails are from these clients.')}</Notice>
          </div>
        ) : null}
        {file.total > file.rows.length ? (
          <div className="mb-4">
            <Notice tone="attention">{t('This file has {n} rows. Only the first {max} are read.', { n: file.total, max: MAX_CLIENT_ROWS })}</Notice>
          </div>
        ) : null}
        {error ? <ErrorNote message={error} /> : null}
        {columns.name && !plan && !error ? <Loading label={t('Comparing with your clients')} /> : null}
        {plan ? <PlanView plan={plan} chosen={alsoAdd} onToggle={(name) => setAlsoAdd((now) => (now.includes(name) ? now.filter((other) => other !== name) : [...now, name]))} /> : null}
      </div>
    </Dialog>
  );
}

/** Opens a spreadsheet of clients and shows what it would add before anything is stored. */
export function ClientListButton({ variant = 'secondary', size = 'md', short = false }: { variant?: 'primary' | 'secondary'; size?: 'sm' | 'md'; short?: boolean }) {
  const t = useT();
  const { run, busy } = useAction();
  const [file, setFile] = useState<ClientListFile | null>(null);
  const choose = async () => {
    const result = await run('host.readClientList', {});
    if (result && !result.cancelled) setFile(result.file);
  };
  return (
    <>
      <Button size={size} variant={variant} icon={<FileSpreadsheet />} busy={busy === 'host.readClientList'} onClick={choose}>
        {short ? t('Add a list') : t('Add a list of clients')}
      </Button>
      {file ? <ClientListDialog file={file} onClose={() => setFile(null)} /> : null}
    </>
  );
}
