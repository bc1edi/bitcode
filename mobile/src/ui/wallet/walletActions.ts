import { settle, type WalletController } from '../../wallet/controller.ts';
import type { AssetId, ReceiveRequest, WalletEngine, WalletResult, WalletServers } from '../../wallet/types.ts';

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
    verifiedTokens: () => settle(() => engine.verifiedTokens()),
    verifyToken: (assetId: AssetId, publishedId: string) => settle(() => engine.verifyToken(assetId, publishedId)),
    unverifyToken: (assetId: AssetId) => settle(() => engine.unverifyToken(assetId)),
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
