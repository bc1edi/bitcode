import type { WalletLink } from '../../core/walletLink.ts';
import { failed, success } from '../../core/core.ts';
import type { Result } from '../../core/types.ts';
import { settle } from '../controller.ts';
import type { WalletController, WalletViewState } from '../controller.ts';
import type { FeeRate, WalletEngine, WalletServers, WalletStatus } from '../types.ts';
import { createCopies } from './copies.ts';
import type { CopyProblem, RemoteCopy } from './copies.ts';
import { createRecords } from './proposalRecords.ts';
import { createProposals } from './proposals.ts';
import type { ProposalView } from './proposals.ts';
import { createSavedShare } from './saved.ts';
import type { StoredCopyNote } from './saved.ts';
import { isCopyOutdated, movementId, sharedState } from './sharedState.ts';
import type { SharedState } from './sharedState.ts';
import { createStateSender } from './stateSender.ts';

/** `unverified`: the network has not been read since the restore. `missing`: it has coins that the copy cannot explain. */
export type RestoredCheck = 'checking' | 'verified' | 'unverified' | 'missing';

export type WalletShareState = {
  ready: boolean;
  /** `needs_update`: the computer has no wallet features, as with Desktop 1.3. */
  computer: 'not_linked' | 'offline' | 'needs_update' | 'ready';
  /** The computer can also make proposals. */
  canPropose: boolean;
  sharing: {
    on: boolean;
    /** Turned off here, and the computer has not confirmed yet that it deleted the balances and movements. */
    computerHasOldData: boolean;
    /** When the computer last confirmed, by its clock. */
    sentAt: number | null;
    failure: string | null;
  };
  copies: {
    on: boolean;
    sending: boolean;
    /** The last copy of this wallet that the computer said it stored. */
    stored: (StoredCopyNote & { outdated: boolean }) | null;
    problem: CopyProblem;
  };
  proposals: { on: boolean };
  proposal: ProposalView | null;
  /** The copy of the computer that this run of the app has restored. */
  restored: { madeAt: number; check: RestoredCheck } | null;
  /** The phone could not write the last choices. It keeps trying, and an app closed before that goes back to the old ones. */
  unsaved: boolean;
};

function checkOfRestored({ status, refreshing }: WalletViewState): RestoredCheck {
  if (status?.assetsMissing || status?.phase === 'blocked') return 'missing';
  if (status && status.refreshedAt !== null) return 'verified';
  return refreshing ? 'checking' : 'unverified';
}

