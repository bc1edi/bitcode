package expo.modules.bitcodewallet.vault

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.text.Editable
import android.text.TextWatcher
import android.view.Gravity
import android.view.View
import android.view.accessibility.AccessibilityManager
import android.view.inputmethod.EditorInfo
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import expo.modules.bitcodewallet.R

/** The fonts that Expo copies into the assets of the app, or those of the system without them. */
internal class PhraseFonts(context: Context) {
  val regular = load(context, "Inter-Regular", Typeface.DEFAULT)
  val semiBold = load(context, "Inter-SemiBold", Typeface.DEFAULT_BOLD)

  private fun load(context: Context, name: String, fallback: Typeface): Typeface =
    try { Typeface.createFromAsset(context.assets, "fonts/$name.ttf") } catch (e: RuntimeException) { fallback }
}

internal fun Context.dp(value: Int) = (value * resources.displayMetrics.density + 0.5f).toInt()

private fun Context.box(radius: Int, border: Int, width: Int) = GradientDrawable().apply {
  setColor(getColor(R.color.bitcode_wallet_card))
  cornerRadius = dp(radius).toFloat()
  setStroke(dp(width), getColor(border))
}

private fun Context.numberView(position: Int, fonts: PhraseFonts) = TextView(this).apply {
  text = (position + 1).toString()
  textSize = 14f
  typeface = fonts.regular
  gravity = Gravity.END
  minWidth = dp(18)
  setTextColor(getColor(R.color.bitcode_wallet_body))
  importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
}

/**
 * One numbered word. TalkBack reads only the number: the word is spoken when the user asks for it with a double tap,
 * so moving a finger over the screen does not tell the phrase to whoever is nearby.
 */
@SuppressLint("ViewConstructor")
internal class WordCell(context: Context, position: Int, private val word: CharArray, fonts: PhraseFonts) : LinearLayout(context) {
  private val secret = SecretWordView(context, word).apply {
    textSize = 16f
    typeface = fonts.semiBold
    setTextColor(context.getColor(R.color.bitcode_wallet_ink))
  }

  init {
    keepPrivate()
    gravity = Gravity.CENTER_VERTICAL
    minimumHeight = context.dp(56)
    setPadding(context.dp(14), 0, context.dp(14), 0)
    background = context.box(radius = 12, border = R.color.bitcode_wallet_line_strong, width = 1)
    addView(context.numberView(position, fonts))
    addView(secret, LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT).apply { marginStart = context.dp(12) })
    contentDescription = context.getString(R.string.bitcode_wallet_word_hidden, position + 1)
    importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_YES
    isSoundEffectsEnabled = false
    // TalkBack can start while the words are already on the screen.
    val accessibility = context.getSystemService(AccessibilityManager::class.java)
    setOnClickListener { if (accessibility.isTouchExplorationEnabled) speak() }
  }

  fun blank() = secret.blank()

  @Suppress("DEPRECATION")
  private fun speak() = announceForAccessibility(String(word))
}

/** A box to type one word, with its result in words and not only in colour. */
@SuppressLint("ViewConstructor")
internal class WordField(context: Context, val position: Int, fonts: PhraseFonts, isCompact: Boolean) : LinearLayout(context) {
  enum class Mark { NONE, RIGHT, WRONG }

  var onChange: () -> Unit = {}
  var onLeave: () -> Unit = {}
  val field = SecretField(context)
  private val radius = if (isCompact) 12 else 16
  private val label = context.getString(R.string.bitcode_wallet_word_number, position + 1)
  private val icon = ImageView(context)
  private val status = TextView(context)
  private var mark = Mark.NONE
  private var isBlanking = false

  init {
    keepPrivate()
    gravity = Gravity.CENTER_VERTICAL
    minimumHeight = context.dp(if (isCompact) 48 else 56)
    val side = context.dp(if (isCompact) 8 else 16)
    setPadding(side, 0, side, 0)
    if (isCompact) addView(context.numberView(position, fonts))
    addField(fonts, isCompact)
    if (!isCompact) addStatus(fonts)
    setOnClickListener { field.requestFocus() }
    importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
    setMark(Mark.NONE)
  }

