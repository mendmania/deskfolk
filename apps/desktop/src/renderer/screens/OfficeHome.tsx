import type { AssistantId, AssistantView, Briefing, RoomId } from '@deskfolk/core/contracts';
import { ASSISTANTS } from '@deskfolk/core/contracts';
import { ArrowLeft, Plus } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useT } from '../lib/i18n';
import { roleLabel, roomLabel } from '../lib/labels';
import { useReducedMotion } from '../lib/motion';
import { useQuery } from '../lib/query';
import { useUi, type Screen } from '../lib/store';
import { OfficeScene } from '../office';
import type { OfficeSceneState } from '../office/types';
import { Button } from '../ui/controls';
import { Empty, ErrorNote, Loading } from '../ui/feedback';
import { SetupStrip } from './Setup';
import { ClaudeWaiting } from './shared/ClaudeApp';
import { ExampleOffer } from './shared/Example';
import { AssistantRow } from './shared/AssistantRow';
import { greetingOf, headlineOf } from '../lib/briefing-text';
import { BriefingRow, BriefingSections } from './shared/BriefingList';

const ROOM_ORDER: RoomId[] = ['intake', 'research', 'writing', 'review', 'followup', 'operations'];
const ROOM_SCREEN: Record<RoomId, { screen: Screen; kinds: string[] }> = {
  intake: { screen: 'cases', kinds: ['mail', 'reply', 'due-today', 'unfinished'] },
  research: { screen: 'library', kinds: ['conflict', 'data'] },
  writing: { screen: 'cases', kinds: [] },
  review: { screen: 'approvals', kinds: ['review', 'send'] },
  followup: { screen: 'calendar', kinds: ['follow-up', 'overdue', 'waiting'] },
  operations: { screen: 'calendar', kinds: ['task', 'blocked'] },
};

/** Marks an assistant as "just finished" for a few seconds after its work really ended. */
function useJustFinished(assistants: AssistantView[] | undefined): Set<AssistantId> {
  const previous = useRef(new Map<AssistantId, string>());
  const [finished, setFinished] = useState<Set<AssistantId>>(new Set());
  useEffect(() => {
    if (!assistants) return;
    const timers: number[] = [];
    for (const assistant of assistants) {
      const before = previous.current.get(assistant.id);
      if (before === 'working' && assistant.activity === 'idle') {
        setFinished((set) => new Set(set).add(assistant.id));
        timers.push(
          window.setTimeout(() => {
            setFinished((set) => {
              const next = new Set(set);
              next.delete(assistant.id);
              return next;
            });
          }, 6000),
        );
      }
      previous.current.set(assistant.id, assistant.activity);
    }
    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, [assistants]);
  return finished;
}

function RoomPanel({ room, briefing, assistants, onBack }: { room: RoomId; briefing: Briefing; assistants: AssistantView[]; onBack: () => void }) {
  const t = useT();
  const go = useUi((state) => state.go);
  const openCapture = useUi((state) => state.openCapture);
  const readsInbox = useUi((state) => Boolean(state.app?.settings.mailbox.readInbox || state.app?.settings.mailbox.readChat));
  const config = room === 'intake' && readsInbox ? { ...ROOM_SCREEN.intake, screen: 'inbox' as const } : ROOM_SCREEN[room];
  const items = briefing.sections.flatMap((section) => section.items).filter((item) => config.kinds.includes(item.kind));
  const residents = assistants.filter((assistant) => assistant.room === room);
  const screenName: Record<string, string> = { approvals: t('Open Approvals'), calendar: t('Open Calendar'), library: t('Open Library'), cases: t('Open Cases'), inbox: t('Open Inbox') };
  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex h-11 shrink-0 items-center gap-2 border-b border-line px-3">
        <button type="button" onClick={onBack} aria-label={t('Back to today')} className="text-muted hover:text-ink">
          <ArrowLeft className="size-4" />
        </button>
        <h2 className="pixel text-lg">{roomLabel(t, room)}</h2>
      </header>
      <div className="scroll-area min-h-0 flex-1 px-3 py-3">
        {residents.map((assistant) => (
          <AssistantRow key={assistant.id} view={assistant} onSelect={() => go('assistants')} />
        ))}
        <div className="mt-3">
          {items.length === 0 ? (
            <p className="px-1 text-muted">{t('Nothing here needs you.')}</p>
          ) : (
            <ul>
              {items.map((item, index) => (
                <BriefingRow key={`${item.kind}-${index}`} item={item} />
              ))}
            </ul>
          )}
        </div>
      </div>
      <footer className="flex shrink-0 gap-2 border-t border-line px-3 py-2.5">
        {room === 'intake' ? (
          <Button variant="primary" size="sm" icon={<Plus />} onClick={() => openCapture()}>
            {t('New work')}
          </Button>
        ) : null}
        <Button size="sm" onClick={() => go(config.screen)}>
          {screenName[config.screen]}
        </Button>
      </footer>
    </div>
  );
}

