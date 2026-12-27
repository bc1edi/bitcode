import type { WalletLink } from '../../core/walletLink.ts';

/** Runs one step at a time. A call made during a step asks for one more; a step can ask to be called later. */
export function createPump(link: WalletLink, step: () => Promise<void>) {
  let running = false;
  let again = false;
  let timer: unknown = null;

  async function run(): Promise<void> {
    if (running) {
      again = true;
      return;
    }
    running = true;
    link.cancel(timer);
    timer = null;
    try {
      do {
        again = false;
        await step();
      } while (again);
    } finally {
      running = false;
    }
  }

  return {
    run,
    runIn(ms: number): void {
      link.cancel(timer);
      timer = link.later(() => {
        timer = null;
        void run();
      }, ms);
    },
  };
}
