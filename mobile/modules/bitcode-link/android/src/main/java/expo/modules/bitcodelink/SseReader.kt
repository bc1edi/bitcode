package expo.modules.bitcodelink

import java.io.IOException
import okio.BufferedSource

internal data class SseEvent(val id: String?, val name: String, val data: String)

/** Reads events one at a time. A line over the limit, or a stream cut inside a line, throws [IOException]. */
internal class SseReader(private val source: BufferedSource, private val maxLineBytes: Long = 256 * 1024) {
  fun next(): SseEvent? {
    var id: String? = null
    var name: String? = null
    var data: String? = null
    while (!source.exhausted()) {
      val line = source.readUtf8LineStrict(maxLineBytes)
      if (line.isEmpty()) {
        if (name != null && data != null) return SseEvent(id, name, data)
        id = null; name = null; data = null
        continue
      }
      val value = line.substringAfter(':', "").removePrefix(" ")
      when (line.substringBefore(':')) {
        "id" -> id = value
        "event" -> name = value
        "data" -> data = if (data == null) value else throw IOException("Unexpected second data line")
      }
    }
    return null
  }
}
