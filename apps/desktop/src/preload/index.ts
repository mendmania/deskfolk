import { contextBridge, ipcRenderer } from 'electron';
import { CHANNEL_CHANGED, CHANNEL_INVOKE, CHANNEL_NAVIGATE, NAVIGATION_SCREENS, type DeskfolkBridge } from '../shared/bridge';

/**
 * The entire surface exposed to the interface. No Electron or Node object is
 * passed through, and the two listeners hand over plain data only.
 */
const bridge: DeskfolkBridge = {
  invoke: (name, input) => ipcRenderer.invoke(CHANNEL_INVOKE, name, input),
  onChanged: (listener) => {
    const handler = (_event: unknown, topics: unknown) => {
      if (Array.isArray(topics)) listener(topics.filter((t): t is never => typeof t === 'string'));
    };
    ipcRenderer.on(CHANNEL_CHANGED, handler);
    return () => ipcRenderer.removeListener(CHANNEL_CHANGED, handler);
  },
  onNavigate: (listener) => {
    const handler = (_event: unknown, target: unknown) => {
      const { caseId, screen } = (typeof target === 'object' && target !== null ? target : {}) as { caseId?: unknown; screen?: unknown };
      listener({ caseId: typeof caseId === 'string' ? caseId : null, screen: NAVIGATION_SCREENS.find((known) => known === screen) });
    };
    ipcRenderer.on(CHANNEL_NAVIGATE, handler);
    return () => ipcRenderer.removeListener(CHANNEL_NAVIGATE, handler);
  },
  platform: process.platform === 'darwin' || process.platform === 'win32' ? process.platform : 'linux',
};

contextBridge.exposeInMainWorld('deskfolk', bridge);
