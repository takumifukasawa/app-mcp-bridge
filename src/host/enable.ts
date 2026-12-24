/**
 * Whether main opens the endpoint:
 *
 * - the app's env variable (`env.endpoint`) = `1` or its command-line switch turns it on (also in
 *   the packaged app); `0` turns it off;
 * - otherwise on only in dev runs: unpackaged and with `ELECTRON_RENDERER_URL`, the dev server URL
 *   electron-vite sets. Test runs (built pages, or `env.testRun` = `1`) and the packaged app keep
 *   it off unless the test / the user asks.
 */
import type { ApiAppIdentity } from './identity.js';

type Env = Readonly<Record<string, string | undefined>>;

export function apiEndpointEnabled(
  app: Pick<ApiAppIdentity, 'env' | 'endpointSwitch'>,
  env: Env,
  argv: readonly string[],
  isPackaged: boolean,
): boolean {
  const flag = env[app.env.endpoint];
  if (flag === '0') return false;
  if (flag === '1' || argv.includes(app.endpointSwitch)) return true;
  if (isPackaged || env[app.env.testRun] === '1') return false;
  return !!env['ELECTRON_RENDERER_URL'];
}

/**
 * The rule for an app whose user turns the endpoint on in a setting (off until then):
 *
 * - `env.endpoint` = `0` keeps it off; `1` or the command-line switch turns it on;
 * - a test run (`env.testRun` = `1`) keeps it off unless it has a discovery directory of its own
 *   (`env.dir`), so that it does not show up among the user's instances;
 * - otherwise as the setting says, also in a dev run.
 */
export function apiEndpointEnabledBySetting(
  app: Pick<ApiAppIdentity, 'env' | 'endpointSwitch'>,
  env: Env,
  argv: readonly string[],
  setting: boolean,
): boolean {
  const flag = env[app.env.endpoint];
  if (flag === '0') return false;
  if (flag === '1' || argv.includes(app.endpointSwitch)) return true;
  if (env[app.env.testRun] === '1' && !env[app.env.dir]) return false;
  return setting;
}

/** `dev` for unpackaged runs, `packaged` for the built app (discovery file, hello). */
export function apiMode(isPackaged: boolean): 'dev' | 'packaged' {
  return isPackaged ? 'packaged' : 'dev';
}
