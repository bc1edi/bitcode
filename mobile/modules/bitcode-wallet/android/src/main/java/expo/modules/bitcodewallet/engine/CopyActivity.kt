package expo.modules.bitcodewallet.engine

import android.annotation.SuppressLint
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.text.Editable
import android.text.InputFilter
import android.text.InputType
import android.text.TextWatcher
import android.view.View
import android.view.WindowInsets
import android.view.WindowManager
import android.view.inputmethod.EditorInfo
import android.widget.Button
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import expo.modules.bitcodewallet.R
import expo.modules.bitcodewallet.WalletErrorCode
import expo.modules.bitcodewallet.WalletFailure
import expo.modules.bitcodewallet.vault.PhraseFonts
import expo.modules.bitcodewallet.vault.ScreenStyle
import expo.modules.bitcodewallet.vault.ScreenVisit
import expo.modules.bitcodewallet.vault.dp
import expo.modules.bitcodewallet.vault.keepPrivate
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** Some file apps offer less than what is asked for, and then the first use of the file reports the failure. */
private fun accessOf(task: CopyRequest.Task?) =
  if (task == CopyRequest.Task.EXPORT) Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION
  else Intent.FLAG_GRANT_READ_URI_PERMISSION

/** What the user chose. rgb-lib accepts the password only as a String. */
internal class CopyChoice(val document: Uri, val password: String)

/** It stays in memory: the Intent carries nothing. */
internal class CopyRequest(val task: Task, val style: ScreenStyle) {
  enum class Task { EXPORT, IMPORT }

  private val visit = ScreenVisit()
  var choice: CopyChoice? = null

  fun attach(closeScreen: () -> Unit) = visit.arrive(closeScreen)

  /** Called once the screen has gone. */
  fun settle(failure: WalletFailure?) =
    visit.end(if (choice == null) failure ?: WalletFailure(WalletErrorCode.AUTH_CANCELLED) else null)

  /** Gives back the access to the chosen file, which would otherwise last until the app is removed. */
  fun release(context: Context) {
    val document = choice?.document ?: return
    runCatching { context.contentResolver.releasePersistableUriPermission(document, accessOf(task)) }
  }

  suspend fun runOn(context: Context): CopyChoice = withContext(Dispatchers.Main) {
    if (current != null) fail(WalletErrorCode.WALLET_BUSY)
    current = this@CopyRequest
    try {
      visit.run { context.startActivity(Intent(context, CopyActivity::class.java)) }
      choice ?: fail(WalletErrorCode.AUTH_CANCELLED)
    } finally {
      current = null
    }
  }

  companion object {
    /** Main thread only. */
    var current: CopyRequest? = null
      private set
  }
}

/** Asks for the password of the encrypted copy and for its file, with the picker of the system. */
internal class CopyActivity : Activity() {
  private var request: CopyRequest? = null
  private var document: Uri? = null
  private var failure: WalletFailure? = null
  private var fields = emptyList<EditText>()
  private lateinit var fonts: PhraseFonts
  private lateinit var note: TextView
  private lateinit var button: Button

  override fun attachBaseContext(base: Context) =
    super.attachBaseContext(CopyRequest.current?.style?.applyTo(base) ?: base)

  override fun onCreate(savedInstanceState: Bundle?) {
    window.setFlags(WindowManager.LayoutParams.FLAG_SECURE, WindowManager.LayoutParams.FLAG_SECURE)
    // Without other apps drawn on top, nobody can cover the fields and collect the password.
    if (Build.VERSION.SDK_INT >= 31) window.setHideOverlayWindows(true)
    super.onCreate(savedInstanceState)
    val current = CopyRequest.current
    // After the death of the process Android reopens the screen, but nobody waits for it any more.
    if (current == null || savedInstanceState != null) {
      finish()
      return
    }
    request = current
    current.attach { finish() }
    buildScreen(current.task)
    if (current.task == CopyRequest.Task.IMPORT) pick(Intent(Intent.ACTION_OPEN_DOCUMENT))
  }

