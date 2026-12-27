package expo.modules.bitcodewallet.vault

import android.app.Activity
import android.app.AlertDialog
import android.content.Context
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.View
import android.view.ViewGroup
import android.view.WindowInsets
import android.view.WindowManager
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import expo.modules.bitcodewallet.R
import expo.modules.bitcodewallet.WalletErrorCode
import expo.modules.bitcodewallet.WalletFailure
import expo.modules.bitcodewallet.withoutSecrets
import java.security.SecureRandom
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * Warning, twelve words, check of three words, and the typing of a phrase to restore.
 * The phrase lives only in this instance. Leaving the screen blanks it, and nothing of it is ever saved.
 */
internal class PhraseActivity : Activity() {
  private enum class Step { WARNING, WORDS, QUIZ, TYPING }

  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
  private val holder = PhraseHolder()
  private val leaveLater = Handler(Looper.getMainLooper())
  private val hideLater = Handler(Looper.getMainLooper())
  private var request: PhraseRequest? = null
  private var failure: Throwable? = null
  private var step = Step.WARNING
  private var cells = emptyList<WordCell>()
  private var fields = emptyList<WordField>()
  private var hasRestored = false
  private var isWorking = false
  private var isVisible = false
  private var hiddenSince = 0L
  private var leaveNotice: AlertDialog? = null

  private lateinit var fonts: PhraseFonts
  private lateinit var title: TextView
  private lateinit var scroll: ScrollView
  private lateinit var body: FrameLayout
  private lateinit var note: TextView
  private lateinit var button: Button

  override fun attachBaseContext(base: Context) =
    super.attachBaseContext(PhraseRequest.current()?.style?.applyTo(base) ?: base)

  override fun onCreate(savedInstanceState: Bundle?) {
    window.setFlags(WindowManager.LayoutParams.FLAG_SECURE, WindowManager.LayoutParams.FLAG_SECURE)
    // Without other apps drawn on top, nobody can cover the warning and leave only the button in sight.
    if (Build.VERSION.SDK_INT >= 31) window.setHideOverlayWindows(true)
    super.onCreate(savedInstanceState)
    val current = PhraseRequest.current()
    // After the death of the process Android reopens the screen, but nobody waits for it any more.
    if (current == null || savedInstanceState != null) {
      finish()
      return
    }
    request = current
    current.attach { finish() }
    buildFrame()
    when (current.task) {
      PhraseRequest.Task.RESTORE, PhraseRequest.Task.RECOVER -> showTyping()
      PhraseRequest.Task.CREATE, PhraseRequest.Task.SHOW -> showWarning()
    }
  }

  override fun onStart() {
    super.onStart()
    isVisible = true
    leaveLater.removeCallbacksAndMessages(null)
    // The timer sleeps with the processor, so the clock has the last word.
    if (hiddenSince != 0L && SystemClock.elapsedRealtime() - hiddenSince > PAUSE_MS) finish()
    hiddenSince = 0
  }

  /**
   * The words close at once. A half-typed phrase waits a little, because the user may be looking for the paper.
   * That works from the recent apps. The icon of the app closes this screen at once, because the main activity is
   * singleTask and Android removes what is above it.
   */
  override fun onStop() {
    super.onStop()
    isVisible = false
    if (isFinishing) return
    when (step) {
      Step.WORDS, Step.QUIZ -> finish()
      Step.WARNING, Step.TYPING -> {
        hiddenSince = SystemClock.elapsedRealtime()
        leaveLater.postDelayed({ finish() }, PAUSE_MS)
      }
    }
  }

  override fun onUserInteraction() {
    super.onUserInteraction()
    restartIdleTimer()
  }

  override fun onDestroy() {
    leaveLater.removeCallbacksAndMessages(null)
    hideLater.removeCallbacksAndMessages(null)
    leaveNotice?.dismiss()
    blankViews()
    holder.shut()
    val job = scope.coroutineContext[Job]
    // The work that writes the vault ends first, so the caller reads a settled state.
    job?.invokeOnCompletion { request?.settle(holder.hasReceived || hasRestored, failure) }
    scope.cancel()
    super.onDestroy()
  }

