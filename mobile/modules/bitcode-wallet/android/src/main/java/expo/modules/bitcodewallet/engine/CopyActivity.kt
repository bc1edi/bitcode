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
import expo.modules.bitcodewallet.withoutSecrets
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** What the screen asks for: a password, new or not, and the file of the user or none. */
internal enum class CopyTask(val isNewPassword: Boolean, val file: FileUse, val lead: Int, val action: Int) {
  EXPORT(true, FileUse.CREATE, R.string.bitcode_wallet_copy_export_lead, R.string.bitcode_wallet_copy_save),
  IMPORT(false, FileUse.OPEN, R.string.bitcode_wallet_copy_import_lead, R.string.bitcode_wallet_copy_open),
  CHOOSE_PASSWORD(true, FileUse.NONE, R.string.bitcode_wallet_copy_computer_lead, R.string.bitcode_wallet_copy_computer_start),
  OPEN_STORED(false, FileUse.NONE, R.string.bitcode_wallet_copy_import_lead, R.string.bitcode_wallet_copy_open);

  enum class FileUse { NONE, OPEN, CREATE }
}

/** Some file apps offer less than what is asked for, and then the first use of the file reports the failure. */
private fun accessOf(task: CopyTask?) =
  if (task == CopyTask.EXPORT) Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION
  else Intent.FLAG_GRANT_READ_URI_PERMISSION

/**
 * It stays in memory: the Intent carries nothing. [onPassword] does the work that needs the password while the screen
 * waits, so nobody keeps it. An import has its document by then. An export asks for one only after that work, so a
 * failure leaves the files of the user alone.
 */
internal class CopyRequest(val task: CopyTask, val style: ScreenStyle, val onPassword: suspend CopyRequest.(password: String) -> Unit) {
  private val visit = ScreenVisit()
  var document: Uri? = null
  var isComplete = false

  fun attach(closeScreen: () -> Unit) = visit.arrive(closeScreen)

  /** Called once the screen has gone. */
  fun settle(failure: Throwable?) =
    visit.end(if (isComplete) null else failure ?: WalletFailure(WalletErrorCode.AUTH_CANCELLED))

  /** Gives back the access to the chosen file, which would otherwise last until the app is removed. */
  fun release(context: Context) {
    val document = document ?: return
    runCatching { context.contentResolver.releasePersistableUriPermission(document, accessOf(task)) }
  }

  suspend fun runOn(context: Context) = withContext(Dispatchers.Main) {
    if (current != null) fail(WalletErrorCode.WALLET_BUSY)
    current = this@CopyRequest
    try {
      visit.run { context.startActivity(Intent(context, CopyActivity::class.java)) }
      if (task.file != CopyTask.FileUse.NONE && document == null) fail(WalletErrorCode.AUTH_CANCELLED)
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
  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
  private var failure: Throwable? = null
  private var fields = emptyList<EditText>()
  private var isReadyToSave = false
  private lateinit var form: LinearLayout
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
    if (current.task.file == CopyTask.FileUse.OPEN) pick(Intent(Intent.ACTION_OPEN_DOCUMENT))
  }

  private fun buildScreen(task: CopyTask) {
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
    form = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
    content.addView(label(task.lead))
    val labels = listOf(R.string.bitcode_wallet_copy_password) + if (task.isNewPassword) listOf(R.string.bitcode_wallet_copy_repeat) else emptyList()
    fields = labels.mapIndexed { index, text -> passwordField(isLast = index == labels.lastIndex).also { field ->
      form.addView(label(text).apply { labelFor = field.id })
      form.addView(field)
    } }
    content.addView(form)
    findViewById<FrameLayout>(R.id.bitcode_wallet_body).addView(content)
    button.typeface = fonts.semiBold
    button.setText(task.action)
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
    val password = fields.first().text.toString()
    when {
      isReadyToSave -> pickTarget()
      !current.task.isNewPassword -> use(current, password)
      password.length < MIN_PASSWORD -> showNote(getString(R.string.bitcode_wallet_copy_short, MIN_PASSWORD))
      password != fields.last().text.toString() -> showNote(getString(R.string.bitcode_wallet_copy_different))
      else -> use(current, password)
    }
  }

  private fun use(current: CopyRequest, password: String) {
    clearPasswords()
    fields.forEach { it.isEnabled = false }
    scope.launch {
      try {
        // The work ends even if the user leaves: the request waits for it, and then removes its files.
        withContext(NonCancellable) { current.onPassword(current, password) }
      } catch (e: CancellationException) {
        throw e
      } catch (e: Throwable) {
        failure = e.withoutSecrets()
        finish()
        return@launch
      }
      if (current.task.file != CopyTask.FileUse.CREATE) complete() else {
        isReadyToSave = true
        form.visibility = View.GONE
        button.isEnabled = true
        pickTarget()
      }
    }
  }

  private fun pickTarget() = pick(Intent(Intent.ACTION_CREATE_DOCUMENT).putExtra(Intent.EXTRA_TITLE, FILE_NAME))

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
        request?.document = chosen
        // The permission of the picker ends with this screen, and the file is used after it.
        runCatching { contentResolver.takePersistableUriPermission(chosen, accessOf(request?.task)) }
        if (request?.task == CopyTask.EXPORT) complete() else fields.firstOrNull()?.requestFocus()
      }
      request?.task == CopyTask.IMPORT -> finish()
    }
  }

  private fun complete() {
    request?.isComplete = true
    finish()
  }

  private fun clearPasswords() = fields.forEach { it.text.clear() }

  private fun showNote(text: String) {
    note.visibility = View.VISIBLE
    note.setTextColor(getColor(R.color.bitcode_wallet_danger))
    note.text = text
  }

  override fun onDestroy() {
    clearPasswords()
    scope.coroutineContext[Job]?.invokeOnCompletion { request?.settle(failure) }
    scope.cancel()
    super.onDestroy()
  }

  private companion object {
    const val PICK = 1
    const val MIN_PASSWORD = 8
    const val MAX_PASSWORD = 128
    const val FILE_NAME = "bitcode-wallet.copy"
  }
}
