/**
 * What instances that crashed or were killed have left behind: discovery files (with a token in
 * them) and sockets. `openApiEndpoint` cleans up first; an app whose endpoint stays closed calls
 * this itself.
 */
import { pruneDeadSockets, pruneStaleApiInstances } from './discovery.js';
import type { ApiAppIdentity } from './identity.js';

/**
 * Best effort, never rejects. A running instance and this process are left alone.
 * `dir`: default the app's per-user discovery directory.
 */
export async function removeApiLeftovers(
  identity: ApiAppIdentity,
  o: { dir?: string; log?: (line: string) => void } = {},
): Promise<void> {
  const self = process.pid;
  try {
    const gone = await pruneStaleApiInstances(identity, o.dir, { self });
    const socks = pruneDeadSockets(identity, undefined, { self });
    if (gone.length + socks.length > 0)
      o.log?.(`[api] removed ${gone.length} stale instance(s), ${socks.length} stale socket(s)`);
  } catch (e) {
    o.log?.(`[api] stale instance cleanup failed: ${String(e)}`);
  }
}
