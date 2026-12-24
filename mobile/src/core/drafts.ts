import type { Core } from './core.ts';

const WRITE_DELAY_MS = 500;

/** The text typed in each chat and not sent yet, written a moment after it changes. */
export class Drafts {
  private core: Core;
  private timer: unknown = null;

  constructor(core: Core) {
    this.core = core;
  }

  set(chatId: string, text: string): void {
    const { linked, drafts } = this.core.data;
    if (!linked || (drafts[chatId] ?? '') === text) return;
    const next = { ...drafts };
    if (text) next[chatId] = text;
    else delete next[chatId];
    this.core.update({ drafts: next });
    this.timer ??= this.core.later(() => this.save(), WRITE_DELAY_MS);
  }

  /** Writes now what is still waiting. */
  flush(): void {
    if (this.timer !== null) this.save();
  }

  /** Drops a write that is waiting; save() makes it later. */
  hold(): void {
    this.core.cancel(this.timer);
    this.timer = null;
  }

  save(): void {
    this.hold();
    void this.core.store.write('drafts', this.core.data.drafts);
  }
}

export function parseDrafts(value: unknown): Record<string, string> {
  if (typeof value !== 'object' || value === null) return {};
  return Object.fromEntries(Object.entries(value).filter(([, text]) => typeof text === 'string' && text !== ''));
}
