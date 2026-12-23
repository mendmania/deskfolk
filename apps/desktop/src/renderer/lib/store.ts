import type { AppState, CaptureAnalysis, RoomId, Topic } from '@deskfolk/core/contracts';
import { create } from 'zustand';

export type Screen =
  | 'home'
  | 'inbox'
  | 'cases'
  | 'approvals'
  | 'clients'
  | 'calendar'
  | 'library'
  | 'memory'
  | 'assistants'
  | 'automations'
  | 'activity'
  | 'settings'
  | 'setup'
  | 'admin';

export type SettingsSection = 'profile' | 'ai' | 'email';

export interface Toast {
  id: number;
  tone: 'info' | 'ok' | 'error';
  text: string;
}

export interface EvidenceTarget {
  versionId: string | null;
  messageId: string | null;
  caseId: string | null;
  sheet: string | null;
  rowNo: number | null;
  columnName: string | null;
  quote: string;
  filename: string;
}

export interface DraftEdit {
  subject: string;
  body: string;
  /** The saved version this edit started from. */
  baseVersionId: string | null;
}

/** A text on its way to becoming work. */
export interface NewMessage {
  text: string;
  /** The client the employee chose. Undefined while Deskfolk's own suggestion stands, null for "not sure yet". */
  clientId: string | null | undefined;
  /** It was just pasted or passed on in one piece, so the button gets the focus. */
  arrived: boolean;
}

export const NO_MESSAGE: NewMessage = { text: '', clientId: undefined, arrived: false };

/** The window "New work". */
export interface Capture {
  open: boolean;
  message: NewMessage;
  /** What Deskfolk understood, when the employee has to confirm what should happen. */
  analysis: CaptureAnalysis | null;
  /** The employee said that a client wrote this, however short it is. */
  asMessage: boolean;
  /** What stood here when the next text arrived, so that nothing is lost. */
  earlier: string | null;
}

const NO_CAPTURE: Capture = { open: false, message: NO_MESSAGE, analysis: null, asMessage: false, earlier: null };

interface UiState {
  app: AppState | null;
  view: 'office' | 'queue';
  screen: Screen;
  caseId: string | null;
  /** Whether the selected case is shown in the side drawer (it is shown in place on the Cases screen). */
  caseDrawer: boolean;
  clientId: string | null;
  /** The e-mail open in the Inbox. */
  mailId: string | null;
  /** The Google Chat conversation open in the Inbox. */
  chatId: string | null;
  /** The source to show first in the Library. */
  documentId: string | null;
  /** The part of Settings to show first. */
  settingsSection: SettingsSection | null;
  room: RoomId | null;
  evidence: EvidenceTarget | null;
  /** The box on the first screen. Lives here so that its text survives switching views and screens. */
  message: NewMessage;
  capture: Capture;
  paletteOpen: boolean;
  caseFilter: 'attention' | 'open' | 'waiting' | 'closed';
  /** Unsaved draft text per case. Lives here so it survives switching views and screens. */
  draftEdits: Record<string, DraftEdit>;
  toasts: Toast[];
  /** Monotonic counters per topic; a query refetches when one it watches moves. */
  versions: Record<Topic, number>;

  setApp(app: AppState): void;
  setView(view: 'office' | 'queue'): void;
  go(screen: Screen): void;
  openCase(caseId: string | null): void;
  openClient(clientId: string | null): void;
  openMail(mailId: string): void;
  openChat(chatId: string): void;
  openDocument(documentId: string): void;
  openSettings(section: SettingsSection): void;
  selectRoom(room: RoomId | null): void;
  showEvidence(target: EvidenceTarget | null): void;
  setMessage(patch: Partial<NewMessage>): void;
  clearMessage(): void;
  openCapture(message?: Partial<NewMessage>, analysis?: CaptureAnalysis): void;
  changeCapture(patch: Partial<Capture>): void;
  closeCapture(): void;
  setPalette(open: boolean): void;
  setCaseFilter(filter: UiState['caseFilter']): void;
  setDraftEdit(caseId: string, edit: DraftEdit | null): void;
  toast(tone: Toast['tone'], text: string): void;
  dismissToast(id: number): void;
  bump(topics: Topic[]): void;
}

