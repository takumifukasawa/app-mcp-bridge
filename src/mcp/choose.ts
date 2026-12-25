/**
 * Which of several running apps the calls go to, when the client has to say (`McpApp.chooseTool`):
 * the `choose_app` tool and what a choice means for the connection. Once an app is chosen, no other
 * one is used until the client chooses again, not even when only one is left: the client has never
 * read that one and would write to it unseen.
 */
import { listApiInstances, socketAnswers, type ApiInstance } from '../host/discovery.js';
import type { Bridge } from './bridge.js';
import { closeRpc, connectInstance, type RpcClient } from './client.js';
import { chooseInstance, describeInstances, noInstanceMessage } from './instance.js';
import type { ChooseOutcome, McpApp, McpConnection } from './mcp-app.js';
import { createRpcError } from './rpc-error.js';
import { toolName, type ToolDef } from './tools.js';

const TOOL = 'choose_app';

/** A run of an app. The token too: a pid is reused, and a reopened endpoint is another run. */
type RunId = Pick<ApiInstance, 'pid' | 'token'>;

export type AppChoice = {
  chosen: RunId | null;
  /** Counts the choices: a request that began under an earlier one goes to no app. */
  epoch: number;
};

export const createAppChoice = (): AppChoice => ({ chosen: null, epoch: 0 });

const isRun = (a: RunId, b: RunId | undefined): boolean => a.pid === b?.pid && a.token === b.token;

export const chooseTool = (app: Pick<McpApp, 'displayName'>): Omit<ToolDef, 'method'> => ({
  name: TOOL,
  description:
    `${TOOL}: Choose which running ${app.displayName} app the calls go to. Needed only after a call was ` +
    'refused because several are running, or because the chosen one is gone; the refusal lists them. ' +
    'If it is not clear which one is meant, ask the user. ' +
    'What was read before the choice may be from another app: read again before writing.',
  inputSchema: {
    type: 'object',
    required: ['instance'],
    properties: {
      instance: { type: 'integer', description: 'The pid of the app, from the list.' },
    },
    additionalProperties: false,
  },
  annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
});

export const isChooseTool = (name: string): boolean => name === TOOL;

/** Throws when the app or its connection cannot have the tool. */
export function checkChooseTool(app: McpApp, conn: McpConnection): void {
  const clash = app.catalogue.find(
    (m) => isChooseTool(toolName(m.name)) && !app.notTools?.includes(m.name),
  );
  if (clash) throw new Error(`chooseTool: the method ${clash.name} already makes a tool ${TOOL}`);
  if (!conn.chooseApp) throw new Error('chooseTool: the connection has no chooseApp');
}

/** The `choose_app` call of a client. */
export async function callChooseTool(conn: McpConnection, args: unknown): Promise<ChooseOutcome> {
  const pid = (args as { instance?: unknown } | undefined)?.instance;
  if (!Number.isSafeInteger(pid) || (pid as number) <= 0)
    return { changed: false, code: 'invalid', text: '`instance` must be the pid of a running app' };
  return conn.chooseApp!(pid as number);
}

const howToChoose = `call the ${TOOL} tool with its pid as \`instance\``;

/** Several run and nothing says which one is meant. */
export const undecidedMessage = (b: Bridge, running: readonly ApiInstance[]): string =>
  `Several ${b.identity.displayName} apps are running and nothing says which one is meant. ` +
  `Choose one (ask the user if it is not clear): ${howToChoose}.\n${describeInstances(running)}`;

function lostMessage(b: Bridge, what: string, others: readonly ApiInstance[]): string {
  const head = `${what} No other app is used in its place until you choose again.`;
  return others.length === 0
    ? `${head} ${noInstanceMessage(b.identity)} Once it runs, ${howToChoose}.`
    : `${head} To choose, ${howToChoose}, then read the state again before writing. Running:\n${describeInstances(others)}`;
}