  private fun buildScreen(task: CopyRequest.Task) {
    val isExport = task == CopyRequest.Task.EXPORT
    setContentView(R.layout.bitcode_wallet_phrase)
    fonts = PhraseFonts(this)
    note = findViewById(R.id.bitcode_wallet_note)
    button = findViewById(R.id.bitcode_wallet_button)
    findViewById<View>(R.id.bitcode_wallet_back).setOnClickListener { finish() }
    findViewById<TextView>(R.id.bitcode_wallet_title).apply {
      typeface = fonts.semiBold
      setText(R.string.bitcode_wallet_copy_title)
    }
    val content = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
    content.addView(label(if (isExport) R.string.bitcode_wallet_copy_export_lead else R.string.bitcode_wallet_copy_import_lead))
    val labels = listOf(R.string.bitcode_wallet_copy_password) + if (isExport) listOf(R.string.bitcode_wallet_copy_repeat) else emptyList()
    fields = labels.mapIndexed { index, text -> passwordField(isLast = index == labels.lastIndex).also { field ->
      content.addView(label(text).apply { labelFor = field.id })
      content.addView(field)
    } }
    findViewById<FrameLayout>(R.id.bitcode_wallet_body).addView(content)
    button.typeface = fonts.semiBold
    button.setText(if (isExport) R.string.bitcode_wallet_copy_save else R.string.bitcode_wallet_copy_open)
    button.isEnabled = false
    button.setOnClickListener { proceed() }
    if (Build.VERSION.SDK_INT >= 30) {
      findViewById<View>(R.id.bitcode_wallet_root).setOnApplyWindowInsetsListener { view, insets ->
        val edges = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout() or WindowInsets.Type.ime())
        view.setPadding(edges.left, edges.top, edges.right, edges.bottom)
        WindowInsets.CONSUMED
      }
    }
  }

  private fun label(text: Int) = (layoutInflater.inflate(R.layout.bitcode_wallet_label, null) as TextView).apply {
    typeface = fonts.regular
    setPadding(0, dp(16), 0, 0)
    setText(text)
  }

  @SuppressLint("SetTextI18n")
  private fun passwordField(isLast: Boolean) = EditText(this).apply {
    id = View.generateViewId()
    keepPrivate()
    inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
    var options = (if (isLast) EditorInfo.IME_ACTION_DONE else EditorInfo.IME_ACTION_NEXT) or EditorInfo.IME_FLAG_NO_EXTRACT_UI
    if (Build.VERSION.SDK_INT >= 26) options = options or EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING
    imeOptions = options
    filters = arrayOf(InputFilter.LengthFilter(MAX_PASSWORD))
    setTextColor(getColor(R.color.bitcode_wallet_ink))
    setOnEditorActionListener { _, action, _ -> (action == EditorInfo.IME_ACTION_DONE && button.isEnabled).also { if (it) proceed() } }
    addTextChangedListener(object : TextWatcher {
      override fun beforeTextChanged(text: CharSequence, start: Int, count: Int, after: Int) = Unit
      override fun onTextChanged(text: CharSequence, start: Int, before: Int, count: Int) = Unit
      override fun afterTextChanged(text: Editable) {
        note.visibility = View.GONE
        button.isEnabled = fields.all { it.length() > 0 }
      }
    })
  }

  private fun proceed() {
    val current = request ?: return
    if (current.task == CopyRequest.Task.IMPORT) {
      settle()
      return
    }
    val (first, second) = fields.map { it.text.toString() }
    when {
      first.length < MIN_PASSWORD -> showNote(getString(R.string.bitcode_wallet_copy_short, MIN_PASSWORD))
      first != second -> showNote(getString(R.string.bitcode_wallet_copy_different))
      else -> pick(Intent(Intent.ACTION_CREATE_DOCUMENT).putExtra(Intent.EXTRA_TITLE, FILE_NAME))
    }
  }

  private fun pick(intent: Intent) {
    // Other apps can give a copy any type, so all files are shown.
    val type = if (intent.action == Intent.ACTION_CREATE_DOCUMENT) "application/octet-stream" else "*/*"
    try {
      @Suppress("DEPRECATION")
      startActivityForResult(intent.addCategory(Intent.CATEGORY_OPENABLE).setType(type), PICK)
    } catch (e: ActivityNotFoundException) {
      failure = WalletFailure(WalletErrorCode.STORAGE_FAILED, "no file picker")
      finish()
    }
  }

  @Deprecated("Deprecated in Java")
  override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
    val chosen = data?.data.takeIf { requestCode == PICK && resultCode == RESULT_OK }
    when {
      chosen != null -> {
        document = chosen
        // The permission of the picker ends with this screen, and the file is used after it.
        runCatching { contentResolver.takePersistableUriPermission(chosen, accessOf(request?.task)) }
        if (request?.task == CopyRequest.Task.EXPORT) settle() else fields.firstOrNull()?.requestFocus()
      }
      request?.task == CopyRequest.Task.IMPORT -> finish()
    }
  }

  private fun settle() {
    val chosen = document ?: return
    request?.choice = CopyChoice(chosen, fields.first().text.toString())
    finish()
  }

  private fun showNote(text: String) {
    note.visibility = View.VISIBLE
    note.setTextColor(getColor(R.color.bitcode_wallet_danger))
    note.text = text
  }

  override fun onDestroy() {
    fields.forEach { it.text.clear() }
    request?.settle(failure)
    super.onDestroy()
  }

  private companion object {
    const val PICK = 1
    const val MIN_PASSWORD = 8
    const val MAX_PASSWORD = 128
    const val FILE_NAME = "bitcode-wallet.copy"
  }
}
