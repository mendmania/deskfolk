import { CLAUDE_MODELS, type CaseDetail, type DraftVersion, type DraftWarning } from '@deskfolk/core/contracts';
import { BrainCircuit, ClipboardCopy, History, Languages, PenLine, RotateCcw, Scissors, Sparkles } from 'lucide-react';
import { useMemo, useState } from 'react';
import { diffWords } from '../../lib/diff';
import { formatDateTime } from '../../lib/format';
import { useLocale, useT } from '../../lib/i18n';
import { useAction } from '../../lib/query';
import { useUi } from '../../lib/store';
import { Button, IconButton, TextArea, TextInput } from '../../ui/controls';
import { Pill, Section } from '../../ui/feedback';
import { Dialog } from '../../ui/overlay';
import { useDraftEdit } from './useDraftEdit';
import { needsCheck } from './useReply';

function WarningList({ warnings, acknowledged, onToggle, canAcknowledge }: { warnings: DraftWarning[]; acknowledged: string[]; onToggle: (message: string) => void; canAcknowledge: boolean }) {
  const t = useT();
  if (warnings.length === 0) {
    return <p className="flex items-center gap-1.5 text-sm text-ok">{t('Every amount, date and promise in this draft is supported by the evidence.')}</p>;
  }
  return (
    <ul className="flex flex-col gap-1.5">
      {warnings.map((warning) => {
        return (
          <li key={warning.key} className={`rounded-sm border px-2.5 py-2 ${warning.severity === 'block' ? 'border-block/40 bg-block-soft' : 'border-attention/40 bg-attention-soft'}`}>
            <div className="flex items-start gap-2">
              <Pill tone={warning.severity === 'block' ? 'block' : 'attention'}>{warning.severity === 'block' ? t('Check') : t('Note')}</Pill>
              <div className="min-w-0 flex-1">
                <p>{warning.message}</p>
                {warning.excerpt ? <p className="mt-0.5 text-sm text-muted">“{warning.excerpt}”</p> : null}
              </div>
            </div>
            {needsCheck(warning) && canAcknowledge ? (
              <label className="mt-1.5 flex items-center gap-2 text-sm font-medium">
                <input type="checkbox" checked={acknowledged.includes(warning.key)} onChange={() => onToggle(warning.key)} className="accent-[var(--accent)]" />
                {t('I checked this myself and it is correct')}
              </label>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

function VersionHistory({ detail, open, onClose }: { detail: CaseDetail; open: boolean; onClose: () => void }) {
  const t = useT();
  const { language, timeZone } = useLocale();
  const { run } = useAction();
  const [selected, setSelected] = useState<DraftVersion | null>(null);
  const current = detail.drafts.find((d) => d.isCurrent) ?? null;
  const chosen = selected ?? detail.drafts[1] ?? detail.drafts[0] ?? null;
  const parts = useMemo(() => (chosen && current ? diffWords(chosen.body, current.body) : []), [chosen, current]);
  return (
    <Dialog open={open} onClose={onClose} title={t('Draft history')} width={860}>
      <div className="grid grid-cols-[220px_1fr] gap-4">
        <ul className="flex flex-col gap-1">
          {detail.drafts.map((version) => (
            <li key={version.id}>
              <button
                type="button"
                onClick={() => setSelected(version)}
                className={`w-full rounded-sm border px-2.5 py-2 text-left ${chosen?.id === version.id ? 'border-accent bg-accent-soft' : 'border-line hover:bg-sunken'}`}
              >
                <span className="flex items-center gap-1.5 font-semibold">
                  {t('Version {n}', { n: version.versionNo })}
                  {version.isCurrent ? <Pill tone="accent">{t('current')}</Pill> : null}
                </span>
                <span className="block text-sm text-muted">
                  {version.author === 'employee' ? t('Edited by you') : t('Written by Lule')}, {formatDateTime(version.createdAt, language, timeZone)}
                </span>
                {version.note ? <span className="block text-sm text-muted">{version.note}</span> : null}
              </button>
            </li>
          ))}
        </ul>
        <div>
          {chosen && current && chosen.id !== current.id ? (
            <>
              <p className="mb-2 text-sm text-muted">{t('Changes from version {a} to the current version {b}', { a: chosen.versionNo, b: current.versionNo })}</p>
              <div className="rounded-md border border-line bg-surface p-3 leading-relaxed whitespace-pre-wrap">
                {parts.map((part, index) =>
                  part.kind === 'same' ? (
                    <span key={index}>{part.text}</span>
                  ) : part.kind === 'added' ? (
                    <ins key={index} className="bg-ok-soft text-ok no-underline">
                      {part.text}
                    </ins>
                  ) : (
                    <del key={index} className="bg-block-soft text-block">
                      {part.text}
                    </del>
                  ),
                )}
              </div>
              <div className="mt-3">
                <Button
                  size="sm"
                  icon={<RotateCcw />}
                  onClick={async () => {
                    await run('cases.restoreDraft', { versionId: chosen.id }, t('Version restored as a new draft'));
                    onClose();
                  }}
                >
                  {t('Restore version {n}', { n: chosen.versionNo })}
                </Button>
              </div>
            </>
          ) : (
            <div className="rounded-md border border-line bg-surface p-3 leading-relaxed whitespace-pre-wrap">{current?.body}</div>
          )}
        </div>
      </div>
    </Dialog>
  );
}

/** Who gets the reply is part of what is approved. */
function Recipient({ detail }: { detail: CaseDetail }) {
  const t = useT();
  const { replyTo, chat } = detail;
  const name = replyTo?.name ?? detail.client?.name;
  if (!name) return null;
  return (
    <p className="text-sm text-muted">
      {chat ? t('To {name}, in Google Chat', { name }) : t('To {name}', { name })}
      {!chat && replyTo?.email && replyTo.email !== name ? <span className="ml-1.5 text-faint">{replyTo.email}</span> : null}
    </p>
  );
}

export function DraftPanel({ detail, acknowledged, onToggleAcknowledged }: { detail: CaseDetail; acknowledged: string[]; onToggleAcknowledged: (message: string) => void }) {
  const t = useT();
  const { run, busy } = useAction();
  const freeForm = useUi((state) => state.app !== null && state.app.runtime !== 'demo');
  const claude = useUi((state) => (state.app?.runtime === 'claude' ? state.app.settings.claude : null));
  const draft = useDraftEdit(detail);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [instruction, setInstruction] = useState('');
  const caseId = detail.summary.id;
  const working = detail.runs.some((r) => r.status === 'running' || r.status === 'queued' || r.status === 'waiting_for_input');
  const sideVersion = detail.drafts.find((d) => !d.isCurrent && d.author === 'assistant' && draft.current && d.versionNo > draft.current.versionNo);
  const pending = detail.approvals.some((a) => a.status === 'pending');
  const canApprove = pending || detail.summary.status === 'approved_for_copy';

  if (!draft.current) return null;
  const revise = (instructionInput: Parameters<typeof run<'cases.revise'>>[1]['instruction']) => run('cases.revise', { id: caseId, instruction: instructionInput });
  const rewrite = (level: 'strong' | 'top') => run('cases.prepareReply', { id: caseId, mode: 'recompose', level });
  const otherLanguage = draft.current.language === 'sq' ? 'en' : 'sq';

  return (
    <Section
      title={t('Draft reply')}
      action={
        <>
          <Pill>{t('Version {n}', { n: draft.current.versionNo })}</Pill>
          <Pill>{draft.current.language === 'sq' ? 'Shqip' : 'English'}</Pill>
          <Button size="sm" variant="ghost" icon={<History />} onClick={() => setHistoryOpen(true)}>
            {t('History')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-2.5">
        {sideVersion ? (
          <p className="rounded-sm border border-line bg-sunken px-2.5 py-1.5 text-sm">
            {t('Your assistant prepared version {n} while you were editing. Your text was kept; open History to compare.', { n: sideVersion.versionNo })}
          </p>
        ) : null}
        <Recipient detail={detail} />
        {/* A chat message is copied and sent without a subject. */}
        {detail.chat ? null : (
          <div className="flex items-center gap-1.5">
            <TextInput value={draft.subject} onChange={(event) => draft.change({ subject: event.target.value })} aria-label={t('Subject')} className="min-w-0 flex-1 font-semibold" />
            {detail.canCopy && !draft.dirty ? (
              <IconButton label={t('Copy the subject')} onClick={() => run('host.copyApproved', { caseId, part: 'subject' }, t('Subject copied'))}>
                <ClipboardCopy />
              </IconButton>
            ) : null}
          </div>
        )}
        <TextArea value={draft.body} onChange={(event) => draft.change({ body: event.target.value })} aria-label={t('Message')} rows={12} className="field-sizing-content min-h-[220px] text-[0.9375rem]" />
        <div className="flex flex-wrap items-center gap-1.5">
          {draft.dirty ? (
            <>
              <Button
                size="sm"
                icon={<PenLine />}
                busy={busy === 'cases.saveDraft'}
                onClick={async () => {
                  const saved = await run('cases.saveDraft', { id: caseId, subject: draft.subject, body: draft.body }, t('Saved as a new version'));
                  if (saved) draft.discard();
                }}
              >
                {t('Save changes')}
              </Button>
              <Button size="sm" variant="ghost" onClick={draft.discard}>
                {t('Discard changes')}
              </Button>
              <span className="text-sm text-muted">{canApprove ? t('Your changes are saved when you approve the reply.') : t('Unsaved changes')}</span>
            </>
          ) : (
            <>
              <Button size="sm" icon={<Scissors />} disabled={working} onClick={() => revise({ kind: 'shorten' })}>
                {t('Shorten')}
              </Button>
              <Button size="sm" icon={<Sparkles />} disabled={working} onClick={() => revise({ kind: 'clarify' })}>
                {t('Improve clarity')}
              </Button>
              <Button size="sm" disabled={working} onClick={() => revise({ kind: 'tone', tone: 'formal' })}>
                {t('More formal')}
              </Button>
              <Button size="sm" disabled={working} onClick={() => revise({ kind: 'tone', tone: 'warm' })}>
                {t('Warmer')}
              </Button>
              <Button size="sm" icon={<Languages />} disabled={working} onClick={() => revise({ kind: 'translate', language: otherLanguage })}>
                {otherLanguage === 'sq' ? t('Translate to Albanian') : t('Translate to English')}
              </Button>
              {claude?.strongerAllowed ? (
                <Button size="sm" icon={<BrainCircuit />} disabled={working} title={t('Writes the reply again from the facts with {model}. Your current text stays in History.', { model: CLAUDE_MODELS.strong.label })} onClick={() => rewrite('strong')}>
                  {t('Try a stronger model')}
                </Button>
              ) : null}
              {claude?.topAllowed ? (
                <Button size="sm" icon={<BrainCircuit />} disabled={working} title={t('Writes the reply again from the facts with {model}. Your current text stays in History.', { model: CLAUDE_MODELS.top.label })} onClick={() => rewrite('top')}>
                  {t('Try the most capable model')}
                </Button>
              ) : null}
            </>
          )}
        </div>
        {!draft.dirty && freeForm ? (
          <form
            className="flex items-center gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              if (instruction.trim()) void revise({ kind: 'custom', text: instruction.trim() }).then(() => setInstruction(''));
            }}
          >
            <TextInput
              value={instruction}
              onChange={(event) => setInstruction(event.target.value)}
              disabled={working}
              placeholder={t('Ask for a change in your own words')}
              aria-label={t('Revision instruction')}
              className="h-8"
            />
            <Button size="sm" type="submit" disabled={working || !instruction.trim()}>
              {t('Revise')}
            </Button>
          </form>
        ) : null}
        <WarningList warnings={draft.current.warnings} acknowledged={acknowledged} onToggle={onToggleAcknowledged} canAcknowledge={pending && !draft.dirty} />
      </div>
      <VersionHistory detail={detail} open={historyOpen} onClose={() => setHistoryOpen(false)} />
    </Section>
  );
}
