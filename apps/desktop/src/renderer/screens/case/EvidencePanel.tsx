import { PRODUCT_FACTS, byProduct, splitFactKey, type CaseDetail, type Conflict, type Fact } from '@deskfolk/core/contracts';
import { Scale } from 'lucide-react';
import { useState } from 'react';
import { useT } from '../../lib/i18n';
import { useAction } from '../../lib/query';
import { useUi } from '../../lib/store';
import { Button, TextInput } from '../../ui/controls';
import { Notice, Pill, Section, type Tone } from '../../ui/feedback';
import { ChangeProductsButton, QuoteProducts } from './QuoteProducts';
import { SourceLink } from './SourceLink';

const FACT_TONE: Record<Fact['status'], Tone> = { verified: 'ok', computed: 'accent', stated: 'neutral', missing: 'attention', conflict: 'block' };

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

export function EvidencePanel({ detail, missingFirst = false }: { detail: CaseDetail; missingFirst?: boolean }) {
  const t = useT();
  const open = detail.conflicts.filter((c) => c.status === 'open');
  const decided = detail.conflicts.filter((c) => c.status === 'resolved');
  // With several products the table shows these facts side by side; listing them again would bury the rest.
  const tabled = byProduct(detail.facts).length > 1 ? new Set<string>([...PRODUCT_FACTS, 'quote_total', 'first_shipment_total']) : new Set<string>();
  const untabled = detail.facts.filter((fact) => !tabled.has(splitFactKey(fact.key).key));
  const listed = missingFirst ? [...untabled.filter((fact) => fact.status === 'missing'), ...untabled.filter((fact) => fact.status !== 'missing')] : untabled;
  if (detail.facts.length === 0 && open.length === 0) return null;
  const statusText: Record<Fact['status'], string> = {
    verified: t('From source'),
    computed: t('Calculated'),
    stated: t('Client said'),
    missing: t('Missing'),
    conflict: t('Conflict'),
  };
  return (
    <Section title={t('What we know')} count={detail.facts.length} action={<ChangeProductsButton detail={detail} />}>
      <div className="flex flex-col gap-3">
        {open.map((conflict) => (
          <ConflictResolver key={conflict.id} conflict={conflict} />
        ))}
        {detail.refusedSources.length > 0 ? (
          <Notice tone="attention" title={t('Some sources were not used')}>
            {t('These belong to a different client and were left out: {files}', { files: detail.refusedSources.join(', ') })}
          </Notice>
        ) : null}
        <QuoteProducts detail={detail} />
        <table className="w-full border-collapse">
          <tbody>
            {listed.map((fact) => (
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
                    <Pill tone={FACT_TONE[fact.status]}>{fact.key.startsWith('colleague:') ? t('Confirmed by you') : statusText[fact.status]}</Pill>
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
