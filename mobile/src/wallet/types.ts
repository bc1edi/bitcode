/** Whole base units (sats, or the smallest unit of an asset) as decimal digits. Never a fraction, never a JavaScript number. */
export type Amount = string;

/** `btc`, or the RGB contract id. Tickers and names are not identifiers: anyone can issue a namesake. */
export type AssetId = 'btc' | `rgb:${string}`;

/** The only network of this release. Mainnet has no value here on purpose. */
export type WalletNetwork = 'mutinynet';

export type WalletServers = {
  kind: 'public' | 'own';
  /** HTTPS only. */
  esploraUrl: string;
  /** An `rpcs://` endpoint. */
  rgbProxyUrl: string;
};

export type WalletPhase =
  | 'none'
  /** The phrase exists but the user has not confirmed three of its words. */
  | 'unconfirmed'
  | 'ready'
  /** The data on the phone cannot be read. Nothing is overwritten and nothing is sent. */
  | 'damaged'
  /**
   * The data can be read, but the network contradicts it, as after restoring an old copy. Only `refresh`, `setServers`
   * and `erase` work, and a refresh that finds no contradiction opens the wallet again.
   */
  | 'blocked'
  /** Android destroyed the key, usually because the screen lock was removed. `restore` takes the same phrase again. */
  | 'key_lost';

export type WalletStatus = {
  phase: WalletPhase;
  network: WalletNetwork;
  servers: WalletServers | null;
  /** When the last refresh finished, in epoch milliseconds. */
  refreshedAt: number | null;
  backup: BackupState;
  /** Some coins may carry assets that this phone does not know, as after a restore from the words. Only bitcoin can be used. */
  assetsMissing: boolean;
  /** 16 random bytes in base64url, new for every wallet created or restored. It says nothing about its keys. */
  walletId: string | null;
  /** Changes when a copy made earlier would lose assets. Null when the words bring back everything. */
  contents: string | null;
};

export type BackupState = {
  /** When the last encrypted copy was written, in epoch milliseconds. */
  madeAt: number | null;
  /** The wallet has changed since the last copy: restoring it would lose assets. */
  outdated: boolean;
};

export type AssetInfo = {
  id: AssetId;
  ticker: string;
  name: string;
  precision: number;
  /** Who vouches for the id. Nobody does for `unknown` assets: the user can compare their id, see `verifyToken`. */
  source: 'bitcoin' | 'kaleidoswap-test' | 'unknown';
  /** Units issued at creation, declared by the issuer. Null until the wallet holds the contract. */
  issued: Amount | null;
  /** Declared by the issuer, in epoch milliseconds. */
  createdAt: number | null;
};

/** The user has compared the whole contract id of the token on this phone. */
export type TokenVerification = {
  assetId: AssetId;
  /** Epoch milliseconds. */
  at: number;
};

export type AssetBalance = {
  asset: AssetInfo;
  /** Can be sent now. */
  spendable: Amount;
  /** On its way in, not yet confirmed. */
  incoming: Amount;
  /** Sats that keep RGB assets alive. Always `0` for RGB assets. */
  reserved: Amount;
};

export type ReceiveRequest = { assetId: 'btc' } | { assetId: Exclude<AssetId, 'btc'>; amount: Amount | null };

export type ReceiveTarget = {
  assetId: AssetId;
  /** Address or RGB invoice, exactly as it goes into the QR code. */
  text: string;
  /** Epoch milliseconds, null when it does not expire. */
  expiresAt: number | null;
  /** The payer adds the sats that carry the token. Otherwise the token goes on a reserve of this wallet. */
  payerAddsSats: boolean;
};

export type SendRequest = {
  assetId: AssetId;
  /** Address or RGB invoice. The engine reads it again and trusts nothing the interface parsed. */
  destination: string;
  amount: Amount;
  feeRate: FeeRate;
};

export type FeeRate = 'slow' | 'normal' | 'fast';

/**
 * What the user approves. The engine reads it back from the unsigned transaction, not from the request.
 * `confirmSend` takes only its id, so nothing can change after the user has seen it.
 */
