import type {
  AssetInfo, BackupState, FeeRate, Movement, AssetBalance, ReceiveTarget, ReserveReview, SendOutcome, SendRequest, SendReview, WalletEngine, WalletResult,
  WalletServers, WalletStatus, WalletSubscription, Amount, StoredCopy, TokenVerification,
} from '../../../src/wallet/types.ts';

export type NativeWalletEvents = {
  onStatus: (status: WalletStatus) => void;
  onBalances: (event: { balances: AssetBalance[] }) => void;
  onMovements: () => void;
};

export interface NativeWallet {
  setStyle(language: string | null, isDark: boolean | null): void;
  status(): Promise<WalletResult<WalletStatus>>;
  balances(): Promise<WalletResult<AssetBalance[]>>;
  history(): Promise<WalletResult<Movement[]>>;
  tokens(): Promise<WalletResult<AssetInfo[]>>;
  verifiedTokens(): Promise<WalletResult<TokenVerification[]>>;
  verifyToken(assetId: string, publishedId: string): Promise<WalletResult<TokenVerification[]>>;
  unverifyToken(assetId: string): Promise<WalletResult<TokenVerification[]>>;
  create(servers: WalletServers): Promise<WalletResult<WalletStatus>>;
  restore(servers: WalletServers): Promise<WalletResult<WalletStatus>>;
  importBackup(servers: WalletServers): Promise<WalletResult<WalletStatus>>;
  showPhrase(): Promise<WalletResult<WalletStatus>>;
  setServers(servers: WalletServers): Promise<WalletResult<WalletStatus>>;
  refresh(): Promise<WalletResult<WalletStatus>>;
  erase(): Promise<WalletResult<null>>;
  receive(assetId: string, amount: Amount | null): Promise<WalletResult<ReceiveTarget>>;
  prepareSend(request: SendRequest): Promise<WalletResult<SendReview>>;
  prepareReserve(feeRate: FeeRate): Promise<WalletResult<ReserveReview>>;
  confirmSend(reviewId: string): Promise<WalletResult<SendOutcome>>;
  retryUncertain(movementId: string): Promise<WalletResult<SendOutcome>>;
  discard(reviewId: string): Promise<WalletResult<null>>;
  exportBackup(): Promise<WalletResult<BackupState>>;
  chooseCopyPassword(): Promise<WalletResult<null>>;
  forgetCopyKey(): Promise<WalletResult<null>>;
  makeStoredCopy(): Promise<WalletResult<StoredCopy>>;
  restoreStoredCopy(servers: WalletServers, data: string, sha256: string): Promise<WalletResult<WalletStatus>>;
  readRecords(): Promise<WalletResult<string | null>>;
  writeRecords(text: string): Promise<WalletResult<null>>;
  addListener<Name extends keyof NativeWalletEvents>(name: Name, listener: NativeWalletEvents[Name]): WalletSubscription;
}

export type NativeWalletEngine = WalletEngine & {
  /** Language and theme of the native screens. Null follows the phone. */
  setStyle(language: string | null, isDark: boolean | null): void;
};

export function createWalletEngine(native: NativeWallet): NativeWalletEngine {
  return {
    setStyle: (language, isDark) => native.setStyle(language, isDark),
    status: () => native.status(),
    balances: () => native.balances(),
    history: () => native.history(),
    tokens: () => native.tokens(),
    verifiedTokens: () => native.verifiedTokens(),
    verifyToken: (assetId, publishedId) => native.verifyToken(assetId, publishedId),
    unverifyToken: (assetId) => native.unverifyToken(assetId),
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
    chooseCopyPassword: () => native.chooseCopyPassword(),
    forgetCopyKey: () => native.forgetCopyKey(),
    makeStoredCopy: () => native.makeStoredCopy(),
    restoreStoredCopy: (servers, data, sha256) => native.restoreStoredCopy(servers, data, sha256),
    readRecords: () => native.readRecords(),
    writeRecords: (text) => native.writeRecords(text),
    addListener(name, listener) {
      if (name === 'onBalances') {
        const onBalances = listener as (balances: AssetBalance[]) => void;
        return native.addListener('onBalances', ({ balances }) => onBalances(balances));
      }
      return native.addListener(name as 'onStatus' | 'onMovements', listener as () => void);
    },
  };
}
