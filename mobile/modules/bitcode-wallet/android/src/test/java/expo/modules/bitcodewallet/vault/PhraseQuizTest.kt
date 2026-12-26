package expo.modules.bitcodewallet.vault

import java.security.SecureRandom
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class PhraseQuizTest {
  private val words = "ozone drill grab fiber curtain grace pudding thank cruise elder eight picnic".split(' ')
  private fun phrase() = Phrase(words.joinToString(" ").toCharArray())

  @Test fun `asks for three different words in order`() {
    val asked = List(500) { PhraseQuiz(phrase(), SecureRandom()).positions }
    asked.forEach { assertEquals(3, it.distinct().size); assertEquals(it.sorted(), it) }
    assertEquals((0..11).toSet(), asked.flatten().toSet())
  }

  @Test fun `passes only with the three right words`() {
    val quiz = PhraseQuiz(phrase(), SecureRandom())
    val (first, second, third) = quiz.positions
    assertTrue(quiz.answer(first, words[first].toCharArray()))
    assertTrue(quiz.answer(second, " ${words[second].uppercase()} ".toCharArray()))
    assertFalse(quiz.answer(third, words[first].toCharArray()))
    assertFalse(quiz.isPassed)
    assertTrue(quiz.answer(third, words[third].toCharArray()))
    assertTrue(quiz.isPassed)
  }

  @Test fun `a right word that changes is wrong again`() {
    val quiz = PhraseQuiz(phrase(), SecureRandom())
    quiz.positions.forEach { quiz.answer(it, words[it].toCharArray()) }
    quiz.answer(quiz.positions[1], "zoo".toCharArray())
    assertFalse(quiz.isPassed)
  }

  @Test fun `does not judge a word it did not ask for`() {
    val quiz = PhraseQuiz(phrase(), SecureRandom())
    val other = (0..11).first { it !in quiz.positions }
    assertThrows(IllegalArgumentException::class.java) { quiz.answer(other, words[other].toCharArray()) }
  }

  @Test fun `a phrase that arrives after the screen has gone is blanked`() {
    val holder = PhraseHolder()
    val memory = "zoo wrong".toCharArray()
    holder.shut()
    holder.put(Phrase(memory))
    assertNull(holder.phrase)
    assertTrue(holder.hasReceived)
    assertTrue(memory.all { it.code == 0 })
  }

  @Test fun `hidden words are blanked and can be opened again`() {
    val holder = PhraseHolder()
    val memory = "zoo wrong".toCharArray()
    holder.put(Phrase(memory))
    holder.clear()
    assertNull(holder.phrase)
    assertTrue(memory.all { it.code == 0 } && holder.hasReceived)
    holder.put(Phrase("zoo wrong".toCharArray()))
    assertEquals("zoo", String(holder.phrase!!.copyWord(0)))
  }

  @Test fun `closing the screen blanks the phrase it holds`() {
    val holder = PhraseHolder()
    val memory = "zoo wrong".toCharArray()
    holder.put(Phrase(memory))
    holder.shut()
    assertNull(holder.phrase)
    assertTrue(memory.all { it.code == 0 })
  }
}