/** Connect to the chosen run and to nothing else. */
export async function connectToChosen(b: Bridge, chosen: RunId): Promise<RpcClient> {
  const running = listApiInstances(b.identity, b.dir);
  const inst = running.find((i) => isRun(chosen, i));
  if (!inst)
    throw createRpcError(
      'noInstance',
      lostMessage(
        b,
        `The chosen app (pid ${chosen.pid}) is gone: it quit, or it closed its endpoint and opened a new one.`,
        running,
      ),
    );
  try {
    return await connectInstance(inst, b.identity.helloMethod);
  } catch (e) {
    throw createRpcError(
      'noInstance',
      lostMessage(
        b,
        `The chosen app (pid ${chosen.pid}) does not answer (${(e as Error).message}).`,
        running.filter((i) => i !== inst),
      ),
    );
  }
}

export const epochOf = (b: Bridge): number => b.choice?.epoch ?? 0;

/** The refusal of a request that began before the present choice and never reached an app. */
export const notSentError = () =>
  createRpcError(
    'notSent',
    'Another app was chosen before this call was sent; it did not run. Call again if it is meant for the app chosen now.',
  );

/** The refusal of a call that was running when another app was chosen. */
export const cutOffError = (method: string) =>
  createRpcError(
    'connectionLost',
    `Another app was chosen while \`${method}\` was in flight. It may or may not have run in the app used before; it was not sent to the one chosen now.`,
  );

/** The app the calls go to without a choice, skipping those that do not answer; null: undecided. */
async function decidedInstance(b: Bridge): Promise<{ inst: ApiInstance; why: string } | null> {
  const used = b.client && !b.client.closed ? b.client.instance : undefined;
  let rest = listApiInstances(b.identity, b.dir);
  for (;;) {
    const choice = chooseInstance(b.identity, rest, { cwd: b.cwd });
    if (!choice.ok) return null;
    const inst = choice.instance;
    // a connection made before this app started stays where it is: the client may choose
    if (used) return isRun(used, inst) ? { inst, why: whyDecided(b, rest) } : null;
    if (await socketAnswers(inst.socket)) return { inst, why: whyDecided(b, rest) };
    rest = rest.filter((i) => i !== inst);
  }
}

const whyDecided = (b: Bridge, among: readonly ApiInstance[]): string =>
  among.length === 1 ? 'it is the only one running' : `its folder contains ${b.cwd}`;

const refused = (code: string, text: string): ChooseOutcome => ({ changed: false, code, text });

/**
 * Choose the app with `pid`, drop the connection to the one before and `connect`. Refused where the
 * app is decided without a choice; after a first choice it can always be changed.
 */
export async function chooseApp(
  b: Bridge,
  choice: AppChoice,
  pid: number,
  connect: () => Promise<unknown>,
): Promise<ChooseOutcome> {
  if (b.instance !== undefined) {
    const fixed = chooseInstance(b.identity, listApiInstances(b.identity, b.dir), b);
    return refused(
      'invalid',
      `Not needed: this server was started with --instance ${b.instance}. ` +
        (fixed.ok ? `Calls go to:\n${describeInstances([fixed.instance])}` : fixed.message),
    );
  }
  if (!choice.chosen) {
    const decided = await decidedInstance(b);
    if (decided && !choice.chosen)
      return refused(
        'invalid',
        `Not needed: calls go to this app, because ${decided.why}:\n${describeInstances([decided.inst])}`,
      );
  }
  const running = listApiInstances(b.identity, b.dir);
  if (running.length === 0) return refused('noInstance', noInstanceMessage(b.identity));
  const inst = running.find((i) => i.pid === pid);
  if (!inst)
    return refused(
      'noInstance',
      `No running app with pid ${pid}; nothing was changed. Running:\n${describeInstances(running)}`,
    );

  choice.chosen = { pid: inst.pid, token: inst.token };
  choice.epoch++;
  if (b.client) closeRpc(b.client);
  b.client = null;
  b.connecting = null;
  try {
    await connect();
  } catch (e) {
    return { changed: true, code: 'noInstance', text: (e as Error).message };
  }
  return {
    changed: true,
    text: `Calls now go to:\n${describeInstances([inst])}\nWhat you read before may be from another app: read its state before writing.`,
  };
}