export type SendReview = {
  id: string;
  asset: AssetInfo;
  destination: string;
  amount: Amount;
  /** Network fee in sats. */
  feeSats: Amount;
  /** Sats that leave the wallet to carry an RGB asset to its new owner. */
  carrierSats: Amount;
  /** Sats that come back to this wallet. */
  changeSats: Amount;
  expiresAt: number;
  /** The transaction this review would send, so that its outcome can be found in the history. */
  txid: string;
};

/** A copy for the computer, encrypted before it leaves the native side. */
export type StoredCopy = {
  walletId: string | null;
  madeAt: number;
  /** The `contents` of the wallet that are inside. */
  contents: string | null;
  bytes: number;
  /** Of the encrypted bytes, in base64url like `data`. */
  sha256: string;
  /** Null when the copy is over the limit of the protocol. */
  data: string | null;
};

/** The cost of the sats that must stay in the wallet before an asset can be sent. */
export type ReserveReview = {
  id: string;
  reservedSats: Amount;
  feeSats: Amount;
  changeSats: Amount;
  expiresAt: number;
};

export type SendOutcome =
  | { state: 'sent'; txid: string }
  /** It may have left the phone. It is never sent again on its own. */
  | { state: 'uncertain'; txid: string | null };

export type MovementState = 'pending' | 'confirmed' | 'failed' | 'uncertain';

export type Movement = {
  id: string;
  /** A `reserve` moves sats inside the wallet: only its fee is spent, and its amount is zero. */
  kind: 'payment' | 'reserve';
  asset: AssetInfo;
  direction: 'in' | 'out';
  amount: Amount;
  feeSats: Amount | null;
  state: MovementState;
  txid: string | null;
  /** Epoch milliseconds. */
  at: number;
};

export type WalletErrorCode =
  | 'NO_WALLET'
  | 'WALLET_EXISTS'
  | 'WALLET_BUSY'
  | 'WALLET_DAMAGED'
  | 'SCREEN_LOCK_REQUIRED'
  | 'AUTH_CANCELLED'
  | 'KEY_INVALIDATED'
  | 'PHRASE_INVALID'
  | 'PHRASE_UNCONFIRMED'
  | 'DESTINATION_INVALID'
  | 'WRONG_NETWORK'
  | 'ASSET_UNKNOWN'
  | 'ASSET_MISMATCH'
  | 'AMOUNT_INVALID'
  | 'AMOUNT_TOO_SMALL'
  | 'INSUFFICIENT_FUNDS'
  | 'INSUFFICIENT_SATS'
  | 'FEE_TOO_HIGH'
  | 'REQUEST_EXPIRED'
  | 'REVIEW_NOT_FOUND'
  | 'REVIEW_MISMATCH'
  | 'SERVER_UNREACHABLE'
  | 'SERVER_REFUSED'
  | 'SERVER_NOT_HTTPS'
  | 'SERVER_URL_INVALID'
  | 'BACKUP_PASSWORD_WRONG'
  | 'BACKUP_INVALID'
  | 'BACKUP_OUTDATED'
  /** The copy that was in the chosen file is gone and the new one was not written. */
  | 'BACKUP_LOST'
  /** The copies for the computer are off, or Android lost their key: the password has to be typed again. */
  | 'COPY_KEY_MISSING'
  | 'STORAGE_FAILED'
  | 'INTERNAL';

/** `detail` is for a developer. It never holds a phrase, a key, a password, an address or an amount. */
export type WalletFailure = { ok: false; code: WalletErrorCode; detail: string | null };

export type WalletResult<T> = { ok: true; value: T } | WalletFailure;

export type WalletEvents = {
  onStatus: (status: WalletStatus) => void;
  onBalances: (balances: AssetBalance[]) => void;
  onMovements: () => void;
};

export type WalletEventName = keyof WalletEvents;

export type WalletSubscription = { remove(): void };

/**
 * The native side owns the phrase, the keys, the wallet files and every signature. The phrase is shown and typed
 * only on native screens, so no method takes or returns it. Expected failures resolve; they do not reject.
 */
