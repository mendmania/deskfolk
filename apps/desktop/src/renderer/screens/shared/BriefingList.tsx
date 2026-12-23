import type { Briefing, BriefingItem } from '@deskfolk/core/contracts';
import { AlarmClock, CircleAlert, ClipboardCheck, FileClock, Hourglass, ListChecks, Mail, Reply, Scale, Send } from 'lucide-react';
import type { ReactNode } from 'react';
import { sectionTitle } from '../../lib/briefing-text';
import { useT } from '../../lib/i18n';
import { useUi } from '../../lib/store';

const ICONS: Record<BriefingItem['kind'], ReactNode> = {
  overdue: <CircleAlert className="text-block" />,
  'due-today': <AlarmClock className="text-attention" />,
  review: <ClipboardCheck className="text-attention" />,
  send: <Send className="text-accent" />,
  conflict: <Scale className="text-block" />,
  blocked: <CircleAlert className="text-attention" />,
  waiting: <Hourglass className="text-faint" />,
  'follow-up': <AlarmClock className="text-attention" />,
  task: <ListChecks className="text-accent" />,
  mail: <Mail className="text-accent" />,
  reply: <Reply className="text-attention" />,
  unfinished: <ListChecks className="text-faint" />,
  data: <FileClock className="text-attention" />,
};

/** Opens the place where an item is dealt with. */
export function openItem(item: BriefingItem): void {
  const ui = useUi.getState();
  if (item.caseId) ui.openCase(item.caseId);
  else if (item.mailId) ui.openMail(item.mailId);
  else if (item.chatId) ui.openChat(item.chatId);
  else if (item.documentId) ui.openDocument(item.documentId);
  else ui.go('calendar');
}

export function BriefingRow({ item }: { item: BriefingItem }) {
  return (
    <li>
      <button type="button" onClick={() => openItem(item)} className="group flex w-full items-start gap-2.5 border-b border-line px-1 py-2 text-left hover:bg-sunken">
        <span className="mt-0.5 shrink-0 [&>svg]:size-4" aria-hidden>
          {ICONS[item.kind]}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium group-hover:text-accent">{item.title}</span>
          {item.detail ? <span className="block truncate text-sm text-muted">{item.detail}</span> : null}
        </span>
      </button>
    </li>
  );
}

export function BriefingSections({ briefing, only }: { briefing: Briefing; only?: Briefing['sections'][number]['id'][] }) {
  const t = useT();
  const sections = briefing.sections.filter((section) => section.items.length > 0 && (!only || only.includes(section.id)));
  return (
    <div className="flex flex-col gap-4">
      {sections.map((section) => (
        <section key={section.id}>
          <h3 className="mb-0.5 flex items-center gap-2 text-sm font-semibold text-muted">
            {sectionTitle(t, section.id)}
            <span className="font-normal text-faint">{section.items.length}</span>
          </h3>
          <ul>
            {section.items.map((item, index) => (
              <BriefingRow key={`${item.kind}-${item.caseId ?? item.reminderId ?? item.taskId ?? item.mailId ?? item.chatId ?? item.documentId ?? index}-${index}`} item={item} />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
