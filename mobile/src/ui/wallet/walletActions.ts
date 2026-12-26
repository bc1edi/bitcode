import type { WalletController } from '../../wallet/controller.ts';
import type { ReceiveRequest, WalletEngine, WalletResult, WalletServers } from '../../wallet/types.ts';

async function settle<T>(call: () => Promise<WalletResult<T>>): Promise<WalletResult<T>> {
  try {
    return await call();
  } catch {
    return { ok: false, code: 'INTERNAL', detail: null };
  }
}

/** What the screens ask of the engine outside the controller. The engine sends the new status on its own. */
export function createWalletActions(engine: WalletEngine, controller: WalletController) {
  async function thenRefresh<T>(call: () => Promise<WalletResult<T>>): Promise<WalletResult<T>> {
    const result = await settle(call);
    if (result.ok) void controller.refresh();
    return result;
  }
  return {
    create: (servers: WalletServers) => thenRefresh(() => engine.create(servers)),
    restore: (servers: WalletServers) => thenRefresh(() => engine.restore(servers)),
    importBackup: (servers: WalletServers) => thenRefresh(() => engine.importBackup(servers)),
    setServers: (servers: WalletServers) => thenRefresh(() => engine.setServers(servers)),
    showPhrase: () => settle(() => engine.showPhrase()),
    exportBackup: () => settle(() => engine.exportBackup()),
    erase: () => settle(() => engine.erase()),
    tokens: () => settle(() => engine.tokens()),
    /** Whatever the answer, the network may already know more about the payment. */
    retryUncertain: async (movementId: string) => {
      const result = await settle(() => engine.retryUncertain(movementId));
      await controller.refresh();
      return result;
    },
    receive: (request: ReceiveRequest) => settle(() => engine.receive(request)),
  };
}

export type WalletActions = ReturnType<typeof createWalletActions>;
