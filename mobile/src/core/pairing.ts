import type { Core } from './core.ts';
import { actionFor } from './errors.ts';
import { parseQr } from './qr.ts';
import type { PairingView, Result } from './types.ts';
import type { LinkFailure } from '../../modules/bitcode-link/src/BitcodeLink.types.ts';

const DEVICE_NAME_LENGTH = 64;
const UNREACHABLE_POLL_MS = 2000;

export class Pairing {
  private core: Core;
  private linked: () => Promise<void>;
  private erase: () => Promise<Result>;
  /** Grows when a flow starts or is cancelled, so that the previous one stops. */
  private flow = 0;
  private timer: unknown = null;

  constructor(core: Core, linked: () => Promise<void>, erase: () => Promise<Result>) {
    this.core = core;
    this.linked = linked;
    this.erase = erase;
  }

  async start(qrText: string): Promise<void> {
    const step = this.core.data.pairing.step;
    if (this.core.data.linked || step === 'requesting' || step === 'confirm') return;
    const parsed = parseQr(qrText);
    if (!parsed.ok) return this.show({ step: 'failed', reason: parsed.reason, failure: null });
    const flow = ++this.flow;
    this.show({ step: 'requesting' });
    const { link, deviceName } = this.core.platform;
    try {
      // The deletion of the previous link would take the new one with it.
      await this.core.erasing.catch(() => undefined);
      if (flow !== this.flow) return;
      if (this.core.data.eraseIncomplete && !(await this.erase()).ok) {
        const failure = { code: 'ERASE_INCOMPLETE', retryAfterMs: null };
        if (flow === this.flow) this.show({ step: 'failed', reason: 'error', failure });
        return;
      }
      if (flow !== this.flow) return;
      const started = await link.beginPairing({ ...parsed.link, deviceName: deviceName.slice(0, DEVICE_NAME_LENGTH) });
      if (flow !== this.flow) return;
      if (!started.ok) return await this.failure(flow, started);
      const { verificationNumber, expiresInMs, pollAfterMs } = started.pairing;
      const expiresAt = this.core.platform.now() + expiresInMs;
      this.show({ step: 'confirm', verificationNumber, expiresAt });
      this.schedule(flow, expiresAt, pollAfterMs);
    } catch {
      if (flow === this.flow) this.show({ step: 'failed', reason: 'error', failure: null });
    }
  }

  async cancel(): Promise<void> {
    const { step } = this.core.data.pairing;
    // Once approved the phone is linked: it is unlinked from the settings, not cancelled.
    if (step === 'done') return;
    this.flow += 1;
    this.core.cancel(this.timer);
    this.show({ step: 'idle' });
    await this.core.platform.link.cancelPairing().catch(() => undefined);
    if (step === 'requesting' || step === 'confirm') await this.discard();
  }

  /**
   * The approval can reach the native side while the user cancels: that link is deleted. If it cannot
   * be, the app shows the phone as linked, which it is.
   */
  private discard(): Promise<void> {
    const { link } = this.core.platform;
    const run = this.core.erasing
      .catch(() => undefined)
      .then(async () => {
        const { linked, pairing } = this.core.data;
        if (linked || pairing.step !== 'idle' || !(await link.getLink())) return;
        const outcome = await this.core.wipe();
        if (outcome === 'link_kept') return this.linked();
        this.core.update({ eraseIncomplete: outcome === 'data_left' });
        await this.core.saveSettings();
      });
    this.core.erasing = run;
    return run;
  }

  private show(pairing: PairingView): void {
    this.core.update({ pairing });
  }

  private schedule(flow: number, expiresAt: number, delay: number): void {
    this.timer = this.core.later(() => void this.poll(flow, expiresAt), delay);
  }

  private async poll(flow: number, expiresAt: number): Promise<void> {
    const status = await this.core.platform.link.pairingStatus().catch(() => null);
    if (flow !== this.flow) {
      if (status?.ok && status.pairing.state === 'approved') await this.discard();
      return;
    }
    if (status?.ok) {
      const { pairing } = status;
      if (pairing.state === 'approved') return this.finish();
      if (pairing.state === 'waiting') return this.schedule(flow, expiresAt, pairing.pollAfterMs);
      return this.end(pairing.state);
    }
    const action = status ? actionFor(status.code, status.status) : 'offline';
    if (action === 'offline' || action === 'retry_later') {
      if (this.core.platform.now() < expiresAt) {
        return this.schedule(flow, expiresAt, status?.retryAfterMs ?? UNREACHABLE_POLL_MS);
      }
      // The final answer may have been lost: a session tells whether the link was saved.
      if (await this.alreadyLinked(flow)) return;
      return flow === this.flow ? this.end('expired') : undefined;
    }
    if (status) await this.failure(flow, status);
  }

  private async end(reason: 'denied' | 'expired'): Promise<void> {
    this.show({ step: 'failed', reason, failure: null });
    await this.core.platform.link.cancelPairing().catch(() => undefined);
  }

  private async finish(): Promise<void> {
    this.show({ step: 'done' });
    await this.linked();
  }

  private async alreadyLinked(flow: number): Promise<boolean> {
    const { link } = this.core.platform;
    try {
      if (!(await link.getLink())) return false;
      const response = await link.request('GET', '/projects', null);
      if (!response.ok || flow !== this.flow) return false;
      await this.finish();
      return true;
    } catch {
      return false;
    }
  }

  private async failure(flow: number, failure: LinkFailure): Promise<void> {
    if (actionFor(failure.code, failure.status) === 'try_session' && (await this.alreadyLinked(flow))) return;
    if (flow !== this.flow) return;
    this.core.update({ minAppVersion: failure.minAppVersion });
    this.show({ step: 'failed', reason: 'error', failure: { code: failure.code, retryAfterMs: failure.retryAfterMs } });
  }
}