  @Deprecated("Deprecated in Java")
  override fun onBackPressed() {
    when {
      isWorking -> Unit
      step == Step.QUIZ -> showWords()
      holder.hasReceived -> work { if (isConfirmed()) finish() else showLeaveNotice() }
      else -> finish()
    }
  }

  /** The wallet exists from the moment the words are shown, even if the user leaves before the check. */
  private fun showLeaveNotice() {
    val notice = AlertDialog.Builder(this)
      .setTitle(R.string.bitcode_wallet_leave_title)
      .setMessage(R.string.bitcode_wallet_leave_why)
      .setPositiveButton(R.string.bitcode_wallet_leave_stay, null)
      .setNegativeButton(R.string.bitcode_wallet_leave) { _, _ -> finish() }
      .show()
    listOf(AlertDialog.BUTTON_POSITIVE, AlertDialog.BUTTON_NEGATIVE).forEach {
      notice.getButton(it).setTextColor(getColor(R.color.bitcode_wallet_ink))
    }
    leaveNotice = notice
  }

  private fun buildFrame() {
    setContentView(R.layout.bitcode_wallet_phrase)
    fonts = PhraseFonts(this)
    title = findViewById(R.id.bitcode_wallet_title)
    scroll = findViewById(R.id.bitcode_wallet_scroll)
    body = findViewById(R.id.bitcode_wallet_body)
    note = findViewById(R.id.bitcode_wallet_note)
    button = findViewById(R.id.bitcode_wallet_button)
    val root = findViewById<View>(R.id.bitcode_wallet_root)
    root.keepPrivate()
    applyFonts(root)
    keepClearOfSystemBars(root)
    @Suppress("DEPRECATION")
    findViewById<View>(R.id.bitcode_wallet_back).setOnClickListener { onBackPressed() }
  }