export function OfficeHome() {
  const t = useT();
  const app = useUi((state) => state.app);
  const room = useUi((state) => state.room);
  const selectRoom = useUi((state) => state.selectRoom);
  const go = useUi((state) => state.go);
  const reducedMotion = useReducedMotion();
  const snapshot = useQuery('office.snapshot', {}, ['runs', 'approvals', 'reminders', 'cases', 'tasks', 'inbox', 'workspace', 'documents']);
  const briefing = useQuery('briefing.daily', {}, ['cases', 'approvals', 'reminders', 'tasks', 'workspace', 'inbox', 'documents']);
  const finished = useJustFinished(snapshot.data?.assistants);

  const scene = useMemo<OfficeSceneState | null>(() => {
    if (!app || !snapshot.data) return null;
    const signals = new Map(snapshot.data.rooms.map((signal) => [signal.room, signal]));
    return {
      owner: { name: app.profile.employee.displayName, avatar: app.profile.employee.avatar, room: room ?? 'review' },
      assistants: snapshot.data.assistants
        .filter((assistant) => app.role.assistants.includes(assistant.id))
        .map((assistant) => ({
          id: assistant.id,
          name: ASSISTANTS[assistant.id].name,
          role: roleLabel(t, assistant.id),
          room: assistant.room,
          activity: assistant.activity,
          step: assistant.activity === 'idle' ? null : assistant.step,
          justFinished: finished.has(assistant.id),
        })),
      rooms: ROOM_ORDER.map((id) => {
        const signal = signals.get(id);
        return { id, label: roomLabel(t, id), attention: signal?.attention ?? 0, badge: signal?.label ?? null };
      }),
      accent: app.profile.brand.accent,
      partOfDay: briefing.data?.partOfDay ?? 'morning',
      selectedRoom: room,
      reducedMotion,
    };
  }, [app, snapshot.data, briefing.data?.partOfDay, room, reducedMotion, finished, t]);

  if (snapshot.error && !snapshot.data) return <div className="p-6"><ErrorNote message={snapshot.error} onRetry={snapshot.refetch} /></div>;
  if (!scene || !briefing.data || !snapshot.data) return <div className="p-6"><Loading label={t('Opening your office')} /></div>;

  return (
    <div className="flex h-full min-h-0">
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="min-h-0 flex-1 bg-sunken">
          <OfficeScene state={scene} onSelectRoom={(id) => selectRoom(id)} onSelectAssistant={() => go('assistants')} className="h-full w-full" />
        </div>
        <div className="grid shrink-0 grid-cols-3 gap-x-2 border-t border-line bg-surface px-3 py-1.5">
          {snapshot.data.assistants
            .filter((assistant) => app?.role.assistants.includes(assistant.id))
            .map((assistant) => (
              <AssistantRow key={assistant.id} view={assistant} onSelect={() => selectRoom(assistant.room)} />
            ))}
        </div>
      </div>
      <aside className="flex w-[322px] shrink-0 flex-col border-l border-line bg-surface">
        {room ? (
          <RoomPanel room={room} briefing={briefing.data} assistants={snapshot.data.assistants} onBack={() => selectRoom(null)} />
        ) : (
          <div className="scroll-area min-h-0 flex-1 px-4 py-4">
            <h1 className="text-xl font-semibold">{greetingOf(t, briefing.data)}</h1>
            <p className="mt-1 mb-4 leading-relaxed text-muted">{headlineOf(t, briefing.data, snapshot.data.waitingForClaude).join(' ')}</p>
            <ClaudeWaiting n={snapshot.data.waitingForClaude} />
            <SetupStrip />
            {briefing.data.total === 0 && briefing.data.sections.every((s) => s.items.length === 0) ? (
              snapshot.data.waitingForClaude > 0 ? null : <Empty title={t('A clear desk')} action={<ExampleOffer />}>{t('Paste a client message in the box above and your assistants will prepare a reply for you to review.')}</Empty>
            ) : (
              <BriefingSections briefing={briefing.data} />
            )}
          </div>
        )}
      </aside>
    </div>
  );
}
