package expo.modules.bitcodewallet

import expo.modules.bitcodewallet.engine.FeeRate
import expo.modules.bitcodewallet.engine.SendRequest
import expo.modules.bitcodewallet.engine.WalletHost
import expo.modules.bitcodewallet.engine.WalletServers
import expo.modules.bitcodewallet.vault.ScreenStyle
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

internal class ServersRecord : Record {
  @Field val kind: String = ""
  @Field val esploraUrl: String = ""
  @Field val rgbProxyUrl: String = ""

  fun toServers() = WalletServers(if (kind == "own") "own" else "public", esploraUrl, rgbProxyUrl)
}

internal class SendRequestRecord : Record {
  @Field val assetId: String = ""
  @Field val destination: String = ""
  @Field val amount: String = ""
  @Field val feeRate: String = ""

  fun toRequest() = SendRequest(assetId, destination, amount, feeRateOf(feeRate))
}

private fun feeRateOf(name: String): FeeRate = FeeRate.entries.find { it.name.lowercase() == name } ?: FeeRate.NORMAL

/** Every function answers with WalletResult, so an expected failure is never a rejected promise. */
class BitcodeWalletModule : Module() {
  private val host by lazy { WalletHost.get(appContext.reactContext ?: throw Exceptions.ReactContextLost()) }
  private val activity get() = appContext.currentActivity ?: throw WalletFailure(WalletErrorCode.AUTH_CANCELLED, "no activity")

  override fun definition() = ModuleDefinition {
    Name("BitcodeWallet")
    Events("onStatus", "onBalances", "onMovements")

    OnCreate { host.onChange = ::announce }
    OnDestroy { host.onChange = {} }

    Function("setStyle") { language: String?, isDark: Boolean? -> host.style = ScreenStyle(language, isDark) }

    AsyncFunction("status") Coroutine { -> answer { host.status() } }
    AsyncFunction("balances") Coroutine { -> answer { host.view().balances.map { it.toMap() } } }
    AsyncFunction("history") Coroutine { -> answer { host.view().movements.map { it.toMap() } } }

    AsyncFunction("tokens") Coroutine { -> answer { host.tokens().map { it.toMap() } } }
    AsyncFunction("verifiedTokens") Coroutine { -> answer { host.verifiedTokens().map { it.toMap() } } }
    AsyncFunction("verifyToken") Coroutine { assetId: String, publishedId: String ->
      answer { host.verifyToken(assetId, publishedId).map { it.toMap() } }
    }
    AsyncFunction("unverifyToken") Coroutine { assetId: String -> answer { host.unverifyToken(assetId).map { it.toMap() } } }

    AsyncFunction("create") Coroutine { servers: ServersRecord -> change { host.create(activity, servers.toServers()) } }
    AsyncFunction("restore") Coroutine { servers: ServersRecord -> change { host.restore(activity, servers.toServers()) } }
    AsyncFunction("importBackup") Coroutine { servers: ServersRecord -> change { host.importCopy(activity, servers.toServers()) } }
    AsyncFunction("showPhrase") Coroutine { -> change { host.showPhrase(activity) } }
    AsyncFunction("setServers") Coroutine { servers: ServersRecord -> change { host.ready(activity).setServers(servers.toServers()) } }
    AsyncFunction("refresh") Coroutine { -> change { host.ready(activity).refresh() } }
    AsyncFunction("erase") Coroutine { ->
      answer {
        // A failed erase can change the phase too.
        try { host.erase(activity) } finally { announce() }
        null
      }
    }

    AsyncFunction("receive") Coroutine { assetId: String, amount: String? ->
      answer { host.usable(activity).receive(assetId, amount).toMap() }
    }
    AsyncFunction("prepareSend") Coroutine { request: SendRequestRecord ->
      answer { host.usable(activity).prepareSend(request.toRequest()).toMap() }
    }
    AsyncFunction("prepareReserve") Coroutine { feeRate: String ->
      answer { host.usable(activity).prepareReserve(feeRateOf(feeRate)).toMap() }
    }
    AsyncFunction("confirmSend") Coroutine { reviewId: String -> answer { host.confirm(activity, reviewId).toMap() } }
    AsyncFunction("retryUncertain") Coroutine { movementId: String -> answer { host.retry(activity, movementId).toMap() } }
    AsyncFunction("discard") Coroutine { reviewId: String ->
      answer {
        host.discard(reviewId)
        null
      }
    }
    AsyncFunction("exportBackup") Coroutine { -> answer { host.exportCopy(activity).toMap() } }

    AsyncFunction("chooseCopyPassword") Coroutine { -> done { host.chooseCopyPassword(activity) } }
    AsyncFunction("forgetCopyKey") Coroutine { -> done { host.forgetCopyKey() } }
    AsyncFunction("makeStoredCopy") Coroutine { -> answer { host.makeStoredCopy() } }
    AsyncFunction("restoreStoredCopy") Coroutine { servers: ServersRecord, data: String, sha256: String ->
      change { host.importStored(activity, servers.toServers(), data, sha256) }
    }
    AsyncFunction("readRecords") Coroutine { -> answer { host.readRecords() } }
    AsyncFunction("writeRecords") Coroutine { text: String -> done { host.writeRecords(text) } }
  }

  private suspend fun change(block: suspend () -> Unit): Map<String, Any?> = answer {
    try {
      block()
    } finally {
      announce()
    }
    host.status()
  }

  private suspend fun done(block: suspend () -> Unit): Map<String, Any?> = answer {
    block()
    null
  }

  private suspend fun answer(block: suspend () -> Any?): Map<String, Any?> = try {
    mapOf("ok" to true, "value" to block())
  } catch (e: CancellationException) {
    throw e
  } catch (e: Throwable) {
    val failure = e.withoutSecrets() as WalletFailure
    mapOf("ok" to false, "code" to failure.code.name, "detail" to failure.detail)
  }

  private fun announce() {
    appContext.backgroundCoroutineScope.launch {
      runCatching {
        sendEvent("onStatus", host.status())
        sendEvent("onBalances", mapOf("balances" to host.view().balances.map { it.toMap() }))
        sendEvent("onMovements", emptyMap<String, Any?>())
      }
    }
  }
}
