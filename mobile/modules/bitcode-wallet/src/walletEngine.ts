import type {
  AssetInfo, BackupState, FeeRate, Movement, AssetBalance, ReceiveTarget, SendOutcome, SendRequest, SendReview, WalletEngine, WalletResult,
  WalletServers, WalletStatus, WalletSubscription, Amount,
} from '../../../src/wallet/types.ts';

/** What the native status adds to the contract: some coins may carry assets that this data does not know. */
export type NativeWalletStatus = WalletStatus & { assetsMissing: boolean };

/** The cost of the sats that must stay in the wallet before an asset can be sent. */
export type ReserveReview = { id: string; reservedSats: Amount; feeSats: Amount; changeSats: Amount; expiresAt: number };

export type NativeWalletEvents = {
  onStatus: (status: NativeWalletStatus) => void;
  onBalances: (event: { balances: AssetBalance[] }) => void;
  onMovements: () => void;
};

export interface NativeWallet {
  setStyle(language: string | null, isDark: boolean | null): void;
  status(): Promise<WalletResult<NativeWalletStatus>>;
  balances(): Promise<WalletResult<AssetBalance[]>>;
  history(): Promise<WalletResult<Movement[]>>;
  tokens(): Promise<WalletResult<AssetInfo[]>>;
  create(servers: WalletServers): Promise<WalletResult<NativeWalletStatus>>;
  restore(servers: WalletServers): Promise<WalletResult<NativeWalletStatus>>;
  importBackup(servers: WalletServers): Promise<WalletResult<NativeWalletStatus>>;
  showPhrase(): Promise<WalletResult<NativeWalletStatus>>;
  setServers(servers: WalletServers): Promise<WalletResult<NativeWalletStatus>>;
  refresh(): Promise<WalletResult<NativeWalletStatus>>;
  erase(): Promise<WalletResult<null>>;
  receive(assetId: string, amount: Amount | null): Promise<WalletResult<ReceiveTarget>>;
  prepareSend(request: SendRequest): Promise<WalletResult<SendReview>>;
  prepareReserve(feeRate: FeeRate): Promise<WalletResult<ReserveReview>>;
  confirmSend(reviewId: string): Promise<WalletResult<SendOutcome>>;
  retryUncertain(movementId: string): Promise<WalletResult<SendOutcome>>;
  discard(reviewId: string): Promise<WalletResult<null>>;
  exportBackup(): Promise<WalletResult<BackupState>>;
  addListener<Name extends keyof NativeWalletEvents>(name: Name, listener: NativeWalletEvents[Name]): WalletSubscription;
}

export type NativeWalletEngine = WalletEngine & {
  /** Language and theme of the native screens. Null follows the phone. */
  setStyle(language: string | null, isDark: boolean | null): void;
  /** Prepares the sats an asset needs to be sent. `confirmSend` approves it, as it does for a payment. */
  prepareReserve(feeRate: FeeRate): Promise<WalletResult<ReserveReview>>;
  /** Tokens that can be received before owning any, USDT first. It needs no wallet. */
  tokens(): Promise<WalletResult<AssetInfo[]>>;
  /**
   * Sends an `uncertain` movement again after the fingerprint or the PIN: the same signed transaction, so it cannot
   * pay twice. `SERVER_REFUSED` means that it has failed for good and its coins are free. Any other failure changes
   * nothing: the movement is still uncertain.
   */
  retryUncertain(movementId: string): Promise<WalletResult<SendOutcome>>;
};

export function createWalletEngine(native: NativeWallet): NativeWalletEngine {
  return {
    setStyle: (language, isDark) => native.setStyle(language, isDark),
    status: () => native.status(),
    balances: () => native.balances(),
    history: () => native.history(),
    tokens: () => native.tokens(),
    create: (servers) => native.create(servers),
    restore: (servers) => native.restore(servers),
    importBackup: (servers) => native.importBackup(servers),
    showPhrase: () => native.showPhrase(),
    setServers: (servers) => native.setServers(servers),
    refresh: () => native.refresh(),
    erase: () => native.erase(),
    receive: (request) => native.receive(request.assetId, request.assetId === 'btc' ? null : request.amount),
    prepareSend: (request) => native.prepareSend(request),
    prepareReserve: (feeRate) => native.prepareReserve(feeRate),
    confirmSend: (reviewId) => native.confirmSend(reviewId),
    retryUncertain: (movementId) => native.retryUncertain(movementId),
    discard: (reviewId) => native.discard(reviewId),
    exportBackup: () => native.exportBackup(),
    addListener(name, listener) {
      if (name === 'onBalances') {
        const onBalances = listener as (balances: AssetBalance[]) => void;
        return native.addListener('onBalances', ({ balances }) => onBalances(balances));
      }
      return native.addListener(name as 'onStatus' | 'onMovements', listener as () => void);
    },
  };
}
