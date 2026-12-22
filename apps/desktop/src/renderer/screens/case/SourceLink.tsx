import type { EvidenceRef } from '@deskfolk/core/contracts';
import { FileSpreadsheet, MessageSquareQuote } from 'lucide-react';
import { useT } from '../../lib/i18n';
import { useUi } from '../../lib/store';
import { Pill } from '../../ui/feedback';

/** Opens the exact cell or message a value came from. */
export function SourceLink({ evidence, caseId }: { evidence: EvidenceRef; caseId: string }) {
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
