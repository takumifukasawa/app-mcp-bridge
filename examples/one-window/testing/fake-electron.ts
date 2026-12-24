/**
 * The few parts of Electron the example uses, in one plain Node process: enough to type-check it
 * and to run it without Electron. Main and the page talk through the two emitters.
 */
import { EventEmitter } from 'node:events';

/** What a listener of `ipcMain` gets first. */
export type IpcMainEvent = { sender: WebContents };

export class WebContents extends EventEmitter {
  send(channel: string, ...args: unknown[]): void {
    queueMicrotask(() => ipcRenderer.emit(channel, {}, ...structuredClone(args)));
  }
}

export class BrowserWindow extends EventEmitter {
  readonly webContents = new WebContents();
  constructor(readonly options: { webPreferences?: { preload?: string } } = {}) {
    super();
    page.webContents = this.webContents;
  }
  isDestroyed(): boolean {
    return false;
  }
  async loadFile(_path: string): Promise<void> {
    this.webContents.emit('did-start-loading');
  }
}

/** The page's side of the connection: the last window created. */
const page: { webContents: WebContents | null } = { webContents: null };

class IpcMain extends EventEmitter {
  override on(channel: string, listener: (e: IpcMainEvent, ...args: unknown[]) => void): this {
    return super.on(channel, listener);
  }
}
export const ipcMain = new IpcMain();

class IpcRenderer extends EventEmitter {
  send(channel: string, ...args: unknown[]): void {
    const sender = page.webContents;
    queueMicrotask(() => ipcMain.emit(channel, { sender }, ...structuredClone(args)));
  }
}
export const ipcRenderer = new IpcRenderer();

export const contextBridge = {
  exposeInMainWorld(name: string, value: unknown): void {
    (globalThis as Record<string, unknown>)[name] = value;
  },
};

class App extends EventEmitter {
  readonly isPackaged = true;
  getVersion(): string {
    return '1.2.3';
  }
  async whenReady(): Promise<void> {}
}
export const app = new App();
