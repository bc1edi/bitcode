// The confirmed balance after each block that touched the wallet, oldest first. Esplora lists at most 25
// confirmed transactions per address, so the series is returned only when it adds up to the confirmed
// balance; a partial history would draw a line that never happened.
export function confirmedBalanceHistory(transactions = [], confirmedSats) {
  const deltaByHeight = new Map();
  for (const tx of transactions) if (tx.confirmed && tx.height != null) {
    const block = deltaByHeight.get(tx.height) || { deltaSats: 0, time: tx.time };
    block.deltaSats += tx.deltaSats;
    deltaByHeight.set(tx.height, block);
  }
  let runningSats = 0;
  const history = [...deltaByHeight.entries()].sort(([a], [b]) => a - b).map(([height, block]) => ({ height, time: block.time, sats: (runningSats += block.deltaSats) }));
  return history.length >= 2 && runningSats === confirmedSats ? history : null;
}