/** Joins the wallet with the linked computer. There is one for the whole process, like the wallet controller. */
export function createWalletShare(link: WalletLink, engine: WalletEngine, controller: WalletController) {
  const listeners = new Set<() => void>();
  let isReady = false;
  let computer: WalletShareState['computer'] = 'not_linked';
  let canPropose = false;
  let openWallet: string | null = null;
  let hiddenIds = new Map<string, string>();
  let hiddenWith: string | null = null;
  let started: Promise<void> | null = null;
  let restoredFrom: number | null = null;
  let state: WalletShareState;

  const saved = createSavedShare(link, publish);
  const records = createRecords(engine, link.now);

  /** The wallet, when its data can be believed: not while it is blocked, damaged or without its key. */
  function readStatus(): WalletStatus | null {
    const { status, loaded } = controller.getState();
    return loaded && (status?.phase === 'ready' || status?.phase === 'unconfirmed') ? status : null;
  }

  /** The hash is slow in JavaScript and an id never changes, so each one is computed once. */
  function hideId(key: string, id: string): string {
    if (hiddenWith !== key) {
      hiddenWith = key;
      hiddenIds = new Map();
    }
    const known = hiddenIds.get(id) ?? movementId(key, id);
    hiddenIds.set(id, known);
    return known;
  }

  function readShared(): SharedState | null {
    const status = readStatus();
    const { movementKey, latestCopy, proposals } = saved.get();
    if (!status || !movementKey) return null;
    const { balances, movements } = controller.getState();
    const acceptsProposals = link.hasFeature('wallet.propose') ? proposals : null;
    return sharedState({ status, balances, movements, movementKey, latestCopy, acceptsProposals }, hideId);
  }

  const sender = createStateSender(link, saved, readShared, publish);
  const copies = createCopies(link, engine, saved, readStatus, publish);
  const proposals = createProposals(link, controller, saved, records, readStatus, publish);

  function currentState(): WalletShareState {
    const { sharing, copies: areCopiesOn, proposals: areProposalsOn, revision, confirmed, latestCopy } = saved.get();
    const status = controller.getState().status;
    return {
      ready: isReady,
      computer,
      canPropose,
      sharing: { on: sharing, computerHasOldData: !sharing && revision > 0 && !confirmed, ...sender.report() },
      copies: {
        on: areCopiesOn,
        ...copies.report(),
        stored: latestCopy && status && latestCopy.walletId === status.walletId ? { ...latestCopy, outdated: isCopyOutdated(latestCopy, status) } : null,
      },
      proposals: { on: areProposalsOn },
      proposal: proposals.view(),
      restored: restoredFrom === null ? null : { madeAt: restoredFrom, check: checkOfRestored(controller.getState()) },
      unsaved: saved.isUnsaved(),
    };
  }
  state = currentState();

  function publish(): void {
    if (!isReady) return;
    state = currentState();
    for (const listener of listeners) listener();
  }

  function readComputer(): boolean {
    const next = !link.isLinked() ? 'not_linked' : !link.isConnected() ? 'offline' : link.hasFeature('wallet.read') ? 'ready' : 'needs_update';
    const proposes = link.hasFeature('wallet.propose');
    if (next === computer && proposes === canPropose) return false;
    computer = next;
    canPropose = proposes;
    return true;
  }

  /** Off at once, also when it cannot be written: the user has said no. */
  async function turnOff(patch: { sharing?: false; copies?: false; proposals?: false }): Promise<Result> {
    const before = saved.get();
    const change = {
      ...patch,
      ...(patch.sharing === false && before.sharing && { movementKey: null, confirmed: false }),
      ...(patch.copies === false && { latestCopy: null }),
    };
    if (patch.proposals === false && before.proposals) proposals.turnedOff();
    const isSaved = await saved.change(change, { keep: true });
    sender.changed();
    if (patch.copies === false && !(await settle(() => engine.forgetCopyKey())).ok) return failed('STORAGE_FAILED');
    return isSaved ? success(undefined) : failed('STORAGE_FAILED');
  }

  async function openRecords(walletId: string): Promise<void> {
    openWallet = walletId;
    if (!(await records.load())) {
      if (openWallet === walletId) openWallet = null;
      return;
    }
    if (!link.isLinked()) proposals.unlinked();
    proposals.opened();
    publish();
  }

  function walletChanged(): void {
    const { status } = controller.getState();
    if (status?.phase === 'none') {
      openWallet = null;
      restoredFrom = null;
      records.forget();
      const { sharing, copies: areCopiesOn, proposals: areProposalsOn } = saved.get();
      if (sharing || areCopiesOn || areProposalsOn) void turnOff({ sharing: false, copies: false, proposals: false });
    }
    const walletId = readStatus()?.walletId;
    if (walletId && walletId !== openWallet) void openRecords(walletId);
    else if (openWallet) proposals.walletChanged();
    sender.changed();
    copies.changed();
    publish();
  }

  function unlinked(): void {
    saved.forget();
    sender.forget();
    copies.forget();
    proposals.unlinked();
    void settle(() => engine.forgetCopyKey());
    readComputer();
    publish();
  }

  function connected(): void {
    readComputer();
    sender.connected();
    copies.connected();
    proposals.connected();
    publish();
  }

  async function open(): Promise<void> {
    await link.ready;
    await saved.load();
    // An unlink that the app did not live to see leaves the key behind.
    if (!saved.get().copies) await settle(() => engine.forgetCopyKey());
    isReady = true;
    link.onSignal((signal) => {
      if (signal === 'hello') connected();
      else if (signal === 'proposal') proposals.readAgain();
      else unlinked();
    });
    link.subscribe(() => {
      if (readComputer()) publish();
    });
    // The wallet says the same things many times: only new balances, movements or status count.
    let seen = controller.getState();
    controller.subscribe(() => {
      const now = controller.getState();
      const isSame = now.status === seen.status && now.balances === seen.balances && now.movements === seen.movements && now.loaded === seen.loaded;
      seen = now;
      if (isSame) publish();
      else walletChanged();
    });
    controller.watchPayments({
      async sending({ txid, asset, amount, destination }) {
        records.get()?.payments.push({ txid, assetId: asset.id, amount, destination, at: link.now() });
        await records.save();
      },
      ended({ txid }, end) {
        const all = records.get();
        if (end.state !== 'failed' || !all) return;
        all.payments = all.payments.filter((payment) => payment.txid !== txid);
        void records.save();
      },
    });
    readComputer();
    walletChanged();
    // The hello may have come before this.
    if (link.isConnected()) connected();
    publish();
  }

  function missing(feature: 'wallet.read' | 'wallet.propose'): Result | null {
    if (!link.isLinked()) return failed('NOT_LINKED');
    if (!link.isConnected()) return failed('UNREACHABLE');
    if (!link.hasFeature(feature)) return failed('DESKTOP_TOO_OLD');
    return readStatus()?.walletId ? null : failed('NO_WALLET');
  }

  return {
    getState: (): WalletShareState => state,
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    /** Called when the app opens. Later calls do nothing. */
    start(): Promise<void> {
      started ??= open();
      return started;
    },

    actions: {
      /** Turning it on needs a connection, to know what the computer supports. Off works at any time, and turns proposals off too. */
      async setSharing(on: boolean): Promise<Result> {
        if (!on) return turnOff({ sharing: false, proposals: false });
        const problem = missing('wallet.read');
        if (problem) return problem;
        if (saved.get().sharing) return success(undefined);
        if (!(await saved.change({ sharing: true, movementKey: link.randomKey(), confirmed: false }))) return failed('STORAGE_FAILED');
        sender.changed();
        return success(undefined);
      },

      /** Opens the native screen of the password. The next copies need nothing from the user. */
      async setCopies(on: boolean): Promise<Result> {
        if (!on) return turnOff({ copies: false });
        const problem = missing('wallet.read');
        if (problem) return problem;
        const chosen = await settle(() => engine.chooseCopyPassword());
        if (!chosen.ok) return failed(chosen.code);
        if (!link.isLinked() || !(await saved.change({ copies: true, latestCopy: null }))) {
          await settle(() => engine.forgetCopyKey());
          return failed(link.isLinked() ? 'STORAGE_FAILED' : 'NOT_LINKED');
        }
        copies.retry();
        return success(undefined);
      },

      async setProposals(on: boolean): Promise<Result> {
        if (!on) return turnOff({ proposals: false });
        const problem = missing('wallet.propose');
        if (problem) return problem;
        if (!saved.get().sharing) return failed('SHARING_OFF');
        if (!(await saved.change({ proposals: true }))) return failed('STORAGE_FAILED');
        sender.changed();
        proposals.readAgain();
        return success(undefined);
      },

      /** Writes the last choices again, without waiting for the next attempt. */
      async saveAgain(): Promise<Result> {
        return (await saved.retry()) ? success(undefined) : failed('STORAGE_FAILED');
      },

      /** A new copy now, also after `wallet_limit` or when the last one is still good. */
      saveCopy: (): void => copies.retry(),
      loadCopies: (): Promise<Result<RemoteCopy[]>> => copies.list(),
      /** Only without a wallet on the phone. */
      async restoreCopy(copyId: string, servers: WalletServers): Promise<Result> {
        const { status } = controller.getState();
        if (status && status.phase !== 'none') return failed('WALLET_EXISTS');
        const result = await copies.restore(copyId, servers);
        if (!result.ok) return result;
        // An older status, still without a wallet, would take the result away.
        await controller.reopen();
        restoredFrom = result.value.madeAt;
        void controller.refresh();
        publish();
        return success(undefined);
      },

      prepareProposal: (feeRate: FeeRate = 'normal'): Promise<void> => proposals.prepare(feeRate),
      /** Asks for the fingerprint or the PIN, as any payment. */
      confirmProposal: (): Promise<void> => proposals.confirm(),
      rejectProposal: (): Promise<void> => proposals.reject(),
      dismissProposal: (): void => proposals.dismiss(),
      /** For the send screen too: the same payment was sent, or left in doubt, in the last 24 hours. */
      repeatsPayment: proposals.repeatsPayment,
    },
  };
}

export type WalletShare = ReturnType<typeof createWalletShare>;
