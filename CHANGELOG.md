# Changelog

Status 0.x: any release may break compatibility.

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
