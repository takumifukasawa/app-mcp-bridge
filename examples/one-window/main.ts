// main.ts: the Electron main process
import { app, BrowserWindow, ipcMain } from 'electron';
import { API_BASE_METHOD_EFFECTS, isApiReply } from 'app-mcp-bridge/contract';
import {
  apiEndpointEnabled,
  apiMethodPolicyFromEnv,
  apiMode,
  callWindowBridge,
  closeOpenedEndpoint,
  closeOpenedEndpointSync,
  createApiRouter,
  createWindowBridge,
  goneWindowBridge,
  helloOf,
  openApiEndpoint,
  readyWindowBridge,
  registerMainApiHandler,
  replyWindowBridge,
  routeApiCall,
} from 'app-mcp-bridge/host';
import { API_VERSION, IDENTITY, METHODS } from './api.js';

let win: BrowserWindow | null = null;

// the line to the window
const bridge = createWindowBridge<'photo'>({
  gone: { photo: 'noWindow' }, // the error code while the window is closed or reloading
  send: (_role, call) => {
    if (!win || win.isDestroyed()) return false;
    win.webContents.send('api:call', call);
    return true;
  },
});
ipcMain.on('api:ready', (e) => {
  if (e.sender === win?.webContents) readyWindowBridge(bridge, 'photo');
});
ipcMain.on('api:reply', (e, reply) => {
  if (e.sender === win?.webContents && isApiReply(reply)) replyWindowBridge(bridge, 'photo', reply);
});

// the methods; `routeApiCall(router, ...)` also works from inside the app, with the endpoint closed
const router = createApiRouter<'photo'>({
  methods: METHODS,
  policy: apiMethodPolicyFromEnv(IDENTITY, process.env, API_BASE_METHOD_EFFECTS),
  callWindow: (role, method, params, timeoutMs) =>
    callWindowBridge(bridge, role, method, params, timeoutMs),
});
registerMainApiHandler(router, 'app.info', () => ({ version: app.getVersion() }));

function createWindow(): void {
  win = new BrowserWindow({ webPreferences: { preload: `${import.meta.dirname}/preload.js` } });
  const gone = () => goneWindowBridge(bridge, 'photo');
  win.webContents.on('did-start-loading', gone); // a reload; the page says ready again
  win.webContents.on('render-process-gone', gone);
  win.on('closed', () => {
    win = null;
    gone();
  });
  void win.loadFile('index.html');
}

// let other processes in: off in the packaged app unless FOTO_API=1 or --foto-api asks for it
function openEndpoint(): void {
  const mode = apiMode(app.isPackaged);
  const version = app.getVersion();
  const opened = openApiEndpoint({
    identity: IDENTITY,
    hello: () => helloOf(router, { name: IDENTITY.id, version, mode, apiVersion: API_VERSION }),
    dispatch: (method, params) => routeApiCall(router, method, params),
    describe: () => ({ appVersion: version, apiVersion: API_VERSION, mode }),
    log: (line) => console.log(line),
  });
  app.on('will-quit', () => void closeOpenedEndpoint(opened));
  process.on('exit', () => closeOpenedEndpointSync(opened));
}

void app.whenReady().then(() => {
  createWindow();
  if (apiEndpointEnabled(IDENTITY, process.env, process.argv, app.isPackaged)) openEndpoint();
});
