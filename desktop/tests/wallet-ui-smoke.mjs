// Optional live test of the Wallet page: the real Electron app, its real backend and two RGB nodes on a throwaway regtest.
// Needs Docker, a built desktop (npm run build:desktop), Playwright (BITCODE_PLAYWRIGHT_MODULE) and kaleido-mcp (BITCODE_KALEIDO_MCP).
// It touches no other node, home folder or container, and removes its own at the end (BITCODE_SMOKE_KEEP=1 leaves the nodes up).
// BITCODE_SMOKE_ONLY=payments,lostAnswers runs only those groups, after the limits.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ageProposal, openApp, prepareHome, readProposals, useNode } from './wallet-live/app.mjs';
import { NODES, createInvoice, failLastTransfer, mine, node, onChain, pay, payInvoice, removeRegtest, settle, sleep, startNode, startRegtest, startRelay, stopNode, unlockNode, until } from './wallet-live/regtest.mjs';
import { tokenChecks } from './wallet-live/tokens.mjs';

const TEST_USDT = 'rgb:lX~ToKsO-Iup7dJ5-UM794sA-9WD21ge-VHYzBGb-E9PA_h0';
const kaleidoMcp = process.env.BITCODE_KALEIDO_MCP || fileURLToPath(new URL('../../integrations/kaleido/node_modules/.bin/kaleido-mcp', import.meta.url));
const output = process.env.BITCODE_SMOKE_OUTPUT || fileURLToPath(new URL('../../artifacts/wallet', import.meta.url));
mkdirSync(output, { recursive: true });

const failures = [];
let wallet = null, relay = null, usdt = null, refusedSend = null;
async function step(name, run) {
  const startedAt = Date.now();
  try { const note = await run(); console.log(`PASS ${name} (${Math.round((Date.now() - startedAt) / 1000)} s)${note ? `: ${note}` : ''}`); }
  catch (error) { failures.push(name); console.log(`FAIL ${name}: ${error.message}`); await shot(`fail-${failures.length}`).catch(() => {}); }
}
const shot = name => wallet.page.screenshot({ path: path.join(output, `${name}.png`), fullPage: true });
const satsOf = (text, pattern) => { const found = pattern.exec(text); assert.ok(found, `${pattern} not found in: ${text}`); return Number(found[1].replaceAll('.', '')); };
const grouped = sats => String(sats).replace(/\B(?=(\d{3})+$)/g, '.');
const bitcoin = sats => (sats / 1e8).toFixed(8).replace('.', ',');
const vanilla = async id => (await node(id, '/btcbalance', { skip_sync: false })).vanilla.spendable;
const tokens = async id => (await node(id, '/assetbalance', { asset_id: usdt }).catch(error => { if (error.nodeError === 'UnknownContractId') return { spendable: 0 }; throw error; })).spendable;
const freeOutputs = async id => { await node(id, '/createutxos', { up_to: false, num: 3, size: 32_000, fee_rate: 2, skip_sync: false }); await mine(); };
const lastTxid = route => JSON.parse(relay.sends(route).at(-1).text).txid;

async function assertBalances() {
  await wallet.refresh();
  const [btc, token] = await wallet.assets();
  assert.ok(btc.includes(`${bitcoin(await vanilla(1))} BTC`), `the page shows ${btc}, the node holds ${await vanilla(1)} sats`);
  const units = await tokens(1), shown = /([\d.]+),(\d+) USDT/.exec(token);
  assert.equal(Number(shown[1].replaceAll('.', '')) * 1e6 + Number(shown[2].padEnd(6, '0')), units);
}
async function movement(start) { const rows = await wallet.movements(); return rows.find(row => start.every(part => row.includes(part))) || assert.fail(`no movement with ${start}: ${rows.join(' | ')}`); }

// After a confirmation: the reason nothing left, or the page that follows a send.
async function confirmOutcome() {
  const answer = wallet.page.locator('[role=alert] .walert, [data-place="wallet:sent"] .wempty').first();
  await answer.waitFor();
  return answer.innerText();
}

const limits = { maxPaymentSats: 60_000, dailyLimitSats: 900_000, maxFeeSats: 3_000, minReserveSats: 10_000 };
const temp = mkdtempSync(path.join(os.tmpdir(), 'bitcode-wallet-ui-'));

