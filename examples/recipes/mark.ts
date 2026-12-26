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
