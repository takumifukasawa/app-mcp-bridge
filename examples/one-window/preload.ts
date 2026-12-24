// preload.ts: the window's line to main
import { contextBridge, ipcRenderer } from 'electron';
import type { ApiCall } from 'app-mcp-bridge/contract';
import type { ApiWindowControl } from 'app-mcp-bridge/window';

const control: ApiWindowControl = {
  onCall: (cb) => {
    const listener = (_e: unknown, call: ApiCall) => cb(call);
    ipcRenderer.on('api:call', listener);
    return () => ipcRenderer.off('api:call', listener);
  },
  reply: (reply) => ipcRenderer.send('api:reply', reply),
  ready: () => ipcRenderer.send('api:ready'),
};
contextBridge.exposeInMainWorld('appApi', control);