async function limitsAndReceive() {
  await step('sending is closed until the limits are set', async () => {
    await wallet.home(); await wallet.page.locator('.wasset').first().waitFor();
    await wallet.page.click('#w-send');
    assert.match(await wallet.text('[data-place="wallet:send"]'), /Per ora non puoi inviare/);
    await shot('it-no-limits');
    await wallet.page.getByRole('button', { name: 'Imposta i limiti nel Wallet' }).click();
    await wallet.setLimits(limits);
    assert.match(await wallet.text('#w-limits summary'), /Massimo 60\.000 sat per pagamento e 900\.000 al giorno/);
  });
  await step('receive BTC', async () => {
    const before = await vanilla(1), address = await wallet.request('BTC');
    await shot('it-receive-btc');
    pay(address, 50_000);
    await until(async () => await vanilla(1) === before + 50_000, 'the node sees the payment');
    await wallet.refresh();
    assert.match(await movement(['Ricevuti BTC', '+0,00050000']), /In attesa di conferma/);
    await mine(); await assertBalances();
    assert.doesNotMatch(await movement(['Ricevuti BTC', '+0,00050000']), /In attesa/);
  });
}

async function sendBtc(amountSats, { feeRate } = {}) {
  const to = (await node(2, '/address', {})).address;
  const review = await wallet.review({ asset: 'BTC', to, amount: bitcoin(amountSats), feeRate });
  return { to, review, maxFee: satsOf(review, /Commissione di rete[\s\S]*?fino a ([\d.]+) sat/) };
}
async function assertBtcSent({ to, amountSats, maxFee }) {
  const txid = lastTxid('/sendbtc'), chain = onChain(txid);
  assert.equal(chain.paidTo(to), amountSats);
  assert.ok(chain.feeSats <= maxFee, `paid ${chain.feeSats}, shown at most ${maxFee}`);
  await wallet.refresh();
  assert.ok((await movement([`−${bitcoin(amountSats)}`])).includes(`commissione ${grouped(chain.feeSats)} sat`));
  return `fee ${chain.feeSats} sat, shown up to ${maxFee}`;
}
async function sendUsdt({ units, amount, witness }) {
  const before = await tokens(2), invoice = await createInvoice(2, { units, witness });
  const review = await wallet.review({ asset: 'USDT', to: relay.toShown(invoice), amount });
  const maxFee = satsOf(review, /Commissione di rete[\s\S]*?fino a ([\d.]+) sat/), delivery = satsOf(review, /Costo di consegna[\s\S]*?([\d.]+) sat/);
  assert.equal(delivery, witness ? 1000 : 0);
  assert.equal(satsOf(review, /Totale in BTC\s+fino a ([\d.]+) sat/), maxFee + delivery);
  await shot(`it-review-usdt-${witness ? 'witness' : 'blinded'}`);
  assert.match(await wallet.confirm(), /In attesa di chi riceve/);
  const { feeSats } = onChainAfterSettle(await settle());
  assert.ok(feeSats <= maxFee, `paid ${feeSats}, shown at most ${maxFee}`);
  assert.equal(await tokens(2) - before, units);
  await assertBalances();
  const row = await movement(['Inviati USDT', `−${amount}`]);
  assert.ok(row.includes(`commissione ${grouped(feeSats)} sat`), row);
  assert.doesNotMatch(row, /In attesa/);
  return `fee ${feeSats} sat, shown up to ${maxFee}, delivery ${delivery}`;
}
const onChainAfterSettle = () => onChain(lastTxid('/sendrgb'));

async function receiveUsdt({ units, amount, kind }) {
  let invoice = await wallet.request('USDT', amount);
  for (let extra = 0; !invoice.includes(`:${kind}:`) && extra < 6; extra++) invoice = await wallet.request('USDT', `${amount}${extra + 1}`).then(() => wallet.request('USDT', amount));
  assert.ok(invoice.includes(`:${kind}:`), `the app never made a ${kind} request: ${invoice}`);
  const page = await wallet.text('[data-place="wallet:receive"]');
  assert.equal(/Chi paga aggiunge anche pochi BTC/.test(page), kind === 'wvout');
  await shot(`it-receive-usdt-${kind}`);
  const before = await tokens(1);
  await payInvoice(2, { invoice: relay.toReal(invoice), assetId: usdt, units });
  await wallet.refresh();
  assert.match(await movement(['Ricevuti USDT', `+${amount}`]), /In arrivo|In attesa di conferma/);
  await settle();
  assert.equal(await tokens(1) - before, units);
  await assertBalances();
  await movement(['Ricevuti USDT', `+${amount}`]);
}

