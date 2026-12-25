# app-mcp-bridge

Lets an AI client such as Claude Desktop or Claude Code drive a desktop app that is already running.
The app declares its methods; the package opens a local, token-protected endpoint, routes each call
to the main process or to a window, and turns the same declarations into MCP tools.

It is written for Electron apps but does not depend on Electron: the app passes in its own IPC.

Status: 0.x. There is no compatibility promise yet: any release may change the API, the wire format
or the files on disk.

## How it fits together

```
AI client --stdio--> MCP server --local socket--> app: main process --IPC--> app: window
          (starts)   (./mcp)       + token        (./host)                   (./window)
```

| Import                    | Where it runs            | What it holds                                                                 |
| ------------------------- | ------------------------ | ----------------------------------------------------------------------------- |
| `app-mcp-bridge/contract` | anywhere (no Node, DOM)  | the types of a method and a call, error codes, `afterSeq` helpers             |
| `app-mcp-bridge/host`     | the app's main process   | router, window bridge, endpoint, discovery file, call log                     |
| `app-mcp-bridge/window`   | a window of the app      | the registry of the window's handlers                                         |
| `app-mcp-bridge/mcp`      | the MCP server's process | the command line, the MCP server, the client of the socket (uses the MCP SDK) |

- The router works without the endpoint, so the app can call its own methods with `routeApiCall`.
- The MCP server only needs an `McpConnection` (`hello`, `call`, `close`). An app that is reached
  another way, for example over HTTP, writes that object and calls `serveMcp`; it needs only
  `./contract` and `./mcp`.
- The MCP server never starts the app. With no app running it lists the tools and answers a call
  with how to start one.
- ESM only, Node 22 or later. TypeScript users of `./host` and `./mcp` need `@types/node`.

## What a method declares

`traits` is required, so that every method says what it does:

