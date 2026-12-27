package expo.modules.bitcodewallet.vault

import android.annotation.SuppressLint
import android.content.Context
import android.os.Build
import android.text.InputFilter
import android.text.InputType
import android.text.TextUtils
import android.view.ActionMode
import android.view.DragEvent
import android.view.Menu
import android.view.MenuItem
import android.view.View
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import android.view.inputmethod.EditorInfo
import android.view.textclassifier.TextClassifier
import android.widget.EditText
import android.widget.TextView
import androidx.annotation.RequiresApi

/** Keeps a view away from autofill, content capture, saved state and accessibility services that are not assistive tools. */
internal fun View.keepPrivate() {
  isSaveEnabled = false
  isSaveFromParentEnabled = false
  if (Build.VERSION.SDK_INT >= 26) importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS
  if (Build.VERSION.SDK_INT >= 30) importantForContentCapture = View.IMPORTANT_FOR_CONTENT_CAPTURE_NO_EXCLUDE_DESCENDANTS
  if (Build.VERSION.SDK_INT >= 34) setAccessibilityDataSensitive(View.ACCESSIBILITY_DATA_SENSITIVE_YES)
}

/** Draws one word of the phrase and never tells the system what it is. */
@SuppressLint("ViewConstructor", "AppCompatCustomView")
internal class SecretWordView(context: Context, private val word: CharArray) : TextView(context) {
  init {
    keepPrivate()
    importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
    // This overload draws from the array itself, so blanking the array blanks the text.
    setText(word, 0, word.size)
  }

  fun blank() {
    word.blank()
    invalidate()
  }

  override fun onInitializeAccessibilityNodeInfo(info: AccessibilityNodeInfo) {
    super.onInitializeAccessibilityNodeInfo(info)
    info.text = null
  }

  override fun onPopulateAccessibilityEvent(event: AccessibilityEvent) {
    super.onPopulateAccessibilityEvent(event)
    event.text.clear()
  }
}

/** A field for one word: no suggestions, learning, clipboard, autofill or spoken content. */
@SuppressLint("ViewConstructor", "AppCompatCustomView")
internal class SecretField(context: Context) : EditText(context) {
  var onSpace: () -> Unit = {}

  init {
    keepPrivate()
    // Keyboards neither suggest nor learn in a visible password. The flag below asks for the same from Android 8.
    inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
    var options = EditorInfo.IME_FLAG_NO_EXTRACT_UI or EditorInfo.IME_FLAG_NO_FULLSCREEN
    if (Build.VERSION.SDK_INT >= 26) options = options or EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING
    imeOptions = options
    filters = arrayOf(InputFilter { source, start, end, _, _, _ -> lettersOf(source, start, end) }, InputFilter.LengthFilter(MAX_LETTERS))
    // Selecting a word would hand it to the text classifier of the system, which skips only hidden passwords.
    if (Build.VERSION.SDK_INT >= 26) setTextClassifier(TextClassifier.NO_OP)
    isLongClickable = false
    customSelectionActionModeCallback = NoActions
    customInsertionActionModeCallback = NoActions
  }

  /** The caller blanks the copy. */
  fun copyLetters(): CharArray = CharArray(length()).also { TextUtils.getChars(text, 0, it.size, it, 0) }

  /** The buffer of the field keeps old characters after a deletion, so they are overwritten first. */
  fun blank() {
    val length = length()
    filters = emptyArray()
    text.replace(0, length, "*".repeat(length))
    text.clear()
  }

  /** Null accepts the typed text as it is. A space, typed or added by the keyboard, moves to the next word. */
  private fun lettersOf(source: CharSequence, start: Int, end: Int): CharSequence? {
    val typed = source.subSequence(start, end)
    if (typed.all(Char::isLetter)) return null
    if (typed.any(Char::isWhitespace) && (typed.any(Char::isLetter) || length() > 0)) post { onSpace() }
    return typed.filter(Char::isLetter)
  }

  /** Copy, cut, paste and share, also from a hardware keyboard. */
  override fun onTextContextMenuItem(id: Int) = true

  override fun onDragEvent(event: DragEvent) = false

  @RequiresApi(26)
  override fun getAutofillType() = AUTOFILL_TYPE_NONE

  override fun onInitializeAccessibilityNodeInfo(info: AccessibilityNodeInfo) {
    super.onInitializeAccessibilityNodeInfo(info)
    info.text = null
    info.isPassword = true
  }

  override fun onPopulateAccessibilityEvent(event: AccessibilityEvent) {
    super.onPopulateAccessibilityEvent(event)
    event.text.clear()
  }

  override fun sendAccessibilityEventUnchecked(event: AccessibilityEvent) {
    if (event.eventType !in SPELLING_EVENTS) super.sendAccessibilityEventUnchecked(event)
  }

  private object NoActions : ActionMode.Callback {
    override fun onCreateActionMode(mode: ActionMode, menu: Menu) = false
    override fun onPrepareActionMode(mode: ActionMode, menu: Menu) = false
    override fun onActionItemClicked(mode: ActionMode, item: MenuItem) = false
    override fun onDestroyActionMode(mode: ActionMode) = Unit
  }

  private companion object {
    const val MAX_LETTERS = 16
    /** They carry the text before and after each letter. */
    val SPELLING_EVENTS = setOf(
      AccessibilityEvent.TYPE_VIEW_TEXT_CHANGED,
      AccessibilityEvent.TYPE_VIEW_TEXT_SELECTION_CHANGED,
      AccessibilityEvent.TYPE_VIEW_TEXT_TRAVERSED_AT_MOVEMENT_GRANULARITY
    )
  }
}
