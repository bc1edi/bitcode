package expo.modules.bitcodewallet.engine

import org.junit.Assert.assertEquals
import org.junit.Test
import org.rgbtools.Assignment
import org.rgbtools.ReceiveAmountPolicy
import org.rgbtools.Transfer
import org.rgbtools.TransferKind
import org.rgbtools.TransferStatus

class TransferAmountTest {
  private fun amountOf(kind: TransferKind, requested: Assignment?, assignments: List<ULong>) = ledgerTransfer(
    Transfer(
      1, 1, 0L, 0L, TransferStatus.SETTLED, requested, ReceiveAmountPolicy.WHATEVER, assignments.map { Assignment.Fungible(it) }, kind,
      null, null, null, emptyList(), null, emptyList(), null, null, null, null
    ),
    TOKEN
  ).amount

  @Test fun `a send is worth what was asked and not its change`() {
    // Taken from a transfer of 25 out of 100 between rgb-lib 0.3.0-beta.9 and a node.
    assertEquals(25_000_000uL, amountOf(TransferKind.SEND, Assignment.Fungible(25_000_000uL), listOf(75_000_000uL)))
    assertEquals(100_000_000uL, amountOf(TransferKind.SEND, Assignment.Fungible(100_000_000uL), emptyList()))
  }

  @Test fun `a receipt is worth what arrived`() {
    assertEquals(7uL, amountOf(TransferKind.RECEIVE_BLIND, Assignment.Any, listOf(3uL, 4uL)))
    assertEquals(9uL, amountOf(TransferKind.RECEIVE_WITNESS, Assignment.Fungible(9uL), emptyList()))
  }
}