async function payments() {
  await step('send BTC', async () => {
    const send = await sendBtc(20_000);
    await shot('it-review-btc');
    assert.match(await wallet.confirm(), /Pagamento inviato/);
    await shot('it-sent-btc');
    const note = await assertBtcSent({ ...send, amountSats: 20_000 });
    await mine(); await assertBalances();
    assert.doesNotMatch(await movement(['−0,00020000']), /In attesa/);
    return note;
  });
  await step('send BTC with an own fee rate', async () => {
    const send = await sendBtc(21_000, { feeRate: '9' });
    await wallet.confirm();
    const note = await assertBtcSent({ ...send, amountSats: 21_000 });
    await mine(); return note;
  });
  await step('send USDT to a witness request', () => sendUsdt({ units: 12_500_000, amount: '12,50', witness: true }));
  await step('send USDT to a blinded request', async () => {
    await freeOutputs(2);
    return sendUsdt({ units: 7_250_000, amount: '7,25', witness: false });
  });
  await step('receive USDT on a blinded request', () => receiveUsdt({ units: 1_100_000, amount: '1,10', kind: 'utxob' }));
  await step('receive USDT on a witness request', () => receiveUsdt({ units: 2_200_000, amount: '2,20', kind: 'wvout' }));
}

async function refusals() {
  const to = (await node(2, '/address', {})).address, sendsBefore = relay.sends('/sendbtc').length + relay.sends('/sendrgb').length;
  const refused = (name, change, send, expected) => step(name, async () => {
    await wallet.home(); if (change) await wallet.setLimits({ ...limits, ...change });
    const message = await wallet.refusal(await send());
    await shot(`it-${name.replaceAll(' ', '-')}`);
    assert.match(message, expected);
    return message.replaceAll('\n', ' ');
  });
  const btc = amount => async () => ({ asset: 'BTC', to, amount: bitcoin(await amount()) });
  await refused('over the limit per payment', null, btc(() => 60_001), /Supera il limite di 60\.000 sat/);
  await refused('over the daily limit', { dailyLimitSats: 60_000 }, btc(() => 50_000), /./);
  await refused('over the highest fee', { maxFeeSats: 100 }, btc(() => 5_000), /./);
  await refused('below the minimum reserve', { maxPaymentSats: 2_000_000, dailyLimitSats: 5_000_000, minReserveSats: 500_000 }, btc(async () => await vanilla(1) - 400_000), /./);
  await refused('not enough BTC', { maxPaymentSats: 2_000_000, dailyLimitSats: 5_000_000 }, btc(async () => await vanilla(1) + 1), /I fondi non bastano/);
  await refused('not enough BTC for the fee', { maxPaymentSats: 2_000_000, dailyLimitSats: 5_000_000, minReserveSats: 0 }, btc(async () => await vanilla(1) - 100), /./);
  await refused('not enough USDT', null, async () => ({ asset: 'USDT', to: relay.toShown(await createInvoice(2, { units: 1, witness: true })), amount: '99999' }), /I fondi non bastano/);
  await step('nothing left while refusing', async () => {
    assert.equal(relay.sends('/sendbtc').length + relay.sends('/sendrgb').length, sendsBefore);
    await wallet.home(); await wallet.setLimits(limits);
  });
}

