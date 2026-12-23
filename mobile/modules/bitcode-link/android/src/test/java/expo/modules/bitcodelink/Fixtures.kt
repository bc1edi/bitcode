package expo.modules.bitcodelink

import java.io.File
import org.json.JSONArray
import org.json.JSONObject

/** The examples both sides of the protocol test against: tests/fixtures/mobile at the root of the repository. */
internal object Fixtures {
  private val directory = generateSequence(File("").absoluteFile) { it.parentFile }
    .map { File(it, "tests/fixtures/mobile") }
    .first { it.isDirectory }

  fun text(name: String): String = File(directory, name).readText()
  fun json(name: String) = JSONObject(text(name))
  fun list(name: String): List<JSONObject> = JSONArray(text(name)).objects()
}
