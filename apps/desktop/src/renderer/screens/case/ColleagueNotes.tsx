import type { CaseDetail, ColleagueNote } from '@deskfolk/core/contracts';
import { Check, Undo2, X } from 'lucide-react';
import { useState } from 'react';
import { formatDateTime } from '../../lib/format';
import { useLocale, useT } from '../../lib/i18n';
import { useAction } from '../../lib/query';
import { Button, Field, Select, TextArea } from '../../ui/controls';
import { Pill, Section } from '../../ui/feedback';

function Origin({ note }: { note: ColleagueNote }) {
  const t = useT();
  const { language, timeZone } = useLocale();
  return (
    <>
      <p className="flex flex-wrap items-center gap-x-2 text-sm text-muted">
        <span className="font-semibold text-ink">{note.author}</span>
        <span>{[note.chatName === note.author ? null : note.chatName, formatDateTime(note.saidAt, language, timeZone)].filter(Boolean).join(', ')}</span>
      </p>
      {note.question ? <p className="mt-0.5 text-sm break-words whitespace-pre-wrap text-muted">{t('You had written: {text}', { text: note.question })}</p> : null}
    </>
  );
}

/** Not used anywhere yet: the employee reads it, corrects it if needed, and decides. */
function OpenNote({ note, detail }: { note: ColleagueNote; detail: CaseDetail }) {
  const t = useT();
  const { language, timeZone } = useLocale();
  const { run, busy } = useAction();
  const [text, setText] = useState(note.text);
  const missing = detail.facts.filter((fact) => fact.status === 'missing');
  const [answers, setAnswers] = useState(note.suggestedAnswer ?? '');
  // What was missing can change while the note is open.
  const chosen = missing.some((fact) => fact.key === answers) ? answers : '';
  return (
    <li className="rounded-md border border-attention/40 bg-surface px-4 py-3">
      <Origin note={note} />
      <div className="mt-2 flex flex-col gap-2.5">
        <Field label={t('What the client may be told')} hint={note.relativeDay && text === note.text ? t('This was written on {when}. Write the date instead of a word like “tomorrow”.', { when: formatDateTime(note.saidAt, language, timeZone) }) : t('Correct it if needed. Your client will read it like this.')}>
          {(id) => <TextArea id={id} value={text} rows={Math.min(8, Math.max(2, text.split('\n').length))} onChange={(event) => setText(event.target.value)} />}
        </Field>
        {missing.length > 0 ? (
          <Field label={t('What does this answer?')}>
            {(id) => (
              <Select id={id} value={chosen} onChange={(event) => setAnswers(event.target.value)} className="h-9">
                <option value="">{t('Nothing that was missing')}</option>
                {missing.map((fact) => (
                  <option key={fact.id} value={fact.key}>
                    {fact.label}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" size="sm" icon={<Check />} disabled={!text.trim()} busy={busy === 'notes.confirm'} onClick={() => run('notes.confirm', { id: note.id, text: text.trim(), answers: chosen || null }, t('Your assistants use it in the reply'))}>
            {t('Use in the reply')}
          </Button>
          <Button variant="ghost" size="sm" icon={<X />} busy={busy === 'notes.dismiss'} onClick={() => run('notes.dismiss', { id: note.id }, t('Not used in this case'))}>
            {t('Do not use')}
          </Button>
        </div>
      </div>
    </li>
  );
}

function ConfirmedNote({ note }: { note: ColleagueNote }) {
  const t = useT();
  const { run, busy } = useAction();
  return (
    <li className="rounded-md border border-line bg-surface px-4 py-3">
      <Origin note={note} />
      <p className="mt-1.5 leading-relaxed break-words whitespace-pre-wrap">{note.text}</p>
      {note.original.trim() !== note.text.trim() ? <p className="mt-1 text-sm break-words whitespace-pre-wrap text-muted">{t('Written in Google Chat: {text}', { text: note.original })}</p> : null}
      <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-muted">
        <Pill tone="ok">{note.used ? t('In a reply you sent') : t('Confirmed by you')}</Pill>
        {note.answersLabel ? <span>{t('Answers: {what}', { what: note.answersLabel })}</span> : null}
        {note.used ? null : (
          <Button size="sm" variant="ghost" icon={<Undo2 />} busy={busy === 'notes.reopen'} onClick={() => run('notes.reopen', { id: note.id })}>
            {t('Take back')}
          </Button>
        )}
      </div>
    </li>
  );
}

/** What colleagues wrote in Google Chat about this case. */
export function ColleagueNotes({ detail }: { detail: CaseDetail }) {
  const t = useT();
  if (detail.colleagueNotes.length === 0) return null;
  return (
    <Section title={t('What colleagues said')} count={detail.colleagueNotes.length}>
      <ul className="flex flex-col gap-2.5">
        {detail.colleagueNotes.map((note) => (note.status === 'unconfirmed' ? <OpenNote key={note.id} note={note} detail={detail} /> : <ConfirmedNote key={note.id} note={note} />))}
      </ul>
    </Section>
  );
}