const TOPIC_LIST: Topic[] = ['workspace', 'cases', 'clients', 'documents', 'approvals', 'reminders', 'memory', 'tasks', 'runs', 'automations', 'activity', 'inbox'];
let toastId = 0;

export const useUi = create<UiState>((set, get) => ({
  app: null,
  view: 'office',
  screen: 'home',
  caseId: null,
  caseDrawer: false,
  clientId: null,
  mailId: null,
  chatId: null,
  documentId: null,
  settingsSection: null,
  room: null,
  evidence: null,
  message: NO_MESSAGE,
  capture: NO_CAPTURE,
  paletteOpen: false,
  caseFilter: 'attention',
  draftEdits: {},
  toasts: [],
  versions: Object.fromEntries(TOPIC_LIST.map((t) => [t, 0])) as Record<Topic, number>,

  setApp: (app) => set({ app }),
  // Only the presentation changes: selection, filters and unsaved edits stay exactly as they are.
  setView: (view) => set({ view }),
  // Moving to another screen keeps the selected case but closes its drawer.
  go: (screen) => set({ screen, caseDrawer: false, documentId: null, settingsSection: null }),
  openCase: (caseId) =>
    set((state) => {
      const screen = caseId && state.view === 'queue' ? 'cases' : state.screen;
      return { caseId, screen, caseDrawer: caseId !== null && screen !== 'cases' };
    }),
  openClient: (clientId) => set({ clientId, screen: 'clients', caseDrawer: false }),
  openMail: (mailId) => set({ mailId, chatId: null, screen: 'inbox', caseDrawer: false }),
  openChat: (chatId) => set({ chatId, mailId: null, screen: 'inbox', caseDrawer: false }),
  openDocument: (documentId) => set({ documentId, screen: 'library', caseDrawer: false }),
  openSettings: (settingsSection) => set({ settingsSection, screen: 'settings', caseDrawer: false }),
  selectRoom: (room) => set({ room }),
  showEvidence: (evidence) => set({ evidence }),
  setMessage: (patch) => set((state) => ({ message: { ...state.message, ...patch } })),
  clearMessage: () => set({ message: NO_MESSAGE }),
  openCapture: (message = {}, analysis) =>
    set(({ capture }) => {
      const next = { ...NO_MESSAGE, ...message };
      const written = capture.message.text;
      return { capture: { ...NO_CAPTURE, open: true, message: next, analysis: analysis ?? null, earlier: written.trim() && written !== next.text ? written : null } };
    }),
  changeCapture: (patch) => set(({ capture }) => ({ capture: { ...capture, ...patch } })),
  closeCapture: () => set({ capture: NO_CAPTURE }),
  setPalette: (paletteOpen) => set({ paletteOpen }),
  setCaseFilter: (caseFilter) => set({ caseFilter }),
  setDraftEdit: (caseId, edit) =>
    set((state) => {
      const next = { ...state.draftEdits };
      if (edit) next[caseId] = edit;
      else delete next[caseId];
      return { draftEdits: next };
    }),
  toast: (tone, text) => {
    const id = ++toastId;
    set((state) => ({ toasts: [...state.toasts.slice(-3), { id, tone, text }] }));
    window.setTimeout(() => get().dismissToast(id), tone === 'error' ? 9000 : 4500);
  },
  dismissToast: (id) => set((state) => ({ toasts: state.toasts.filter((t) => t.id !== id) })),
  bump: (topics) =>
    set((state) => {
      const versions = { ...state.versions };
      for (const topic of topics) versions[topic] = (versions[topic] ?? 0) + 1;
      return { versions };
    }),
}));
