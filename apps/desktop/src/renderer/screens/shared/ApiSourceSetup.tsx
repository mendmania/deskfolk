import { UPDATE_INTERVALS, type ApiSource, type ApiSourceInput, type ApiSourcePreview, type Paging } from '@deskfolk/core/contracts';
import { PlugZap } from 'lucide-react';
import { useState } from 'react';
import { call, messageOf } from '../../lib/api';
import { useT, type Translate } from '../../lib/i18n';
import { useQuery } from '../../lib/query';
import { useUi } from '../../lib/store';
import { Button, Field, Select, TextInput } from '../../ui/controls';
import { Notice } from '../../ui/feedback';
import { Dialog } from '../../ui/overlay';

const EMPTY: ApiSourceInput = { name: '', url: '', auth: 'bearer', headerName: null, recordPath: null, paging: { kind: 'none' }, everyMinutes: 15 };
const PAGING: Record<Paging['kind'], Paging> = {
  none: { kind: 'none' },
  page: { kind: 'page', param: 'page', start: 1, sizeParam: null, size: null },
  next: { kind: 'next', path: 'next' },
};

function serverOf(address: string): string | null {
  return URL.canParse(address) ? new URL(address).origin : null;
}

export function intervalLabel(t: Translate, minutes: number): string {
  if (minutes === 0) return t('Only when I ask');
  if (minutes < 60) return t('Every {n} minutes', { n: minutes });
  if (minutes === 60) return t('Every hour');
  return minutes < 1440 ? t('Every {n} hours', { n: minutes / 60 }) : t('Once a day');
}

function PagingFields({ paging, onChange }: { paging: Paging; onChange: (paging: Paging) => void }) {
  const t = useT();
  return (
    <div className="grid grid-cols-2 gap-x-4 gap-y-3">
      <Field label={t('How the list arrives')}>
        {(id) => (
          <Select id={id} value={paging.kind} onChange={(event) => onChange(PAGING[event.target.value as Paging['kind']])}>
            <option value="none">{t('Everything at once')}</option>
            <option value="page">{t('In numbered pages')}</option>
            <option value="next">{t('Each page links to the next')}</option>
          </Select>
        )}
      </Field>
      {paging.kind === 'next' ? (
        <Field label={t('Field with the next link')} hint={t('For example links.next')}>
          {(id) => <TextInput id={id} value={paging.path} onChange={(event) => onChange({ ...paging, path: event.target.value })} />}
        </Field>
      ) : null}
      {paging.kind === 'page' ? (
        <>
          <Field label={t('Parameter for the page number')}>{(id) => <TextInput id={id} value={paging.param} onChange={(event) => onChange({ ...paging, param: event.target.value })} />}</Field>
          <Field label={t('Parameter for the page size (optional)')}>{(id) => <TextInput id={id} value={paging.sizeParam ?? ''} onChange={(event) => onChange({ ...paging, sizeParam: event.target.value.trim() || null })} />}</Field>
          <Field label={t('Records per page (optional)')}>
            {(id) => <TextInput id={id} inputMode="numeric" value={paging.size ?? ''} onChange={(event) => onChange({ ...paging, size: /^[1-9]\d{0,3}$/.test(event.target.value) ? Number(event.target.value) : null })} />}
          </Field>
        </>
      ) : null}
    </div>
  );
}

