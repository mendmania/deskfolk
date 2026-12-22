import type { CaseDetail, Conflict, EvidenceRef, Fact } from '@deskfolk/core/contracts';
import { FileSpreadsheet, MessageSquareQuote, Scale } from 'lucide-react';
import { useState } from 'react';
import { useT } from '../../lib/i18n';
import { useAction } from '../../lib/query';
import { useUi } from '../../lib/store';
import { Button, TextInput } from '../../ui/controls';
import { Notice, Pill, Section, type Tone } from '../../ui/feedback';

const FACT_TONE: Record<Fact['status'], Tone> = { verified: 'ok', computed: 'accent', stated: 'neutral', missing: 'attention', conflict: 'block' };

function SourceLink({ evidence, caseId }: { evidence: EvidenceRef; caseId: string }) {
  const t = useT();
  const showEvidence = useUi((state) => state.showEvidence);
  const where = evidence.rowNo ? `${evidence.filename}, ${t('row {n}', { n: evidence.rowNo })}` : evidence.filename;
  return (
    <button
      type="button"
      onClick={() =>
        showEvidence({
          versionId: evidence.versionId,
          messageId: evidence.messageId,
          caseId,
          sheet: evidence.sheet,
          rowNo: evidence.rowNo,
          columnName: evidence.columnName,
          quote: evidence.quote,
          filename: evidence.filename,
        })
      }
      className="inline-flex max-w-full items-center gap-1 rounded-xs text-sm text-accent underline decoration-accent-line underline-offset-2 hover:decoration-accent"
      title={t('Open the source')}
    >
      {evidence.messageId ? <MessageSquareQuote className="size-3.5 shrink-0" aria-hidden /> : <FileSpreadsheet className="size-3.5 shrink-0" aria-hidden />}
      <span className="truncate">{where}</span>
      {!evidence.isCurrentVersion ? <Pill tone="attention">{t('older version')}</Pill> : null}
    </button>
  );
}

function ConflictResolver({ conflict }: { conflict: Conflict }) {
  const t = useT();
  const { run, busy } = useAction();
  const showEvidence = useUi((state) => state.showEvidence);
  const [choice, setChoice] = useState<number | null>(null);
  const [note, setNote] = useState('');
  return (
    <Notice tone="block" title={t('Two sources disagree on {what}', { what: conflict.label })}>
      <p className="mb-2">{t('Deskfolk will not pick one. Choose the value that applies; your decision is recorded on this case.')}</p>
      <div className="flex flex-col gap-1.5" role="radiogroup" aria-label={conflict.label}>
        {conflict.options.map((option, index) => (
          <label key={`${option.versionId}-${option.rowNo}`} className="flex items-center gap-2.5 rounded-sm border border-line-strong bg-surface px-2.5 py-2">
            <input type="radio" name={conflict.id} checked={choice === index} onChange={() => setChoice(index)} className="accent-[var(--accent)]" />
            <span className="font-semibold">{option.display}</span>
            <button
              type="button"
              className="ml-auto text-sm text-accent underline decoration-accent-line underline-offset-2"
              onClick={() => showEvidence({ versionId: option.versionId, messageId: null, caseId: conflict.caseId, sheet: option.sheet, rowNo: option.rowNo, columnName: option.columnName, quote: option.display, filename: option.filename })}
            >
              {option.filename}, {t('row {n}', { n: option.rowNo })}
            </button>
          </label>
        ))}
      </div>
      <div className="mt-2 flex items-center gap-2">
        <TextInput value={note} onChange={(event) => setNote(event.target.value)} placeholder={t('Why this one? (optional)')} aria-label={t('Reason')} className="h-8" />
        <Button
          variant="primary"
          size="sm"
          disabled={choice === null}
          busy={busy === 'cases.resolveConflict'}
          onClick={() => choice !== null && run('cases.resolveConflict', { conflictId: conflict.id, chosenIndex: choice, note: note || null }, t('Decision recorded'))}
        >
          {t('Use this value')}
        </Button>
      </div>
    </Notice>
  );
}

export function EvidencePanel({ detail }: { detail: CaseDetail }) {
  const t = useT();
  const open = detail.conflicts.filter((c) => c.status === 'open');
  const decided = detail.conflicts.filter((c) => c.status === 'resolved');
  if (detail.facts.length === 0 && open.length === 0) return null;
  const statusText: Record<Fact['status'], string> = {
    verified: t('From source'),
    computed: t('Calculated'),
    stated: t('Client said'),
    missing: t('Missing'),
    conflict: t('Conflict'),
  };
  return (
    <Section title={t('What we know')} count={detail.facts.length}>
      <div className="flex flex-col gap-3">
        {open.map((conflict) => (
          <ConflictResolver key={conflict.id} conflict={conflict} />
        ))}
        {detail.refusedSources.length > 0 ? (
          <Notice tone="attention" title={t('Some sources were not used')}>
            {t('These belong to a different client and were left out: {files}', { files: detail.refusedSources.join(', ') })}
          </Notice>
        ) : null}
        <table className="w-full border-collapse">
          <tbody>
            {detail.facts.map((fact) => (
              <tr key={fact.id} className="border-b border-line align-top last:border-0">
                <th scope="row" className="w-[34%] py-1.5 pr-3 text-left font-normal text-muted">
                  {fact.label}
                </th>
                <td className="py-1.5 pr-3">
                  <span className={`font-semibold ${fact.status === 'missing' ? 'text-attention' : fact.status === 'conflict' ? 'text-block' : 'text-ink'}`}>{fact.display}</span>
                  {fact.detail ? <p className="text-sm text-muted">{fact.detail}</p> : null}
                </td>
                <td className="w-[38%] py-1.5">
                  <div className="flex flex-col items-start gap-0.5">
                    <Pill tone={FACT_TONE[fact.status]}>{statusText[fact.status]}</Pill>
                    {fact.evidence.map((evidence) => (
                      <SourceLink key={evidence.id} evidence={evidence} caseId={detail.summary.id} />
                    ))}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {decided.map((conflict) => (
          <p key={conflict.id} className="flex items-center gap-1.5 text-sm text-muted">
            <Scale className="size-3.5" aria-hidden />
            {t('You decided {what}: {value}', { what: conflict.label, value: conflict.options[conflict.chosenIndex ?? 0]?.display ?? '' })}
            {conflict.note ? ` (${conflict.note})` : ''}
          </p>
        ))}
      </div>
    </Section>
  );
}
