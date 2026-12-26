package expo.modules.bitcodewallet.vault

import java.security.SecureRandom

/** Asks for three words of the phrase, to know that the user wrote them down. */
internal class PhraseQuiz(private val phrase: Phrase, random: SecureRandom) {
  /** Zero-based and in order. */
  val positions: List<Int> = (0 until Bip39.WORD_COUNT).shuffled(random).take(QUESTIONS).sorted()
  private val solved = mutableSetOf<Int>()

  val isPassed get() = solved.containsAll(positions)

  /** Remembers the last answer: a word that was right and then changed is wrong again. */
  fun answer(position: Int, typed: CharArray): Boolean {
    require(position in positions)
    val word = Bip39.normalize(typed)
    val isRight = phrase.wordMatches(position, word)
    word.blank()
    if (isRight) solved += position else solved -= position
    return isRight
  }

  private companion object {
    const val QUESTIONS = 3
  }
}