  fun setMark(next: Mark) {
    mark = next
    val hasMark = next != Mark.NONE
    icon.visibility = if (hasMark) View.VISIBLE else View.GONE
    status.visibility = icon.visibility
    if (hasMark) {
      val isRight = next == Mark.RIGHT
      icon.setImageResource(if (isRight) R.drawable.bitcode_wallet_check else R.drawable.bitcode_wallet_alert)
      icon.setColorFilter(context.getColor(if (isRight) R.color.bitcode_wallet_success else R.color.bitcode_wallet_danger))
      status.setText(if (isRight) R.string.bitcode_wallet_word_right else R.string.bitcode_wallet_word_wrong)
    }
    describe()
    drawBorder()
  }

  fun blank() {
    isBlanking = true
    field.blank()
  }

  private fun addField(fonts: PhraseFonts, isCompact: Boolean) {
    field.id = View.generateViewId()
    field.background = null
    field.setPadding(0, 0, 0, 0)
    field.typeface = if (isCompact) fonts.semiBold else fonts.regular
    field.textSize = if (isCompact) 15f else 16f
    field.setTextColor(context.getColor(R.color.bitcode_wallet_ink))
    field.minHeight = minimumHeight
    field.addTextChangedListener(object : TextWatcher {
      override fun beforeTextChanged(text: CharSequence?, start: Int, count: Int, after: Int) = Unit
      override fun onTextChanged(text: CharSequence?, start: Int, before: Int, count: Int) = Unit
      override fun afterTextChanged(text: Editable?) { if (!isBlanking) onChange() }
    })
    field.setOnFocusChangeListener { _, hasFocus ->
      if (!hasFocus && !isBlanking) onLeave()
      drawBorder()
    }
    addView(field, LayoutParams(0, LayoutParams.WRAP_CONTENT, 1f).apply { if (isCompact) marginStart = context.dp(6) })
  }

  private fun addStatus(fonts: PhraseFonts) {
    addView(icon, LayoutParams(context.dp(20), context.dp(20)).apply { marginStart = context.dp(10) })
    status.textSize = 14f
    status.typeface = fonts.regular
    status.setTextColor(context.getColor(R.color.bitcode_wallet_ink))
    status.accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
    addView(status, LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT).apply { marginStart = context.dp(10) })
  }

  private fun describe() {
    val result = when {
      mark == Mark.RIGHT -> R.string.bitcode_wallet_word_right
      mark == Mark.WRONG -> R.string.bitcode_wallet_word_wrong
      field.length() == 0 -> R.string.bitcode_wallet_word_empty
      else -> R.string.bitcode_wallet_word_filled
    }
    field.contentDescription = "$label, ${context.getString(result)}"
  }

  private fun drawBorder() {
    val color = when {
      mark == Mark.WRONG -> R.color.bitcode_wallet_danger
      field.hasFocus() -> R.color.bitcode_wallet_accent
      else -> R.color.bitcode_wallet_line_strong
    }
    background = context.box(radius, color, width = if (color == R.color.bitcode_wallet_line_strong) 1 else 2)
  }
}

/** Enter and space go to the next word in the order of the numbers, whatever the columns. */
internal fun List<WordField>.chain(onDone: () -> Unit) = forEachIndexed { index, word ->
  val next = getOrNull(index + 1)
  val goOn = { if (next != null) next.field.requestFocus() else onDone() }
  word.field.imeOptions = word.field.imeOptions or if (next != null) EditorInfo.IME_ACTION_NEXT else EditorInfo.IME_ACTION_DONE
  next?.let { word.field.nextFocusForwardId = it.field.id }
  word.field.onSpace = { goOn() }
  word.field.setOnEditorActionListener { _, _, _ -> goOn(); true }
}

/** Fills the columns from top to bottom, like the numbers on a sheet of paper. */
internal fun columnsOf(context: Context, cells: List<View>, columns: Int, rowGap: Int): LinearLayout = LinearLayout(context).apply {
  val rows = (cells.size + columns - 1) / columns
  cells.chunked(rows).forEachIndexed { index, column ->
    val stack = LinearLayout(context).apply { orientation = LinearLayout.VERTICAL }
    column.forEachIndexed { row, cell ->
      val size = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT)
      stack.addView(cell, size.apply { if (row > 0) topMargin = context.dp(rowGap) })
    }
    addView(stack, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply { if (index > 0) marginStart = context.dp(12) })
  }
}
