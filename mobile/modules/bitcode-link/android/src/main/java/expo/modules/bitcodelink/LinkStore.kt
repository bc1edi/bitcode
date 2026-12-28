package expo.modules.bitcodelink

import java.io.IOException
import org.json.JSONArray
import org.json.JSONObject

/** The link and the stream options, which survive the process. Neither is a secret. */
internal class LinkStore(private val files: TextFiles) {
  var link: Link? = null
    private set
  var stream: StreamOptions? = null
    private set
  /** The link the computer removed, kept until JavaScript has seen it. Its key and data are already deleted. */
  var removed: Link? = null
    private set
  /** Set while data is being deleted, so that a crash in between resumes the deletion. */
  var isErasing = false
    private set

  init {
    readJson(LINK)?.let { saved ->
      removed = saved.optJSONObject("removed")?.let(::parseLink)
      isErasing = saved.optBoolean("erasing")
      link = saved.optJSONObject("link")?.let(::parseLink)
    }
    stream = readJson(STREAM)?.let(::parseStream)
  }

  fun saveLink(value: Link) {
    writeLink(value, removed = null, erasing = false)
  }

  fun beginErase(byComputer: Boolean) {
    removed = if (byComputer) link else null
    link = null
    isErasing = true
    runCatching { saveStream(null) }
    saveWithoutLink(erasing = true)
  }

  fun endErase() {
    saveWithoutLink(erasing = false)
    isErasing = false
  }

  /** A full disk refuses the new text and still deletes the old one, which would bring the link back. */
  private fun saveWithoutLink(erasing: Boolean) = try {
    writeLink(null, removed, erasing)
  } catch (e: IOException) {
    files.delete(LINK)
  }

  fun saveStream(value: StreamOptions?) {
    if (value == null) {
      stream = null
      files.delete(STREAM)
    } else {
      files.write(STREAM, value.toJson().toString())
      stream = value
    }
  }

  private fun writeLink(value: Link?, removed: Link?, erasing: Boolean) {
    val saved = JSONObject()
      .put("link", value?.toJson() ?: JSONObject.NULL)
      .put("removed", removed?.toJson() ?: JSONObject.NULL)
      .put("erasing", erasing)
    files.write(LINK, saved.toString())
    link = value
    this.removed = removed
    isErasing = erasing
  }

  private fun readJson(name: String): JSONObject? = files.read(name)?.let { runCatching { JSONObject(it) }.getOrNull() }

  private fun Link.toJson() = JSONObject()
    .put("alias", alias).put("deviceId", deviceId).put("hosts", JSONArray(hosts)).put("port", port).put("fingerprint", fingerprint)

  private fun parseLink(saved: JSONObject): Link? = runCatching {
    val hosts = saved.getJSONArray("hosts")
    Link(
      saved.getString("alias"),
      saved.getString("deviceId"),
      (0 until hosts.length()).map(hosts::getString),
      saved.getInt("port"),
      saved.getString("fingerprint")
    )
  }.getOrNull()

  private fun StreamOptions.toJson() = JSONObject().put("background", background).put(
    "texts",
    JSONObject()
      .put("channelStatus", texts.channelStatus).put("channelUpdates", texts.channelUpdates)
      .put("connected", texts.connected).put("reconnecting", texts.reconnecting)
      .put("answerReady", texts.answerReady).put("confirmationNeeded", texts.confirmationNeeded)
      .put("proposalOpen", texts.proposalOpen)
  )

  private fun parseStream(saved: JSONObject): StreamOptions? = runCatching {
    val texts = saved.getJSONObject("texts")
    StreamOptions(
      saved.getBoolean("background"),
      NotificationTexts(
        texts.getString("channelStatus"), texts.getString("channelUpdates"), texts.getString("connected"),
        texts.getString("reconnecting"), texts.getString("answerReady"), texts.getString("confirmationNeeded"),
        texts.optString("proposalOpen")
      )
    )
  }.getOrNull()

  private companion object {
    const val LINK = "link"
    const val STREAM = "stream"
  }
}
