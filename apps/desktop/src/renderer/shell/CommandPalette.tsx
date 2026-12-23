import type { SearchHit } from '@deskfolk/core/contracts';
import { CornerDownLeft, Search } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { call } from '../lib/api';
import { useT } from '../lib/i18n';
import { newWork } from '../lib/new-work';
import { useUi, type Screen } from '../lib/store';
import { closesBeside } from '../ui/overlay';

interface Command {
  id: string;
  label: string;
  hint: string;
  run: () => void;
}

/** Keyboard-first navigation and search. Opens with Cmd/Ctrl+K. */
export function CommandPalette() {
  const t = useT();
  const open = useUi((state) => state.paletteOpen);
  const setOpen = useUi((state) => state.setPalette);
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [index, setIndex] = useState(0);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setQuery('');
      setHits([]);
      setIndex(0);
    }
  }, [open]);

  useEffect(() => {
    if (!open || query.trim().length < 2) {
      setHits([]);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      call('search.query', { text: query })
        .then((result) => !cancelled && setHits(result))
        .catch(() => !cancelled && setHits([]));
    }, 120);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query, open]);

  const commands = useMemo<Command[]>(() => {
    const ui = useUi.getState();
    const go = (screen: Screen) => () => ui.go(screen);
    const all: Command[] = [
      { id: 'new', label: t('New work'), hint: t('Paste a message or say what you need'), run: newWork },
      { id: 'office', label: t('Switch to Office view'), hint: '', run: () => { ui.setView('office'); ui.go('home'); } },
      { id: 'queue', label: t('Switch to Queue view'), hint: '', run: () => { ui.setView('queue'); ui.go('home'); } },
      ...(ui.app?.settings.mailbox.readInbox || ui.app?.settings.mailbox.readChat ? [{ id: 'inbox', label: t('Go to Inbox'), hint: '', run: go('inbox') }] : []),
      { id: 'cases', label: t('Go to Cases'), hint: '', run: go('cases') },
      { id: 'approvals', label: t('Go to Approvals'), hint: '', run: go('approvals') },
      { id: 'clients', label: t('Go to Clients'), hint: '', run: go('clients') },
      { id: 'calendar', label: t('Go to Calendar and reminders'), hint: '', run: go('calendar') },
      { id: 'library', label: t('Go to Library'), hint: '', run: go('library') },
      { id: 'memory', label: t('Go to Memory'), hint: '', run: go('memory') },
      { id: 'assistants', label: t('Go to Assistants'), hint: '', run: go('assistants') },
      { id: 'automations', label: t('Go to Automations'), hint: '', run: go('automations') },
      { id: 'activity', label: t('Go to Activity'), hint: '', run: go('activity') },
      { id: 'settings', label: t('Go to Settings'), hint: '', run: go('settings') },
      { id: 'setup', label: t('Set up Deskfolk'), hint: t('What is connected and what is left'), run: go('setup') },
    ];
    const needle = query.trim().toLowerCase();
    return needle ? all.filter((c) => c.label.toLowerCase().includes(needle)) : all;
  }, [query, t]);

  if (!open) return null;

  const openHit = (hit: SearchHit) => {
    const ui = useUi.getState();
    if (hit.kind === 'client') ui.openClient(hit.refId);
    else if (hit.kind === 'case') ui.openCase(hit.refId);
    else if (hit.caseId) ui.openCase(hit.caseId);
    else if (hit.kind === 'document') ui.go('library');
    else if (hit.kind === 'memory') ui.go('memory');
    else ui.go('calendar');
  };
  const kindLabel: Record<SearchHit['kind'], string> = { case: t('Case'), client: t('Client'), document: t('Source'), memory: t('Memory'), message: t('Message'), task: t('Task') };
  const total = commands.length + hits.length;
  const choose = (position: number) => {
    const command = commands[position];
    if (command) command.run();
    else {
      const hit = hits[position - commands.length];
      if (hit) openHit(hit);
    }
    setOpen(false);
  };

  return (
    <div className="anim-fade fixed inset-0 z-[60] flex items-start justify-center bg-ink/30 pt-[12vh]" onMouseDown={closesBeside(() => setOpen(false))}>
      <div role="dialog" aria-modal="true" aria-label={t('Search and commands')} className="anim-rise w-[600px] max-w-[92vw] overflow-hidden rounded-lg border border-line-strong bg-surface shadow-pop">
        <div className="flex h-12 items-center gap-2.5 border-b border-line px-4">
          <Search className="size-4 text-faint" aria-hidden />
          <input
            ref={input}
            // Focused as it mounts, so the first keystroke after Cmd/Ctrl+K is never lost.
            autoFocus
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setIndex(0);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Escape') setOpen(false);
              else if (event.key === 'ArrowDown') {
                event.preventDefault();
                setIndex((i) => (total === 0 ? 0 : (i + 1) % total));
              } else if (event.key === 'ArrowUp') {
                event.preventDefault();
                setIndex((i) => (total === 0 ? 0 : (i - 1 + total) % total));
              } else if (event.key === 'Enter') {
                event.preventDefault();
                choose(index);
              }
            }}
            role="combobox"
            aria-expanded="true"
            aria-controls="palette-list"
            aria-label={t('Search and commands')}
            placeholder={t('Search cases, clients, sources and memory, or type a command')}
            className="h-full min-w-0 flex-1 bg-transparent text-lg outline-none placeholder:text-faint"
          />
        </div>
        <ul id="palette-list" role="listbox" className="scroll-area max-h-[52vh] py-1">
          {commands.map((command, position) => (
            <li key={command.id} role="option" aria-selected={index === position}>
              <button type="button" onMouseEnter={() => setIndex(position)} onClick={() => choose(position)} className={`flex w-full items-center gap-2 px-4 py-1.5 text-left ${index === position ? 'bg-accent-soft' : ''}`}>
                <span className="font-medium">{command.label}</span>
                <span className="min-w-0 flex-1 truncate text-sm text-muted">{command.hint}</span>
                {index === position ? <CornerDownLeft className="size-3.5 text-faint" aria-hidden /> : null}
              </button>
            </li>
          ))}
          {hits.map((hit, offset) => {
            const position = commands.length + offset;
            return (
              <li key={`${hit.kind}-${hit.refId}`} role="option" aria-selected={index === position}>
                <button type="button" onMouseEnter={() => setIndex(position)} onClick={() => choose(position)} className={`flex w-full items-start gap-2 px-4 py-1.5 text-left ${index === position ? 'bg-accent-soft' : ''}`}>
                  <span className="mt-0.5 w-16 shrink-0 text-xs font-semibold text-faint">{kindLabel[hit.kind]}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{hit.title}</span>
                    <span className="block truncate text-sm text-muted">{hit.snippet.replace(/[‹›]/g, '')}</span>
                  </span>
                </button>
              </li>
            );
          })}
          {total === 0 ? <li className="px-4 py-3 text-muted">{t('Nothing found.')}</li> : null}
        </ul>
      </div>
    </div>
  );
}
