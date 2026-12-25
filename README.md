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
| `app-mcp-bridge/contract` | anywhere (no Node, DOM)  | the types of a method and a call, error codes, revisions, param checks        |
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
  `additionalProperties: false`. It validates values only with `checkParams`
  ([below](#checking-params-against-the-schema)); without it each handler must. What a schema does
  not say, such as which files may be written, is always the handler's to check.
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
  (`env.dir`). A dev run does not turn it on. Pass `[]` instead of `process.argv` when no command
  line switch should turn it on.
- `removeApiLeftovers` removes the discovery file of a process that has ended, and of one that still
  runs when nothing accepts connections at the socket the file names. A busy app still accepts them.

### Writing only to what the client has seen

Between a read and a write of the AI, the user may open another document or edit this one. With
revisions, every answer carries a `seq`, a write sends the last one back, and the app refuses with
the error code `conflict` when it is not the present one.

```ts
// edit-methods.ts: part of METHODS in api.ts. The write asks for the seq of what the client has read
import type { ApiMethodSpec } from 'app-mcp-bridge/contract';

export const EDIT_METHODS: readonly ApiMethodSpec<'photo'>[] = [
  {
    name: 'exposure.get',
    target: 'photo',
    traits: { access: 'read' },
    summary: 'The exposure of the open photo, and the `seq` to send with the next write.',
    params: { type: 'object', properties: {}, additionalProperties: false },
    result: { type: 'object' },
  },
  {
    name: 'exposure.set',
    target: 'photo',
    traits: { access: 'write', undo: 'app', effects: [] },
    summary: 'Set the exposure in stops (-5 to 5). On `conflict`, read again before you retry.',
    params: {
      type: 'object',
      required: ['stops', 'seq'],
      properties: {
        stops: { type: 'number', minimum: -5, maximum: 5 },
        seq: { type: 'integer', description: 'The `seq` of the last answer you have read.' },
      },
      additionalProperties: false,
    },
    result: { type: 'object' },
  },
];
```

```ts
// edits.ts, in the window: an edit is only taken for the photo and the state the client has seen
import {
  apiSeq,
  apiSeqReason,
  bumpApiRevision,
  createApiConflict,
  createApiRevisions,
  type ApiSeqReason,
} from 'app-mcp-bridge/contract';
import { registerApiHandler, type ApiHandlerRegistry } from 'app-mcp-bridge/window';

const shown = { photo: 'a.jpg', layer: 'main' }; // stands for the app's own state
let stops = 0;

const revisions = createApiRevisions(['photo', 'layer'], shown); // from the outermost in

/** The app calls this after every change, the user's and the client's. */
export const changed = (): number => bumpApiRevision(revisions, shown);

/** The user opens another photo. */
export function openPhoto(photo: string): void {
  shown.photo = photo;
  changed();
}

/** What the AI is told, by reason. */
function textOf(why: ApiSeqReason<'photo' | 'layer'>): string {
  switch (why.reason) {
    case 'other':
      return `another ${why.key} is open`;
    case 'edited':
      return 'the photo has changed since you read it';
    case 'notThisRun':
      return 'this seq is not from this run of the app';
    case 'tooOld':
      return 'this seq is too old to tell what it was about';
  }
}

/** Handler of a read: the client gets the seq to send with its next write. */
export const getExposure = () => ({ ...shown, stops, seq: apiSeq(revisions) });

/** Handler of a write. */
export function setExposure(params: { stops: number; seq: number }) {
  const why = apiSeqReason(revisions, params.seq);
  if (why)
    throw createApiConflict(why, `${textOf(why)}; read it again before you edit`, { ...shown });
  stops = params.stops; // no `await` between the check and the change
  return { stops, seq: changed() };
}

export function registerEdits(registry: ApiHandlerRegistry): void {
  registerApiHandler(registry, 'exposure.get', getExposure);
  // the cast holds because the router has `checkParams: true`: other params never get here
  registerApiHandler(registry, 'exposure.set', (params) =>
    setExposure(params as { stops: number; seq: number }),
  );
}
```

In the main process, `checkParams` makes the router refuse a write without a `seq` or with a wrong
type before it reaches the handler, so that the handler can cast its params:

```ts
const router = createApiRouter<'photo'>({
  methods: METHODS,
  checkParams: true,
  policy,
  callWindow,
});
```

- `apiSeqReason` answers null for the present `seq`, else `{ reason }`: `other` (with `key`, the
  outermost key that differs), `edited` (the same subject, changed or opened again), `notThisRun`
  (from before the page was loaded, from another running app, or never given out) or `tooOld` (more
  than 200 changes of subject ago).
- The numbers start at a random place, so that two instances of the app do not share them. This is
  not a guarantee: if both start in the same tenth of a second, their numbers can overlap by chance
  (once in some 500,000 starts for every number given out), and a `seq` of the other one is then not
  `notThisRun`.
- The `data` of the error holds `reason`, `key` for `other` and the fields you add. Yours cannot
  replace these two. The present `seq` is not in it, and we advise against adding it: the AI could
  send the write again with that number without having read what has changed. Let the message ask it
  to read again.
- **Check and change in one go.** If the handler waits for something between `apiSeqReason` and the
  change, the user can switch in that time. Do the slow work first, then check, then change.
- A read that waits for an edit (`afterSeq`) can treat the reasons differently, for example go on
  after `edited` and refuse after `other`.

### Checking params against the schema

By default the router refuses only unknown names, and each handler checks its values. With
`checkParams: true`, `createApiRouter` checks the `params` of every call against the method's schema
and refuses a wrong one with `invalid` before a handler gets it. `data.path` is the place of the
first problem and `data.paramProblems` lists all of them, each with `path` and `message`; of more
than 100 it lists the first 100 and says that there are more.

A handler that has other reasons to refuse first, or limits that depend on what is open, calls
`apiParamProblems` itself:

```ts
// crop.ts, in the window: a handler that checks its params itself, beside its own rules
import { apiParamProblems, createApiError, type ApiMethodSpec } from 'app-mcp-bridge/contract';

export const CROP_SET: ApiMethodSpec<'photo'> = {
  name: 'crop.set',
  target: 'photo',
  traits: { access: 'write', undo: 'app', effects: [] },
  summary: 'Crop the open photo to a width in pixels. One undo step.',
  params: {
    type: 'object',
    required: ['width'],
    properties: { width: { type: 'integer', minimum: 1 } },
    additionalProperties: false,
  },
  result: { type: 'object' },
};

export const photo = { width: 4000, dragging: false }; // stands for the app's own state

export function setCrop(params: unknown) {
  if (photo.dragging) throw createApiError('busy', 'the user is dragging the crop'); // comes first
  const problems = apiParamProblems(CROP_SET, params);
  const { width } = (params ?? {}) as { width: number }; // a number only without problems
  if (problems.length === 0 && width > photo.width)
    problems.push({ path: ['width'], message: `width must be at most ${photo.width}, the photo` });
  if (problems[0])
    throw createApiError('invalid', problems[0].message, {
      path: problems[0].path,
      paramProblems: problems,
    });
  return { width };
}
```

- Checked: `type`, `enum`, `const`, `required`, `properties`, `additionalProperties`,
  `minProperties`, `items`, `minItems`, `maxItems`, `minLength`, `maxLength`, `minimum`, `maximum`,
  `exclusiveMinimum`, `exclusiveMaximum`, `oneOf` and `anyOf`.
- Notes that are not checked: `description`, `title`, `default`, `examples`, `format`, `$comment`.
- Any other keyword makes `createApiRouter` throw when `checkParams` is on, instead of being skipped
  in silence. `unsupportedParamKeywords` names them, for example in a test of your catalogue.
- A call without params is checked as `{}`; the handler gets what was sent. Results are not checked.
- The entries of a list with more than `maxItems` are not checked: the length is the only problem
  named.

### Showing the user that an AI app is connected

The package has no state for this; what the app already gets is enough. The answer of
`setEndpointSwitch` tells whether the endpoint listens, and every call goes through `dispatch`.

```ts
// mark.ts, in the main process: a mark that tells the user whether an AI app can connect or is at work
export type AiMark = 'off' | 'open' | 'active';

const ACTIVE_MS = 3000; // how long after a call the mark still says `active`

export function createAiMark(show: (mark: AiMark) => void) {
  let listening = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const rest = () => {
    clearTimeout(timer);
    timer = undefined;
    show(listening ? 'open' : 'off');
  };
  return {
    /** With `listening` of what `setEndpointSwitch` answers. */
    setListening: (on: boolean): void => {
      listening = on;
      if (!on || timer === undefined) rest();
    },
    /** At the start of every `dispatch`. */
    called: (): void => {
      if (!listening) return;
      if (timer === undefined) show('active');
      clearTimeout(timer);
      timer = setTimeout(rest, ACTIVE_MS);
    },
  };
}
```

```ts
const mark = createAiMark((m) => win?.webContents.send('ai-mark', m));

// in the options of the endpoint
dispatch: (method, params) => {
  mark.called();
  return routeApiCall(router, method, params);
},

// where the setting is applied
const { listening } = await setEndpointSwitch(endpoint, on);
mark.setListening(listening);
```

Do not count `hello`. An MCP client also causes one whenever it reads the list of tools, so the mark
would say that the AI is at work when nobody has asked it anything.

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

The MCP server is a process of its own. If the app runs with another discovery folder (`env.dir`,
here `FOTO_API_DIR`), the server needs the same variable, or it finds no instance: add
`"env": { "FOTO_API_DIR": "/path/to/folder" }` beside `args`, or `-e FOTO_API_DIR=/path/to/folder` to
the command below, before the `--`.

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
`instance`, the pid of one of them. These refusals have the code `chooseApp`; with no instance
running it is `noInstance`.

- The tool is always listed, but refused where there is nothing to choose: with `--instance`, when
  the folder tells the instances apart, and when only one runs. After a first choice it can always
  be changed.
- When the chosen instance quits, reads and writes are refused until the client chooses again, even
  if only one other is left. An instance that closed and reopened its endpoint counts as another one.
- Without a choice, the only instance that runs is used. When another one has taken its place, the
  calls that began before are refused once with `chooseApp`, so that the client reads again; the next
  ones go to the new instance.
- A call that is running when another instance is chosen ends with `connectionLost`. It is never sent
  to the instance chosen then. To know whether it ran, the client chooses the one before again and
  reads its state; the refusal says so.
- The choice belongs to the process of the MCP server. Conversations that share the process share the
  choice, so one can switch the instance under another, and only one of them gets the refusal of a
  changed instance. Use `chooseTool` in an app whose writes carry a `seq` that
  says what the client has read, and that refuses a write with an old one.
- A connection of your own needs `chooseApp` for this, and `pin` so that a request does not move to
  an instance chosen after it began (`McpConnection`). `createMcpServer` throws without them.

`describe` can return a `label`, a text shown in the list, for example the profile the app was
started with:

```ts
describe: () => ({ appVersion: version, apiVersion: API_VERSION, mode, label: `profile ${profile}` }),
```

It is written once, when the endpoint opens: do not put in a value that changes, such as the name of
the open file, nor the path of a folder.

### Error codes

A refused call has a stable code: `error.data.code` on the socket, `error <code>: ...` in the text the
AI gets. An app adds its own beside these.

From the app (`API_BASE_ERROR_CODES` in `./contract`):

| Code             | Meaning                                                                     | What to do next                                                 |
| ---------------- | --------------------------------------------------------------------------- | --------------------------------------------------------------- |
| `busy`           | the app cannot take the call now, or too many connections or calls are open | wait, then call again                                           |
| `invalid`        | unknown or wrong params; `data.path` says where                             | correct the params                                              |
| `conflict`       | what the client has read is no longer what is open                          | read again, then decide whether the write is still right        |
| `disabled`       | refused by the policy, or the endpoint is being turned off                  | do not repeat it; the user can change the setting               |
| `unknownMethod`  | the app has no such method, or no handler for it                            | list the tools again; the versions of app and server may differ |
| `timeout`        | the window did not answer in time; a write may still have run               | read the state before repeating a write                         |
| `unauthorized`   | no hello before the call, or a wrong token                                  | read the discovery file again and connect anew                  |
| `parse`          | a line that is not JSON, or is too long                                     | correct the client                                              |
| `invalidRequest` | not a JSON-RPC 2.0 request, or a batch                                      | correct the client                                              |
| `internal`       | a handler failed in an unexpected way                                       | read the state; it is a fault of the app                        |

Only from the MCP server (`./mcp`); an app does not answer with these:

| Code             | Meaning                                                                                                       | What to do next                                                    |
| ---------------- | ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| `noInstance`     | no instance to connect to; without `chooseTool` also: several run and none is singled out                     | start the app; for several, give `--instance`                      |
| `chooseApp`      | with `chooseTool`: several run, the chosen one is gone, or another took its place                             | call `choose_app` if the text asks for it, and read before writing |
| `notSent`        | the call was not sent; it did not run                                                                         | call again if it is meant for the instance used now                |
| `connectionLost` | the connection ended during a write, or another instance was chosen during a call; it may or may not have run | read the state before repeating it                                 |

## Development

```sh
npm install
npm run check       # format, lint, types, tests
npm run build       # dist/
npm run check:pack  # packs, installs in an empty project, runs the example over MCP
```

## License

MIT