  private fun keepClearOfSystemBars(root: View) {
    if (Build.VERSION.SDK_INT < 30) return
    @Suppress("DEPRECATION")
    window.setDecorFitsSystemWindows(false)
    root.setOnApplyWindowInsetsListener { view, insets ->
      val edges = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout() or WindowInsets.Type.ime())
      view.setPadding(edges.left, edges.top, edges.right, edges.bottom)
      WindowInsets.CONSUMED
    }
  }

  private fun applyFonts(view: View) {
    if (view is TextView) view.typeface = if (view.typeface?.isBold == true) fonts.semiBold else fonts.regular
    if (view is ViewGroup) for (index in 0 until view.childCount) applyFonts(view.getChildAt(index))
  }

  private fun show(next: Step, titleText: Int, content: View, buttonText: Int, onButton: () -> Unit) {
    step = next
    title.setText(titleText)
    body.removeAllViews()
    body.addView(content)
    scroll.scrollTo(0, 0)
    button.setText(buttonText)
    button.setCompoundDrawablesRelative(null, null, null, null)
    button.setPadding(0, 0, 0, 0)
    button.isEnabled = true
    button.setOnClickListener { onButton() }
    showNote(null)
    // Writing twelve words takes longer than the screen timeout.
    if (next == Step.WARNING) window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    else window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    restartIdleTimer()
  }

  /** A phone left on a table must not show the words, nor stay awake because of them. */
  private fun restartIdleTimer() {
    hideLater.removeCallbacksAndMessages(null)
    if (step != Step.WARNING) hideLater.postDelayed(::hideWords, idleMs)
  }

  /** Back to the warning, where the words need a new unlock. A phrase being typed cannot be kept, so its screen closes. */
  private fun hideWords() {
    if (step == Step.TYPING) return finish()
    blankViews()
    holder.clear()
    showWarning()
    showNote(R.string.bitcode_wallet_words_hidden)
  }

  private fun showNote(text: Int?, isError: Boolean = false) = showText(text?.let(::getString), isError)

  private fun showUnlisted(word: WordField) {
    word.setMark(WordField.Mark.WRONG)
    showText(getString(R.string.bitcode_wallet_unlisted, word.position + 1), isError = true)
  }

  private fun showText(text: String?, isError: Boolean) {
    note.visibility = if (text == null) View.GONE else View.VISIBLE
    note.setTextColor(getColor(if (isError) R.color.bitcode_wallet_danger else R.color.bitcode_wallet_body))
    note.text = text
  }

  private fun inflate(layout: Int): View = layoutInflater.inflate(layout, body, false).also(::applyFonts)

  private fun showWarning() {
    show(Step.WARNING, R.string.bitcode_wallet_phrase_title, inflate(R.layout.bitcode_wallet_warning), R.string.bitcode_wallet_show_words) {
      work { openPhrase() }
    }
    val eye = getDrawable(R.drawable.bitcode_wallet_eye)?.mutate()?.apply {
      setTint(getColor(R.color.bitcode_wallet_on_accent))
      setBounds(0, 0, dp(22), dp(22))
    }
    button.setCompoundDrawablesRelative(eye, null, null, null)
    button.post(::centreButtonIcon)
    showNote(if (Build.VERSION.SDK_INT >= 30) R.string.bitcode_wallet_asks_unlock else R.string.bitcode_wallet_asks_pin)
  }

  /** A button draws its icon at the edge: equal margins bring icon and text together in the middle. */
  private fun centreButtonIcon() {
    val content = button.paint.measureText(button.text.toString()) + dp(22) + button.compoundDrawablePadding
    val side = ((button.width - content) / 2).toInt().coerceAtLeast(0)
    button.setPadding(side, 0, side, 0)
  }

  private suspend fun openPhrase() {
    val current = request ?: return
    val unlocker = DeviceUnlocker(this, current.style)
    val isNew = current.task == PhraseRequest.Task.CREATE && !holder.hasReceived
    if (isNew) current.vault.create(unlocker, current.onPhrase, holder::put)
    else current.vault.open(UnlockReason.SHOW, unlocker, holder::put)
    showWords()
  }

  private fun showWords() {
    val phrase = holder.phrase ?: return finish()
    blankViews()
    cells = List(Bip39.WORD_COUNT) { WordCell(this, it, phrase.copyWord(it), fonts) }
    val content = inflate(R.layout.bitcode_wallet_words)
    content.findViewById<ViewGroup>(R.id.bitcode_wallet_grid).addView(columnsOf(this, cells, columns = 2, rowGap = 8))
    show(Step.WORDS, R.string.bitcode_wallet_phrase_title, content, R.string.bitcode_wallet_words_written) {
      work { if (isConfirmed()) finish() else showQuiz() }
    }
    // Before Android 11 the system screen for the PIN may still be closing. If this one does not come back, it goes.
    if (!isVisible) leaveLater.postDelayed({ finish() }, RETURN_MS)
  }

  private suspend fun isConfirmed(): Boolean {
    val vault = request?.vault ?: return false
    return withContext(Dispatchers.IO) { vault.state(probeKey = false) } == VaultState.READY
  }

  private fun showQuiz() {
    val phrase = holder.phrase ?: return finish()
    blankViews()
    val quiz = PhraseQuiz(phrase, SecureRandom())
    val content = inflate(R.layout.bitcode_wallet_quiz) as LinearLayout
    fields = quiz.positions.map { WordField(this, it, fonts, isCompact = false) }
    fields.forEach { word ->
      content.addView(labelOf(word))
      content.addView(word)
      word.onChange = {
        restartIdleTimer()
        val isRight = answer(quiz, word)
        word.setMark(if (isRight) WordField.Mark.RIGHT else WordField.Mark.NONE)
        button.isEnabled = quiz.isPassed
      }
      word.onLeave = {
        if (word.field.length() > 0 && !answer(quiz, word)) word.setMark(WordField.Mark.WRONG)
      }
    }
    val confirm = { work { confirmPhrase() } }
    fields.chain { if (quiz.isPassed) confirm() }
    show(Step.QUIZ, R.string.bitcode_wallet_quiz_title, content, R.string.bitcode_wallet_confirm) { confirm() }
    button.isEnabled = false
    fields.first().field.requestFocus()
  }

  private fun answer(quiz: PhraseQuiz, word: WordField): Boolean {
    val typed = word.field.copyLetters()
    return quiz.answer(word.position, typed).also { typed.blank() }
  }

  private fun labelOf(word: WordField) = (inflate(R.layout.bitcode_wallet_label) as TextView).apply {
    text = getString(R.string.bitcode_wallet_word_number, word.position + 1)
    labelFor = word.field.id
  }

  private suspend fun confirmPhrase() {
    val vault = request?.vault ?: return
    withContext(Dispatchers.IO) { vault.markConfirmed() }
    finish()
  }

  private fun showTyping() {
    val content = inflate(R.layout.bitcode_wallet_typing)
    fields = List(Bip39.WORD_COUNT) { WordField(this, it, fonts, isCompact = true) }
    fields.forEach { word ->
      word.onChange = {
        restartIdleTimer()
        word.setMark(WordField.Mark.NONE)
        showNote(null)
        button.isEnabled = fields.none { it.field.length() == 0 }
      }
      word.onLeave = { if (word.field.length() > 0 && !isListed(word)) showUnlisted(word) }
    }
    fields.chain { if (button.isEnabled) work { restorePhrase() } }
    // Three columns cut the longest words when the text is large or the screen narrow.
    val isTight = resources.configuration.fontScale > 1.1f || resources.configuration.screenWidthDp < 390
    content.findViewById<ViewGroup>(R.id.bitcode_wallet_grid).addView(columnsOf(this, fields, columns = if (isTight) 2 else 3, rowGap = 8))
    show(Step.TYPING, R.string.bitcode_wallet_restore_title, content, R.string.bitcode_wallet_restore) { work { restorePhrase() } }
    button.isEnabled = false
  }

  private fun isListed(word: WordField): Boolean {
    val typed = word.field.copyLetters()
    val normalized = Bip39.normalize(typed)
    return (Bip39.indexOf(normalized) >= 0).also { typed.blank(); normalized.blank() }
  }

  private suspend fun restorePhrase() {
    val current = request ?: return
    val unlisted = fields.firstOrNull { !isListed(it) }
    if (unlisted != null) {
      unlisted.field.requestFocus()
      showUnlisted(unlisted)
      return
    }
    val words = fields.map { word ->
      val typed = word.field.copyLetters()
      Bip39.normalize(typed).also { typed.blank() }
    }
    try {
      val unlocker = DeviceUnlocker(this, current.style)
      failure = null
      if (current.task == PhraseRequest.Task.RECOVER) current.vault.recover(words, unlocker, current.onPhrase) { hasRestored = true }
      else current.vault.restore(words, unlocker, onPhrase = { phrase ->
        current.onPhrase(phrase)
        hasRestored = true
      })
      finish()
    } finally {
      words.forEach(CharArray::blank)
    }
  }

  /** One action at a time. What the user can repeat stays on the screen; any other failure goes back to the app. */
  private fun work(action: suspend () -> Unit) {
    if (isWorking) return
    isWorking = true
    scope.launch {
      try {
        action()
      } catch (e: CancellationException) {
        throw e
      } catch (e: Throwable) {
        report(e.withoutSecrets())
      } finally {
        isWorking = false
      }
    }
  }

  private fun report(e: Throwable) {
    val code = (e as? WalletFailure)?.code
    when {
      code == WalletErrorCode.AUTH_CANCELLED -> showNote(R.string.bitcode_wallet_not_unlocked)
      code == WalletErrorCode.PHRASE_INVALID && (e as WalletFailure).detail == WalletVault.OTHER_WALLET -> {
        // The user can correct the words. Leaving instead tells the app why nothing changed.
        failure = e
        showNote(R.string.bitcode_wallet_other_wallet, isError = true)
      }
      code == WalletErrorCode.PHRASE_INVALID -> showNote(R.string.bitcode_wallet_wrong_checksum, isError = true)
      // The words are right and only the note about it was not saved: the user can try again.
      step == Step.QUIZ -> showNote(R.string.bitcode_wallet_not_saved, isError = true)
      else -> {
        failure = e
        finish()
      }
    }
  }

  private fun blankViews() {
    cells.forEach(WordCell::blank)
    fields.forEach(WordField::blank)
    cells = emptyList()
    fields = emptyList()
  }

  companion object {
    /** Enough to write twelve words slowly without touching the phone. Device tests shorten it. */
    var idleMs = 180_000L
    /** Then the request ends, so a forgotten screen does not keep the wallet busy. */
    private const val PAUSE_MS = 120_000L
    private const val RETURN_MS = 3_000L
  }
}
