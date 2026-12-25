# Changelog

Status 0.x: any release may break compatibility.

## Unreleased

- `./contract`: the precondition of a write: `createApiRevisions`, `bumpApiRevision`, `apiSeq`,
  `apiSeqReason` and `createApiConflict`. The app counts revisions of what is open, and refuses a
  write that was meant for another document or an older state with the new error code `conflict`.
  The numbers of two instances started together differ, except by chance.
- `./contract`: `API_BASE_ERROR_CODES` and `ApiBaseErrorCode` have the new code `conflict`. A type or
  a `switch` of your own that has to name every code (such as `Record<ApiBaseErrorCode, string>`)
  needs it too; nothing else changes for an app that does not use it.
- `./contract`: `apiParamProblems` checks params against the method's schema and gives all problems
  with their places. `unsupportedParamKeywords` names the keywords of a schema it does not check.
- `./host`: `createApiRouter` with `checkParams: true` refuses wrong params with `invalid` before a
  handler gets them, and throws at the start when a schema has a keyword it cannot check. Without it
  nothing changes: only unknown names are refused.
- README: an example of a mark that shows the user when an AI app is at work, and a table of the error
  codes.
- `./mcp`: `McpApp.chooseTool` adds the tool `choose_app`: with several instances running, the AI
  client chooses the one its calls go to. When that one quits, calls are refused until the client
  chooses again. When it has not chosen and another instance takes the place of the one used, a call
  is refused once, so that it reads again. These refusals have the code `chooseApp`. Without
  `chooseTool` nothing changes.
- `./mcp`: `McpConnection` has two optional functions for it, `chooseApp` and `pin`; with
  `chooseTool` both are required.
- `./host`: an app can give its instance a `label` in `describe`; the list of instances shows it.

## 0.1.2

- `./host`: an endpoint that is turned on and off while the app runs, for example from a user
  setting: `createEndpointSwitch`, `setEndpointSwitch`, `closeEndpointSwitchSync`. A change tells
  whether the endpoint listens, why not, and which discovery file could not be removed.
- `./host`: `apiEndpointEnabledBySetting`, the enabling rule for an app with such a setting.
- `./host`: `removeApiLeftovers` cleans up after crashed instances without opening an endpoint.
- `closeOpenedEndpoint` called while the endpoint is still opening resolves only when nothing listens
  any more. Before, it resolved at once.
- `OpenedEndpoint` has `failure`: why the endpoint could not be opened.
- `--call` into a pipe whose reader closes early (`| head`) no longer fails now and then on macOS
  (`ENOTCONN`).

## 0.1.1

- A method with `resultKind: 'image'` can return `image: { data, mimeType }` inline, as JPEG or PNG
  (type `ApiImage` in `./contract`). `png` and `path` work as before. An MCP server of 0.1.0 does not
  know `image` and prints it as text, so update the server together with the app.

## 0.1.0

First version, moved out of an existing app.

- `./contract`: method declarations (`traits`, schemas), error codes, calls and replies, `afterSeq`
  helpers.
- `./host`: router with a refusal policy, window bridge, local endpoint with a token, discovery
  files, call log.
- `./window`: the registry of a window's handlers.
- `./mcp`: MCP server and command line over the app's socket, or over any `McpConnection`.
- Effects are `live`, `file` and `external`; an app adds its own.
- `projectRoot` and `worktreeRoot` in the discovery file are optional.
