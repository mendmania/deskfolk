import type { Reminder, Task } from '@deskfolk/core/contracts';
import { BellPlus, Check, Plus, Repeat, X } from 'lucide-react';
import { useState } from 'react';
import { formatDateTime, formatLocal } from '../lib/format';
import { useLocale, useT } from '../lib/i18n';
import { useAction, useQuery } from '../lib/query';
import { useUi } from '../lib/store';
import { Button, TextInput } from '../ui/controls';
import { Empty, Notice, Pill, Section } from '../ui/feedback';
import { Page } from '../ui/page';

function ReminderRow({ reminder }: { reminder: Reminder }) {
  const t = useT();
  const { language } = useLocale();
  const { run } = useAction();
  const openCase = useUi((state) => state.openCase);
  return (
    <li className="flex items-start gap-3 border-b border-line py-2.5">
      <div className="w-36 shrink-0">
        <p className={`font-semibold ${reminder.status === 'due' ? 'text-attention' : ''}`}>{formatLocal(reminder.localIntent.local, language)}</p>
        {reminder.status === 'due' ? <Pill tone="attention">{t('Due now')}</Pill> : null}
        {reminder.recurrence ? (
          <span className="flex items-center gap-1 text-sm text-muted">
            <Repeat className="size-3" aria-hidden />
            {t('Repeats')}
          </span>
        ) : null}
      </div>
      <div className="min-w-0 flex-1">
        {reminder.caseId ? (
          <button type="button" onClick={() => openCase(reminder.caseId)} className="text-left font-medium hover:text-accent">
            {reminder.title}
          </button>
        ) : (
          <p className="font-medium">{reminder.title}</p>
        )}
        <p className="text-sm text-muted">{[reminder.clientName, reminder.localIntent.rule].filter(Boolean).join(', ')}</p>
      </div>
      <div className="flex shrink-0 gap-1">
        <Button size="sm" icon={<Check />} onClick={() => run('reminders.complete', { id: reminder.id })}>
          {t('Done')}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => run('reminders.snooze', { id: reminder.id, minutes: 24 * 60 }, t('Snoozed until tomorrow'))}>
          {t('Tomorrow')}
        </Button>
        <Button size="sm" variant="ghost" icon={<X />} onClick={() => run('reminders.cancel', { id: reminder.id })} aria-label={t('Cancel reminder')} />
      </div>
    </li>
  );
}

function TaskRow({ task }: { task: Task }) {
  const t = useT();
  const { language, timeZone } = useLocale();
  const { run } = useAction();
  const openCase = useUi((state) => state.openCase);
  return (
    <li className="flex items-start gap-2.5 border-b border-line py-2">
      {task.status === 'proposed' ? (
        <Pill tone="attention">{t('Suggested')}</Pill>
      ) : (
        <input type="checkbox" checked={false} onChange={() => run('tasks.setStatus', { id: task.id, status: 'done' })} aria-label={task.title} className="mt-1 accent-[var(--accent)]" />
      )}
      <div className="min-w-0 flex-1">
        <p className="font-medium">{task.title}</p>
        <p className="text-sm text-muted">
          {[task.assignee ? t('For {name}', { name: task.assignee }) : null, task.dueAt ? t('Due {when}', { when: formatDateTime(task.dueAt, language, timeZone) }) : null].filter(Boolean).join(', ')}
          {task.caseTitle ? (
            <button type="button" onClick={() => openCase(task.caseId)} className="ml-1 text-accent underline decoration-accent-line underline-offset-2">
              {task.caseTitle}
            </button>
          ) : null}
        </p>
        {task.dueNote ? <p className="text-sm text-attention">{task.dueNote}</p> : null}
      </div>
      {task.status === 'proposed' ? (
        <div className="flex shrink-0 gap-1">
          <Button size="sm" icon={<Check />} onClick={() => run('tasks.confirm', { id: task.id }, t('Task added'))}>
            {t('Add')}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => run('tasks.setStatus', { id: task.id, status: 'cancelled' })}>
            {t('Dismiss')}
          </Button>
        </div>
      ) : null}
    </li>
  );
}

export function Calendar() {
  const t = useT();
  const { run } = useAction();
  const openCapture = useUi((state) => state.openCapture);
  const reminders = useQuery('reminders.list', { status: ['scheduled', 'due'] }, ['reminders']);
  const tasks = useQuery('tasks.list', { status: ['open', 'proposed'] }, ['tasks']);
  const [title, setTitle] = useState('');
  const due = (reminders.data ?? []).filter((r) => r.status === 'due');
  const upcoming = (reminders.data ?? []).filter((r) => r.status === 'scheduled');
  return (
    <Page
      title={t('Calendar and reminders')}
      lead={t('Reminders, follow-ups and tasks. Times are kept by this computer’s clock, not by an AI.')}
      actions={
        <Button variant="primary" icon={<BellPlus />} onClick={() => openCapture({ text: t('Remind me to ') })}>
          {t('New reminder')}
        </Button>
      }
    >
      <div className="flex flex-col gap-7">
        <Notice tone="info">
          {t('Reminders run on this computer. If it is asleep or off when one is due, you will see it the moment Deskfolk is next open, once.')}
        </Notice>
        {due.length > 0 ? (
          <Section title={t('Due now')} count={due.length}>
            <ul>
              {due.map((reminder) => (
                <ReminderRow key={reminder.id} reminder={reminder} />
              ))}
            </ul>
          </Section>
        ) : null}
        <Section title={t('Coming up')} count={upcoming.length}>
          {upcoming.length === 0 ? <Empty title={t('No reminders scheduled')}>{t('Type “Remind me to call the supplier on Thursday at 10” in the box at the top.')}</Empty> : null}
          <ul>
            {upcoming.map((reminder) => (
              <ReminderRow key={reminder.id} reminder={reminder} />
            ))}
          </ul>
        </Section>
        <Section title={t('Tasks')} count={tasks.data?.length ?? 0}>
          <form
            className="mb-1 flex gap-2"
            onSubmit={async (event) => {
              event.preventDefault();
              if (!title.trim()) return;
              await run('tasks.add', { title });
              setTitle('');
            }}
          >
            <TextInput value={title} onChange={(event) => setTitle(event.target.value)} placeholder={t('Add a task')} aria-label={t('Add a task')} />
            <Button type="submit" icon={<Plus />} disabled={!title.trim()}>
              {t('Add')}
            </Button>
          </form>
          <ul>
            {(tasks.data ?? []).map((task) => (
              <TaskRow key={task.id} task={task} />
            ))}
          </ul>
        </Section>
      </div>
    </Page>
  );
}
