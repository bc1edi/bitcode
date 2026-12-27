package expo.modules.bitcodewallet

import kotlinx.coroutines.CancellationException

/** The codes of WalletErrorCode in mobile/src/wallet/types.ts. A test keeps the two lists equal. */
internal enum class WalletErrorCode {
  NO_WALLET, WALLET_EXISTS, WALLET_BUSY, WALLET_DAMAGED,
  SCREEN_LOCK_REQUIRED, AUTH_CANCELLED, KEY_INVALIDATED, PHRASE_INVALID, PHRASE_UNCONFIRMED,
  DESTINATION_INVALID, WRONG_NETWORK, ASSET_UNKNOWN, ASSET_MISMATCH, AMOUNT_INVALID, AMOUNT_TOO_SMALL,
  INSUFFICIENT_FUNDS, INSUFFICIENT_SATS, FEE_TOO_HIGH, REQUEST_EXPIRED, REVIEW_NOT_FOUND, REVIEW_MISMATCH,
  SERVER_UNREACHABLE, SERVER_REFUSED, SERVER_NOT_HTTPS, SERVER_URL_INVALID,
  BACKUP_PASSWORD_WRONG, BACKUP_INVALID, BACKUP_OUTDATED, BACKUP_LOST, COPY_KEY_MISSING,
  STORAGE_FAILED, INTERNAL
}

/**
 * The only exception that leaves the wallet code. It has no cause on purpose: the message of a library
 * could quote its input. [detail] is a fixed text or the name of a class.
 */
internal class WalletFailure(val code: WalletErrorCode, val detail: String? = null) :
  Exception(if (detail == null) code.name else "${code.name}: $detail")

/** Keeps the type of an unexpected error and drops its message. */
internal fun Throwable.withoutSecrets(): Throwable =
  if (this is WalletFailure || this is CancellationException) this
  else WalletFailure(WalletErrorCode.INTERNAL, javaClass.simpleName)
