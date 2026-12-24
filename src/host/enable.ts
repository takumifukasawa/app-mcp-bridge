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

/** `dev` for unpackaged runs, `packaged` for the built app (discovery file, hello). */
export function apiMode(isPackaged: boolean): 'dev' | 'packaged' {
  return isPackaged ? 'packaged' : 'dev';
}
