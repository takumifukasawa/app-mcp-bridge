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