async function confirmation() {
  await step('two clicks on confirm send once', async () => {
    const send = await sendBtc(22_000), before = relay.sends('/sendbtc').length;
    await wallet.page.evaluate(() => { const confirm = document.getElementById('w-confirm'); confirm.click(); confirm.click(); document.getElementById('w-confirm').click(); });
    await wallet.outcome();
    assert.equal(relay.sends('/sendbtc').length, before + 1);
    return assertBtcSent({ ...send, amountSats: 22_000 });
  });
  await step('a double click of the mouse sends once', async () => {
    const send = await sendBtc(23_000), before = relay.sends('/sendbtc').length;
    await wallet.page.dblclick('#w-confirm'); await wallet.outcome();
    assert.equal(relay.sends('/sendbtc').length, before + 1);
    const note = await assertBtcSent({ ...send, amountSats: 23_000 }); await mine(); return note;
  });
  await step('an expired review cannot be confirmed', async () => {
    const before = relay.sends('/sendbtc').length;
    await wallet.page.clock.install({ time: Date.now() });
    await sendBtc(24_000); await wallet.page.clock.fastForward(15 * 60_000 + 2_000);
    await wallet.page.locator('#w-confirm[disabled]').waitFor();
    assert.match(await wallet.text('[data-place="wallet:review"]'), /Il riepilogo è scaduto\. Non è partito nulla/);
    await shot('it-review-expired');
    assert.equal(relay.sends('/sendbtc').length, before);
  });
}

async function reopen(options, settings = { lang: 'it' }) {
  await wallet?.close();
  writeFileSync(path.join(temp, 'state/desktop/settings.json'), JSON.stringify({ ...JSON.parse(readFileSync(path.join(temp, 'state/desktop/settings.json'), 'utf8')), ...settings }));
  wallet = await openApp(home, options);
  await wallet.home(); await wallet.page.locator('[aria-labelledby="w-computer"] .wbox, [aria-labelledby="w-computer"] .walert').first().waitFor();
}

async function withoutPrice() {
  await step('without a price the page shows no euro', async () => {
    await reopen({ eur: 0 }); await assertBalances();
    assert.doesNotMatch(await wallet.text('.w'), /€|circa/);
    const { review } = await sendBtc(24_500);
    assert.doesNotMatch(review, /€|circa/);
    await shot('it-review-no-price');
  });
}

async function nodeDown() {
  await step('the node stops with a review open', async () => {
    await sendBtc(25_000); const before = relay.sends('/sendbtc').length;
    await relay.close(); stopNode(1);
    await wallet.page.click('#w-confirm');
    const message = await confirmOutcome();
    await shot('it-node-down-review');
    assert.match(message, /Non è partito nulla\s+Il nodo è spento/);
    assert.equal(relay.sends('/sendbtc').length, before);
    return message.replaceAll('\n', ' ');
  });
  await step('the page follows the node down, locked and back', async () => {
    await wallet.refresh();
    assert.match(await wallet.text('[aria-labelledby="w-computer"]'), /Il nodo è spento/);
    await shot('it-node-stopped');
    await startNode(1); await relay.open();
    await wallet.page.getByText('Il wallet è bloccato').waitFor();
    await shot('it-node-locked');
    await unlockNode(1);
    await wallet.page.locator('.wasset').first().waitFor();
    await assertBalances();
  });
}

async function lostAnswers() {
  await step('BTC: the answer is lost, then Check now finds the payment', async () => {
    const send = await sendBtc(26_000), before = relay.sends('/sendbtc').length;
    relay.loseNextAnswer('/sendbtc', () => relay.close());
    assert.match(await wallet.confirm(), /Non sappiamo ancora se è partito/);
    await shot('it-uncertain');
    await relay.open();
    await wallet.page.click('#w-recheck');
    await wallet.page.getByText('Pagamento inviato', { exact: true }).waitFor();
    assert.equal(relay.sends('/sendbtc').length, before + 1);
    const note = await assertBtcSent({ ...send, amountSats: 26_000 }); await mine(); return note;
  });
  await step('USDT: the answer is lost, then Check now finds the payment', async () => {
    const before = await tokens(2), invoice = await createInvoice(2, { units: 3_300_000, witness: true });
    await wallet.review({ asset: 'USDT', to: relay.toShown(invoice), amount: '3,3' });
    relay.loseNextAnswer('/sendrgb', () => relay.close());
    assert.match(await wallet.confirm(), /Non sappiamo ancora se è partito/);
    await relay.open();
    await wallet.page.click('#w-recheck');
    await wallet.page.getByText('In attesa di chi riceve', { exact: true }).waitFor();
    await settle(); await assertBalances();
    assert.equal(await tokens(2) - before, 3_300_000);
  });
}