function Preview({ preview }: { preview: ApiSourcePreview }) {
  const t = useT();
  if (!preview.complete) {
    return (
      <Notice tone="attention" title={preview.total ? t('Only {n} of {total} records arrived', { n: preview.records, total: preview.total }) : t('Only the first {n} records arrived', { n: preview.records })}>
        {t('This system splits its list into pages. Choose how under “How the list arrives”, then try again. An incomplete list would make Deskfolk say that things are missing which are not.')}
      </Notice>
    );
  }
  return (
    <div>
      <Notice tone="ok" title={t('It works: {n} records', { n: preview.records })}>
        {t('Check that these are the values you expect. What each column means is asked after connecting.')}
      </Notice>
      <table className="mt-2 w-full text-sm">
        <tbody>
          {preview.columns.slice(0, 14).map((column) => (
            <tr key={column.name} className="border-b border-line last:border-0">
              <th scope="row" className="w-2/5 py-1 pr-3 text-left font-medium">
                {column.name}
              </th>
              <td className="py-1 text-muted">{column.samples.join(', ')}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {preview.columns.length > 14 ? <p className="mt-1 text-sm text-muted">{t('and {n} more columns', { n: preview.columns.length - 14 })}</p> : null}
    </div>
  );
}

function SourceForm({ source, onDone }: { source: ApiSource | null; onDone: () => void }) {
  const t = useT();
  const toast = useUi((state) => state.toast);
  const [busy, setBusy] = useState<'try' | 'save' | null>(null);
  /** Shown here, next to the fields it is about, and gone with the next attempt. */
  const [problem, setProblem] = useState<string | null>(null);
  const [input, setInput] = useState<ApiSourceInput>(() => (source ? { name: source.name, url: source.url, auth: source.auth, headerName: source.headerName, recordPath: source.recordPath, paging: source.paging, everyMinutes: source.everyMinutes } : EMPTY));
  const [key, setKey] = useState('');
  const [preview, setPreview] = useState<ApiSourcePreview | null>(null);
  const keyStatus = useQuery('host.sourceKeyStatus', { id: source?.id ?? 'none' }, ['documents'], { enabled: source !== null });
  const stored = source !== null && keyStatus.data?.stored === true && serverOf(input.url) === serverOf(source.url);
  /** Any change to what is asked for needs a new try; the name and the schedule do not. */
  const change = (patch: Partial<ApiSourceInput>) => {
    setInput({ ...input, ...patch });
    if (Object.keys(patch).some((name) => name !== 'name' && name !== 'everyMinutes')) setPreview(null);
  };
  const ready = input.name.trim() !== '' && input.url.trim().length > 8 && (input.auth === 'none' || key !== '' || stored) && (input.auth !== 'header' || Boolean(input.headerName));
  const request = { id: source?.id ?? null, source: { ...input, name: input.name.trim(), url: input.url.trim() }, key: key || null };

  const attempt = async (kind: 'try' | 'save', work: () => Promise<void>) => {
    setBusy(kind);
    setProblem(null);
    try {
      await work();
    } catch (error) {
      setProblem(messageOf(error));
    } finally {
      setBusy(null);
    }
  };
  const tryIt = () =>
    attempt('try', async () => {
      const result = await call('host.previewSource', request);
      setPreview(result);
      if (!result.complete && result.suggestedPaging && input.paging.kind === 'none') setInput({ ...input, paging: result.suggestedPaging });
    });
  const save = () =>
    attempt('save', async () => {
      await call('host.saveSource', request);
      toast('ok', source ? t('Connection changed') : t('Connected. Now check what its columns mean.'));
      onDone();
    });

  return (
    <div className="flex flex-col gap-4">
      <Notice tone="info">{t('For IT. Deskfolk only reads: it never changes anything in the other system. Use a key that can read this one list and nothing else, not an employee’s password.')}</Notice>
      <div className="grid grid-cols-2 gap-x-4 gap-y-3">
        <Field label={t('Name')} hint={t('Shown as the source next to every value')}>
          {(id) => <TextInput id={id} value={input.name} maxLength={80} placeholder={t('For example Dashboard prices')} onChange={(event) => change({ name: event.target.value })} />}
        </Field>
        <Field label={t('Update')}>
          {(id) => (
            <Select id={id} value={input.everyMinutes} onChange={(event) => change({ everyMinutes: Number(event.target.value) })}>
              {UPDATE_INTERVALS.map((minutes) => (
                <option key={minutes} value={minutes}>
                  {intervalLabel(t, minutes)}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </div>
      <Field label={t('Address of the list')} hint={t('The API address, starting with https://. Leave the key out of it.')}>
        {(id) => <TextInput id={id} value={input.url} spellCheck={false} placeholder="https://" onChange={(event) => change({ url: event.target.value })} />}
      </Field>
      <div className="grid grid-cols-2 gap-x-4 gap-y-3">
        <Field label={t('How the key is sent')}>
          {(id) => (
            <Select id={id} value={input.auth} onChange={(event) => change({ auth: event.target.value as ApiSourceInput['auth'], headerName: event.target.value === 'header' ? (input.headerName ?? 'X-API-Key') : null })}>
              <option value="bearer">{t('As a bearer token')}</option>
              <option value="header">{t('In its own header')}</option>
              <option value="none">{t('No key needed')}</option>
            </Select>
          )}
        </Field>
        {input.auth === 'header' ? <Field label={t('Name of the header')}>{(id) => <TextInput id={id} value={input.headerName ?? ''} onChange={(event) => change({ headerName: event.target.value.trim() || null })} />}</Field> : null}
        {input.auth !== 'none' ? (
          <Field label={t('Key')} hint={stored ? t('Stored securely. Enter a new one to replace it.') : t('Stored encrypted by the operating system. Never shown again.')}>
            {(id) => (
              <TextInput
                id={id}
                type="password"
                autoComplete="off"
                value={key}
                onChange={(event) => {
                  setKey(event.target.value);
                  setPreview(null);
                }}
              />
            )}
          </Field>
        ) : null}
      </div>
      <PagingFields paging={input.paging} onChange={(paging) => change({ paging })} />
      {preview && preview.lists.length > 1 ? (
        <Field label={t('Which list')} hint={t('The answer holds several.')}>
          {(id) => (
            <Select id={id} value={input.recordPath ?? preview.recordPath} onChange={(event) => change({ recordPath: event.target.value })}>
              {preview.lists.map((list) => (
                <option key={list.path} value={list.path}>
                  {list.path || t('the answer itself')} ({list.records})
                </option>
              ))}
            </Select>
          )}
        </Field>
      ) : null}
      {preview ? <Preview preview={preview} /> : null}
      {problem ? <Notice tone="block">{problem}</Notice> : null}
      <div className="flex items-center gap-3">
        <Button variant={preview?.complete ? 'secondary' : 'primary'} disabled={!ready} busy={busy === 'try'} onClick={tryIt}>
          {t('Try it')}
        </Button>
        <Button
          variant={preview?.complete ? 'primary' : 'secondary'}
          disabled={!ready || !preview?.complete}
          busy={busy === 'save'}
          onClick={save}
        >
          {source ? t('Save') : t('Connect')}
        </Button>
      </div>
    </div>
  );
}

export function ApiSourceDialog({ source, onClose }: { source: ApiSource | null; onClose: () => void }) {
  const t = useT();
  return (
    <Dialog open onClose={onClose} title={source ? t('Connection to {name}', { name: source.name }) : t('Connect a company system')} width={680}>
      <SourceForm source={source} onDone={onClose} />
    </Dialog>
  );
}

export function ConnectSystemButton() {
  const t = useT();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button icon={<PlugZap />} onClick={() => setOpen(true)}>
        {t('Connect a system')}
      </Button>
      {open ? <ApiSourceDialog source={null} onClose={() => setOpen(false)} /> : null}
    </>
  );
}
