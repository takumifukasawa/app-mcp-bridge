# Releasing

The npm package is [`app-mcp-bridge`](https://www.npmjs.com/package/app-mcp-bridge). 0.1.0 was
published by hand. Later versions are staged by CI and go out only when a maintainer approves them.

## Steps

1. Raise `version` in `package.json` and `package-lock.json` (`npm version <version>
--no-git-tag-version`), add the version to `CHANGELOG.md`, commit, and push to `main`.
2. `.github/workflows/publish.yml` runs. If that push changed the version and npm does not have it,
   the workflow runs the checks and the build, then stages the version (`npm stage publish`). Nobody
   can install it yet. A push that leaves the version alone stages nothing. A version with a `-`
   (`0.2.0-beta.1`) gets the `next` tag, so `latest` does not move.
3. Approve it with a passkey, in one of two ways:
   - on npmjs.com: the package page, then the staged version;
   - in a terminal: `npm stage list app-mcp-bridge`, then `npm stage approve <stage-id>`.
4. Check that `npm view app-mcp-bridge dist-tags.latest` returns the new version. The registry can
   take a few minutes.
5. Add the published version to the compatibility test:
   `npm install -D --save-exact "bridge-<version>@npm:app-mcp-bridge@<version>"`, then one entry in
   `PUBLISHED` of `test/version-compat.test.ts`.

To withdraw a staged version, run `npm stage reject <stage-id>`. To stage the same version again,
reject it first, then run the workflow by hand (Actions, Publish, Run workflow).

A published version number can never be used again, even after unpublishing.

## Settings on npmjs.com

CI uses trusted publishing (OIDC), so GitHub holds no npm token. In the package's Settings:

- Trusted publishing: GitHub Actions, user `takumifukasawa`, repository `app-mcp-bridge`, workflow
  `publish.yml`. Leave the allowed actions at the default (`npm stage publish` only), so that CI
  cannot release anything without an approval.
- Publishing access: "Require two-factor authentication and disallow bypass 2fa tokens".

If the workflow file is renamed, create the npm setting again. `repository.url` in `package.json`
must match the GitHub repository.

## Without CI

Run `npm publish --auth-type=web` in an interactive terminal and confirm with the passkey. It fails
with `EOTP` in a shell that is not interactive.
