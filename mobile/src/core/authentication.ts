export type Prompt = {
  authenticate(): Promise<boolean>;
  /** Closes what the native side still holds open, also when nothing answers. */
  cancel(): Promise<void>;
};

/** Sooner than a person can answer. */
const LEFTOVER_MS = 500;

/**
 * Android can recreate the activity while it asks for the PIN. expo-local-authentication then never
 * answers, and refuses every later request until the open one is cancelled. The dialog of the lost
 * request can stay on screen, and how it ends then answers the next request as soon as it is made.
 */
export function createAuthentication(prompt: Prompt, now: () => number) {
  /** Set while a request is open. Settles it as refused: a later answer to it counts for nothing. */
  let giveUp: (() => void) | null = null;
  let hasLostRequest = false;

  function abandon(): void {
    if (!giveUp) return;
    hasLostRequest = true;
    giveUp();
    giveUp = null;
  }

  async function ask(isGivenUp: () => boolean): Promise<boolean> {
    await prompt.cancel().catch(() => undefined);
    if (isGivenUp()) return false;
    const mayBeLeftover = hasLostRequest;
    hasLostRequest = false;
    const askedAt = now();
    const answer = await prompt.authenticate().catch(() => false);
    if (isGivenUp()) return false;
    return mayBeLeftover && now() - askedAt < LEFTOVER_MS ? ask(isGivenUp) : answer;
  }

  return {
    authenticate(): Promise<boolean> {
      abandon();
      return new Promise((resolve) => {
        let isGivenUp = false;
        const refuse = () => {
          isGivenUp = true;
          resolve(false);
        };
        giveUp = refuse;
        void ask(() => isGivenUp).then((answer) => {
          if (giveUp === refuse) giveUp = null;
          resolve(answer);
        });
      });
    },
    cancel(): void {
      abandon();
      void prompt.cancel().catch(() => undefined);
    },
  };
}