async function closedWhileSending() {
  await step('the app closes during a send and opens again', async () => {
    const send = await sendBtc(27_000), before = relay.sends('/sendbtc').length;
    let release; relay.holdNextAnswer('/sendbtc', new Promise(resolve => { release = resolve; }));
    await wallet.page.click('#w-confirm');
    await until(() => relay.sends('/sendbtc').at(-1)?.text && relay.sends('/sendbtc').length === before + 1, 'the node has sent');
    await shot('it-sending');
    wallet.quit(); await wallet.exited; release(); wallet = null;
    await reopen(); await wallet.refresh();
    await shot('it-reopened');
    const rows = async () => (await wallet.movements()).filter(row => row.includes('−0,00027000'));
    assert.deepEqual((await rows()).map(row => /Da verificare/.test(row)), [true], 'one row, to be checked');
    const check = wallet.page.getByRole('button', { name: 'Controlla ora' });
    await check.click(); await wallet.page.getByText('Lo stato non è ancora chiaro').waitFor();
    // For two minutes another process could still be sending, so the app only waits.
    await sleep(125_000); await wallet.refresh();
    assert.equal(await check.count(), 0);
    assert.equal(relay.sends('/sendbtc').length, before + 1);
    assert.equal((await rows()).length, 1);
    const note = await assertBtcSent({ ...send, amountSats: 27_000 }); await mine(); return note;
  });
}

async function neverArrived() {
  await step('BTC: the request never reaches the node', async () => {
    await sendBtc(28_000); const before = await vanilla(1);
    relay.dropNextRequest('/sendbtc');
    assert.match(await wallet.confirm(), /Non sappiamo ancora se è partito/);
    await wallet.page.click('#w-recheck'); await sleep(1500);
    const said = (await wallet.page.locator('.toast').allInnerTexts()).join(' ');
    await shot('it-never-arrived');
    assert.equal(await vanilla(1), before);
    await wallet.home(); await movement(['Da verificare', '−0,00028000']);
    assert.match(said, /Lo stato non è ancora chiaro/);
  });
}

// The proxy of the recipient takes one transfer per request, even one that fails.
async function usedRequest() {
  for (const witness of [true, false]) await step(`USDT: a ${witness ? 'witness' : 'blinded'} request whose payment failed is refused before a new review`, async () => {
    if (!witness) await freeOutputs(2);
    const send = { asset: 'USDT', to: relay.toShown(await createInvoice(2, { units: 4_000_000, witness })), amount: '4' };
    await wallet.review(send);
    assert.match(await wallet.confirm(), /In attesa di chi riceve/);
    assert.equal(await failLastTransfer(1, usdt), true);
    await wallet.refresh();
    assert.equal(readProposals(home).at(-1).status, 'failed');
    await shot('it-usdt-failed');
    const proposals = readProposals(home).length, sends = relay.sends('/sendrgb').length;
    const message = await wallet.refusal(send);
    await shot(`it-used-request-${witness ? 'witness' : 'blinded'}`);
    assert.match(message, /Non è partito nulla\.\s+Questa richiesta è già stata usata per un pagamento\. Chiedine una nuova a chi riceve\./);
    assert.doesNotMatch(message, /Errore interno/);
    assert.deepEqual([readProposals(home).length, relay.sends('/sendrgb').length], [proposals, sends]);
    refusedSend = send;
    return message.replaceAll('\n', ' ');
  });
}

async function fixedAmount() {
  await step('USDT: a request with a fixed amount refuses another one', async () => {
    const fixed = await createInvoice(2, { units: 5_000_000, witness: true }), open = await createInvoice(2, { units: null, witness: true });
    const shape = async invoice => JSON.stringify((await node(1, '/decodergbinvoice', { invoice })).assignment);
    const proposals = readProposals(home).length;
    for (const amount of ['20', '4,999999']) {
      assert.match(await wallet.refusal({ asset: 'USDT', to: relay.toShown(fixed), amount }), /La richiesta chiede esattamente 5(,0+)? USDT/);
      assert.match(await wallet.page.inputValue('#w-amount'), /^5(,0+)?$/);
      await shot('it-request-amount');
    }
    assert.equal(readProposals(home).length, proposals);
    await wallet.page.click('#w-check'); await wallet.page.locator('#w-confirm').waitFor();
    assert.equal(readProposals(home).at(-1).baseUnits, 5_000_000);
    await wallet.page.click('#w-edit'); await wallet.page.locator('#w-check').waitFor();
    await wallet.review({ asset: 'USDT', to: relay.toShown(open), amount: '1,5' });
    await wallet.page.click('#w-edit'); await wallet.page.locator('#w-check').waitFor();
    return `fixed ${await shape(fixed)}, open ${await shape(open)}`;
  });
}