- `access`: `read` or `write`. After a dropped connection only a read is sent again.
- `undo` (writes): `app` (the app's normal undo), `own` (a separate history) or `none`.
- `effects`: `live` (changes what the app shows or plays at once), `file` (writes or exports files),
  `external` (sends data to an outside service or costs money).
- `dynamic`: what it does depends on the arguments; then declare the worst case.

The MCP annotations (`readOnlyHint`, `destructiveHint`, `openWorldHint`) come from these.

A method with `resultKind: 'image'` returns a picture beside its other fields: inline as
`image: { data, mimeType }` (base64, `image/jpeg` or `image/png`; type `ApiImage`), or as a PNG in
`png` (base64) or `path` (a file). The AI client gets it as an image and the other fields as JSON
text.

An app can add effects of its own: pass their names as the `Effect` type of its specs
(`ApiMethodSpec<Target, ApiBaseMethodEffect | 'spendsCredits'>`) and give `apiMethodPolicyFromEnv`
the whole list. A name outside that list is ignored there, so an effect that is left out cannot be
refused.

## Security model

What protects the app:

- **Local only.** The endpoint is a Unix socket (mode 0600) or a named pipe on Windows. It never
  opens a TCP port, so web pages and other machines cannot reach it.
- **A token per run.** A connection must send a random 256-bit token first. A wrong one closes the
  connection. The token is stored in the discovery file `~/.<app id>/instances/<pid>.json`
  (file 0600, folder 0700); on Windows it is under `%LOCALAPPDATA%` and relies on the permissions of
  that folder. The token is never logged.
- **Off by default in packaged apps.** `apiEndpointEnabled` is true in dev runs (unpackaged, with
  electron-vite's `ELECTRON_RENDERER_URL`) and otherwise only when the app's environment variable or
  switch asks. This holds only if the app checks it before `openApiEndpoint`, as the example does.
  An app with a user setting uses `apiEndpointEnabledBySetting` instead (see
  [below](#turning-it-on-and-off-from-a-setting)).
- **A refusal policy.** The app or the user (through an environment variable) can refuse methods by
  effect. A refused method never reaches its handler.
- **Limits.** 16 connections, 8 calls in flight per connection, 4 MiB per request, and 5 seconds and
  4 KiB for a connection that has not sent the token.

What it does not protect against:

- **Other programs of the same user.** They can read the discovery file and use the token.
- **What the AI decides to do.** Every client with the token can call every method the policy
  allows. There is no permission per client and no question to the user; the AI client may ask. Text
  the AI reads can mislead it, so do not offer a method whose misuse you cannot accept.
- **Bad arguments.** The router rejects unknown parameter names when the schema says
  `additionalProperties: false`. It does not validate values: each handler must.
- **Wrong declarations.** The policy and the annotations trust `traits`.

## Example: an app with one window

The files are in [`examples/one-window`](examples/one-window), where the tests type-check and run
them. Replace "foto" with the name of your app.

```ts
// api.ts: what the app is called and what it can do. Imported by all the other files.
import type { ApiMethodSpec } from 'app-mcp-bridge/contract';
import type { ApiAppIdentity } from 'app-mcp-bridge/host';

export const IDENTITY: ApiAppIdentity = {
  id: 'foto', // ~/.foto/instances/<pid>.json
  displayName: 'Foto',
  discoveryKind: 'foto-instance',
  socketPrefix: 'foto',
  helloMethod: 'foto.hello',
  env: {
    dir: 'FOTO_API_DIR',
    endpoint: 'FOTO_API',
    refuse: 'FOTO_API_REFUSE',
    testRun: 'FOTO_TEST',
  },
  endpointSwitch: '--foto-api',
  startCommand: 'open -a Foto --args --foto-api',
};

export const API_VERSION = 1;

export const METHODS: readonly ApiMethodSpec<'photo' | 'main'>[] = [
  {
    name: 'app.info',
    target: 'main', // answered by the main process
    traits: { access: 'read' },
    summary: 'The version of the app.',
    params: { type: 'object', properties: {}, additionalProperties: false },
    result: { type: 'object', properties: { version: { type: 'string' } } },
  },
  {
    name: 'exposure.set',
    target: 'photo', // answered by the window with this role
    traits: { access: 'write', undo: 'app', effects: [] },
    summary: 'Set the exposure of the open photo, in stops (-5 to 5). One undo step.',
    params: {
      type: 'object',
      required: ['stops'],
      properties: { stops: { type: 'number', minimum: -5, maximum: 5 } },
      additionalProperties: false,
    },
    result: { type: 'object', properties: { stops: { type: 'number' } } },
  },
];
```

```ts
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
```

```ts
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
```

```ts
// window.ts: the page
import { createApiError } from 'app-mcp-bridge/contract';
import {
  connectApiHandlerRegistry,
  createApiHandlerRegistry,
  registerApiHandler,
  type ApiWindowControl,
} from 'app-mcp-bridge/window';

const develop = { stops: 0 }; // stands for the app's own state and undo

const registry = createApiHandlerRegistry('photo');
registerApiHandler(registry, 'exposure.set', (params) => {
  // the schema is what a client is told; the handler checks the values itself
  const { stops } = (params ?? {}) as { stops?: unknown };
  if (typeof stops !== 'number' || !(Math.abs(stops) <= 5))
    throw createApiError('invalid', 'stops must be a number from -5 to 5', { path: ['stops'] });
  develop.stops = stops;
  return { stops: develop.stops };
});

// last: from here on main sends calls
connectApiHandlerRegistry(registry, (globalThis as { appApi?: ApiWindowControl }).appApi);
```

```ts
// mcp.ts: the MCP server, a separate process the AI client starts
import { runCli } from 'app-mcp-bridge/mcp';
import { IDENTITY, METHODS } from './api.js';

runCli({
  bin: 'foto-mcp',
  identity: IDENTITY,
  app: {
    serverName: 'foto',
    serverVersion: '1.0.0',
    displayName: IDENTITY.displayName,
    catalogue: METHODS,
    notTools: [IDENTITY.helloMethod],
  },
});
```

Bundle these with the app as usual. Electron runs the preload script of a sandboxed window as
CommonJS and does not let it load packages, so build that one to CommonJS with this package bundled
in. electron-vite leaves dependencies out of main and preload by default: add `app-mcp-bridge` to
`build.externalizeDeps.exclude` of the preload, and of main if the packaged app ships no
`node_modules`. If the main process cancels navigations in `will-navigate`,
also use `createNavigationTracker`: such a page counts as gone and does not say ready again.

Try it from a shell, with the app running and its endpoint open:

```sh
node mcp.js --instances
node mcp.js --call exposure.set '{"stops": 1.5}'
```

### Turning it on and off from a setting

An app that lets the user decide uses a switch instead of `openApiEndpoint`. `options` is what
`openApiEndpoint` takes; make one switch per process.

```ts
const endpoint = createEndpointSwitch(options);

// at the start and whenever the setting changes
async function applySetting(setting: boolean): Promise<void> {
  const on = apiEndpointEnabledBySetting(IDENTITY, process.env, process.argv, setting);
  const { listening, problem, leftFile } = await setEndpointSwitch(endpoint, on);
  // show `problem` (a text) beside the setting: why it is not listening although it is on
}

// files of crashed instances; opening the endpoint does this too, but the setting may be off
void removeApiLeftovers(IDENTITY);

app.on('will-quit', () => closeEndpointSwitchSync(endpoint));
process.on('exit', () => closeEndpointSwitchSync(endpoint));
```

- Changes run one after the other and the last one counts. Turning it on after a failure tries again.
- A call that arrives once it is turned off is refused with the error code `disabled`.
- `leftFile` is a discovery file that could not be removed. Listening has stopped all the same.
- `endpoint.settled` is the state after the last change, for example for a settings page that opens
  later.
- `apiEndpointEnabledBySetting`: the app's environment variable (`0` off, `1` on) and switch come
  before the setting. A test run follows the setting only with a discovery folder of its own
  (`env.dir`). A dev run does not turn it on.

### Claude Desktop

In `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "foto": {
      "command": "node",
      "args": ["/path/to/foto/mcp.js"]
    }
  }
}
```

### Claude Code

```sh
claude mcp add foto -- node /path/to/foto/mcp.js
```

### Several instances

With one instance running, the server uses it. With several, it picks the one whose `projectRoot` or
`worktreeRoot` contains the working directory of the server, if the app gives those in `describe`.
Otherwise it lists the instances and stops; choose one with `--instance <pid>` in `args`.

#### Letting the AI client choose

With `chooseTool: true` in the `app` of `runCli`, the server has one more tool, `choose_app`. A call
that is refused because several instances run lists them, and the client calls `choose_app` with
`instance`, the pid of one of them.

- The tool is always listed, but refused where there is nothing to choose: with `--instance`, when
  the folder tells the instances apart, and when only one runs. After a first choice it can always
  be changed.
- When the chosen instance quits, reads and writes are refused until the client chooses again, even
  if only one other is left. An instance that closed and reopened its endpoint counts as another one.
- A call that is running when another instance is chosen ends with `connectionLost`. It is never sent
  to the instance chosen then.
- The choice belongs to the process of the MCP server. Conversations that share the process share the
  choice, so one can switch the instance under another. Without a choice, the only instance that runs
  is used, also after another one quit. Use `chooseTool` in an app whose writes carry a `seq` that
  says what the client has read, and that refuses a write with an old one.
- A connection of your own needs `chooseApp` for this, and `pin` so that a request does not move to
  an instance chosen after it began (`McpConnection`).

`describe` can return a `label`, a text shown in the list. It is written once, when the endpoint
opens: do not put in a value that changes, such as the name of the open file, nor the path of a
folder.

## Development

```sh
npm install
npm run check       # format, lint, types, tests
npm run build       # dist/
npm run check:pack  # packs, installs in an empty project, runs the example over MCP
```

## License

MIT