export interface WalletEngine {
  status(): Promise<WalletResult<WalletStatus>>;
  balances(): Promise<WalletResult<AssetBalance[]>>;
  history(): Promise<WalletResult<Movement[]>>;
  /** Tokens that can be received before owning any, USDT first. Test issuers replace their contracts, so the id is never fixed. */
  tokens(): Promise<WalletResult<AssetInfo[]>>;
  /** Saved on the phone and deleted with the wallet. Nothing from Desktop or from the agent can add one. */
  verifiedTokens(): Promise<WalletResult<TokenVerification[]>>;
  /** Saves the token only when `publishedId` is its whole contract id, or fails with `ASSET_MISMATCH`. Resolves with the new list. */
  verifyToken(assetId: AssetId, publishedId: string): Promise<WalletResult<TokenVerification[]>>;
  unverifyToken(assetId: AssetId): Promise<WalletResult<TokenVerification[]>>;

  /** Creates the wallet, shows the phrase and checks three words, all on native screens. */
  create(servers: WalletServers): Promise<WalletResult<WalletStatus>>;
  /**
   * Opens the native screen to type the phrase. Recovers bitcoin only: assets need `importBackup`.
   * In `key_lost` it takes only the phrase of the same wallet, and the assets on the phone stay.
   */
  restore(servers: WalletServers): Promise<WalletResult<WalletStatus>>;
  /** Shows the phrase again after the fingerprint or the PIN, and checks three words if that is still missing. */
  showPhrase(): Promise<WalletResult<WalletStatus>>;
  setServers(servers: WalletServers): Promise<WalletResult<WalletStatus>>;
  /** Deletes phrase, keys and data after the fingerprint or the PIN. */
  erase(): Promise<WalletResult<null>>;

  refresh(): Promise<WalletResult<WalletStatus>>;
  receive(request: ReceiveRequest): Promise<WalletResult<ReceiveTarget>>;

  prepareSend(request: SendRequest): Promise<WalletResult<SendReview>>;
  /** For an asset that cannot be sent with `INSUFFICIENT_SATS`. `confirmSend` approves it, as it does for a payment. */
  prepareReserve(feeRate: FeeRate): Promise<WalletResult<ReserveReview>>;
  /**
   * Asks for the fingerprint or the PIN, checks the transaction against the review, signs and sends once.
   * Any failure except `INTERNAL` guarantees that nothing left the phone; a doubt resolves as `uncertain`.
   */
  confirmSend(reviewId: string): Promise<WalletResult<SendOutcome>>;
  /**
   * Sends an `uncertain` movement again after the fingerprint or the PIN: the same signed transaction, so it cannot
   * pay twice. `SERVER_REFUSED` means that it has failed for good and its coins are free. Any other failure changes
   * nothing: the movement is still uncertain.
   */
  retryUncertain(movementId: string): Promise<WalletResult<SendOutcome>>;
  discard(reviewId: string): Promise<WalletResult<null>>;

  /** The password is typed on a native screen. Resolves once the system has written the file. */
  exportBackup(): Promise<WalletResult<BackupState>>;
  importBackup(servers: WalletServers): Promise<WalletResult<WalletStatus>>;

  /** The password of the copies for the computer, typed once. Only a key made from it stays, protected by Keystore. */
  chooseCopyPassword(): Promise<WalletResult<null>>;
  forgetCopyKey(): Promise<WalletResult<null>>;
  /** Asks nothing. Each copy is encrypted anew, also when the wallet has not changed. */
  makeStoredCopy(): Promise<WalletResult<StoredCopy>>;
  /** Like `importBackup` with a copy that the computer kept. It never uses the stored key. */
  restoreStoredCopy(servers: WalletServers, data: string, sha256: string): Promise<WalletResult<WalletStatus>>;

  /** Notes of the interface about this wallet. They are deleted with it, and not with the link. */
  readRecords(): Promise<WalletResult<string | null>>;
  writeRecords(text: string): Promise<WalletResult<null>>;

  addListener<Name extends WalletEventName>(name: Name, listener: WalletEvents[Name]): WalletSubscription;
}