async function editedReview() {
  await step('Edit gives up the review, and the same request can be reviewed again', async () => {
    const before = await tokens(2), count = relay.sends('/sendrgb').length, to = relay.toShown(await createInvoice(2, { units: 2_000_000, witness: true }));
    await wallet.review({ asset: 'USDT', to, amount: '2' });
    const first = readProposals(home).at(-1).id;
    await wallet.page.click('#w-edit'); await wallet.page.locator('#w-check').waitFor();
    assert.deepEqual([await wallet.page.inputValue('#w-to'), await wallet.page.inputValue('#w-amount')], [to, '2']);
    await shot('it-edited');
    assert.equal(readProposals(home).find(p => p.id === first).status, 'rejected');
    await wallet.page.selectOption('#w-fee', 'own'); await wallet.page.fill('#w-rate', '7');
    await wallet.page.click('#w-check'); await wallet.page.locator('#w-confirm').waitFor();
    const second = readProposals(home).at(-1);
    assert.ok(second.id !== first && second.status === 'prepared' && second.feeRate === 7);
    assert.match(await wallet.confirm(), /In attesa di chi riceve/);
    await settle();
    assert.deepEqual([relay.sends('/sendrgb').length, await tokens(2) - before], [count + 1, 2_000_000]);
    await assertBalances();
    assert.deepEqual([statusOf(first), statusOf(second.id)], ['rejected', 'confirmed']);
  });
}

async function leftReview() {
  await step('a new review replaces the one left open', async () => {
    await sendBtc(20_300); const first = readProposals(home).at(-1);
    await wallet.home(); await wallet.page.getByRole('button', { name: 'Apri il riepilogo' }).waitFor();
    assert.equal(statusOf(first.id), 'prepared');
    await sendBtc(20_400); const second = readProposals(home).at(-1);
    assert.deepEqual([statusOf(first.id), statusOf(second.id)], ['rejected', 'prepared']);
    await wallet.page.click('#w-edit'); await wallet.page.locator('#w-check').waitFor();
    assert.equal(statusOf(second.id), 'rejected');
  });
}

async function lostBtcSend(amountSats) {
  const { to } = await sendBtc(amountSats);
  relay.dropNextRequest('/sendbtc');
  assert.match(await wallet.confirm(), /Non sappiamo ancora se è partito/);
  return { to, id: readProposals(home).at(-1).id };
}
const statusOf = id => readProposals(home).find(p => p.id === id).status;

async function closedByUser() {
  await step('a payment that never arrived can be closed, and counts again if the node lists it later', async () => {
    const amountSats = 28_500, { to, id } = await lostBtcSend(amountSats);
    await wallet.refresh();
    assert.equal(await wallet.page.locator(`#w-close-${id}`).count(), 0, 'too early to close');
    ageProposal(home, id, 61 * 60_000);
    await wallet.refresh();
    await wallet.page.click(`#w-close-${id}`); await shot('it-close');
    await wallet.page.getByRole('button', { name: 'Sì, chiudi pagamento' }).click();
    await wallet.page.getByText('Pagamento chiuso').waitFor();
    assert.equal(statusOf(id), 'failed');
    await shot('it-closed');
    const closed = await movement(['−0,00028500']);
    await node(1, '/sendbtc', { amount: amountSats, address: to, fee_rate: 3, skip_sync: false });
    await wallet.home(); await wallet.refresh();
    assert.equal(statusOf(id), 'submitted');
    const rows = (await wallet.movements()).filter(row => row.includes('−0,00028500'));
    assert.equal(rows.length, 1);
    await mine(); await wallet.refresh(); await assertBalances();
    return `closed as "${closed.replaceAll('\n', ' ')}", then "${rows[0].replaceAll('\n', ' ')}"`;
  });
}

async function anotherNode() {
  await step('the configuration changes to another node while the app is open', async () => {
    const amountSats = 29_100, { id } = await lostBtcSend(amountSats);
    await sendBtc(29_200); const prepared = readProposals(home).at(-1).id;
    const sent = async () => (await node(2, '/listtransactions', { skip_sync: false })).transactions.filter(t => t.transaction_type === 'SendBtc').length;
    // The other node pays the same amount: it must not pass for the payment of the first one.
    await node(2, '/sendbtc', { amount: amountSats, address: (await node(1, '/address', {})).address, fee_rate: 3, skip_sync: false });
    const before = await sent(), calls = relay.sends('/sendbtc').length;
    useNode(home, NODES[2]);
    await wallet.page.click('#w-confirm');
    const said = await confirmOutcome();
    await shot('it-other-node-confirm');
    assert.match(said, /Non è partito nulla\s+Questo pagamento appartiene a un altro nodo RGB/);
    assert.deepEqual([await sent(), relay.sends('/sendbtc').length], [before, calls]);
    await wallet.home(); await wallet.refresh();
    await shot('it-other-node');
    assert.ok((await wallet.assets())[0].includes(bitcoin(await vanilla(2))), 'the balance of the other node');
    assert.equal((await wallet.movements()).filter(row => /Inviati[\s\S]*Da verificare/.test(row)).length, 0);
    assert.equal(statusOf(id), 'unknown');
    const received = await wallet.request('BTC');
    useNode(home, relay.url);
    await wallet.home(); await wallet.refresh(); await assertBalances();
    await movement(['Da verificare', '−0,00029100']);
    assert.deepEqual([statusOf(id), statusOf(prepared)], ['unknown', 'prepared']);
    assert.ok(received.startsWith('bcrt1'));
    return said.replaceAll('\n', ' ');
  });
}

async function english() {
  await step('the same pages in English', async () => {
    await reopen({}, { lang: 'en' });
    await shot('en-home');
    await wallet.request('BTC'); await shot('en-receive-btc');
    await wallet.request('USDT'); await shot('en-receive-usdt');
    await wallet.home(); await wallet.page.click('#w-send'); await wallet.pick('BTC'); await shot('en-send');
    if (refusedSend) { assert.match(await wallet.refusal(refusedSend), /This request has already been used for a payment/); await shot('en-used-request'); }
    await wallet.review({ asset: 'BTC', to: (await node(2, '/address', {})).address, amount: '0.0001' }); await shot('en-review-btc');
    await wallet.home(); await wallet.page.locator('.walert').first().waitFor(); await shot('en-open-review');
    await wallet.page.getByRole('button', { name: 'Node', exact: true }).click(); await wallet.page.locator('#n-rgb').waitFor(); await sleep(3000); await shot('en-node');
  });
  await step('a narrow window in the light theme', async () => {
    await reopen({}, { lang: 'it', theme: 'light' });
    await wallet.resize(980, 900); await shot('it-narrow-light');
    await wallet.request('USDT'); await shot('it-narrow-light-receive');
    const overflow = await wallet.page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    assert.ok(overflow <= 0, `the page is ${overflow} px wider than the window`);
  });
}

const tokenVerification = () => tokenChecks({ step, shot, home, app: () => wallet, reopen });
let home = null;
try {
  usdt = await startRegtest();
  relay = await startRelay({ realId: usdt, shownId: TEST_USDT });
  home = prepareHome(temp, { nodeUrl: relay.url, kaleidoMcp });
  await reopen();
  const wanted = process.env.BITCODE_SMOKE_ONLY?.split(',');
  const parts = [limitsAndReceive, payments, refusals, confirmation, withoutPrice, nodeDown, lostAnswers, closedWhileSending, usedRequest, fixedAmount, editedReview, leftReview, neverArrived, closedByUser, anotherNode, english, tokenVerification];
  for (const part of parts.filter(({ name }) => !wanted || name === 'limitsAndReceive' || wanted.includes(name))) {
    await part().catch(error => { failures.push(part.name); console.log(`FAIL ${part.name}: ${error.stack}`); });
  }
  assert.deepEqual(wallet.errors, []);
} finally {
  await wallet?.close(); await relay?.close().catch(() => {});
  if (!process.env.BITCODE_SMOKE_KEEP) removeRegtest();
}
console.log(failures.length ? `FAILED: ${failures.join('; ')}` : `PASS: Wallet page on live nodes. Screenshots: ${output}`);
process.exit(failures.length ? 1 : 0);
