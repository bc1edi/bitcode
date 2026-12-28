// The token check on live nodes: a token issued here, two received ones, and one that calls itself USDT.
import assert from 'node:assert/strict';
import { readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createInvoice, mine, node, payInvoice, settle, sleep } from './regtest.mjs';

const TO_VERIFY = '(asset da verificare)', NOT_USDT = 'Non è l’USDT riconosciuto da bitcode';
const issue = async (id, ticker, name) => {
  await node(id, '/createutxos', { up_to: false, num: 3, size: 32_000, fee_rate: 2, skip_sync: false }); await mine();
  return (await node(id, '/issueassetnia', { amounts: [10_000], ticker, name, precision: 0 })).asset.asset_id;
};
async function receive(assetId, units) {
  await payInvoice(2, { invoice: await createInvoice(1, { units, witness: true }), assetId, units });
  await settle();
}
// One letter of the last group changes: the ends shown in the page stay the same length.
const almost = id => `${id.slice(0, -1)}${id.at(-1) === 'A' ? 'B' : 'A'}`;

export async function tokenChecks({ step, shot, home, app, reopen }) {
  const file = path.join(home.state, 'desktop/verified-tokens.json');
  let own, gold, twin, fake;
  const wallet = () => app(), page = () => wallet().page;
  const card = id => page().locator('.wasset', { has: page().locator(`[id="w-verify-${id}"]`) });
  const openPanel = async id => {
    if (await page().locator('.wtoken[open]').count()) await closePanel();
    await page().locator(`[id="w-verify-${id}"]`).click(); await page().locator('.wtoken[open]').waitFor(); await sleep(400); };
  const compare = async (typed, said) => { await page().fill('#w-published', typed); await page().click('#w-compare'); await page().locator('.wtoken').getByText(said).waitFor(); };
  const closePanel = async () => { await page().keyboard.press('Escape'); await page().locator('.wtoken').waitFor({ state: 'detached' }); };
  const refreshed = async () => { await wallet().home(); await wallet().refresh(); };
  const focusedId = () => page().evaluate(() => document.activeElement?.id);

  await step('tokens: only the one issued here starts verified', async () => {
    await reopen({}, { lang: 'it', theme: 'dark' });
    own = await issue(1, 'TEST', 'Test Asset');
    gold = await issue(2, 'GOLD', 'Example Gold'); twin = await issue(2, 'GOLD', 'Another Gold'); fake = await issue(2, 'USDT', 'Tether USD');
    await receive(gold, 50); await receive(fake, 70);
    await refreshed();
    assert.match(await card(own).innerText(), /^\W*TEST\s/m); assert.ok(!(await card(own).innerText()).includes(TO_VERIFY));
    assert.ok((await card(gold).innerText()).includes(`GOLD ${TO_VERIFY}`));
    const text = await card(fake).innerText();
    assert.match(text, /USDT rgb:\S+ \(asset da verificare\)/); assert.ok(text.includes(NOT_USDT));
    assert.ok((await wallet().movements()).some(row => row.includes(`Ricevuti GOLD ${TO_VERIFY}`)));
    await shot('it-tokens-home');
  });
  await step('tokens: the panel is read and closed from the keyboard', async () => {
    await page().locator(`[id="w-verify-${own}"]`).focus(); await page().keyboard.press('Enter');
    await page().locator('.wtoken[open]').waitFor(); await sleep(400);
    assert.equal(await page().evaluate(() => document.activeElement?.tagName), 'H2');
    const text = await page().locator('.wtoken').innerText();
    for (const part of ['Creato da questo nodo', own, 'Test Asset', '10.000']) assert.ok(text.includes(part), part);
    await shot('it-panel-issued');
    await closePanel();
    assert.equal(await focusedId(), `w-verify-${own}`);
    await page().locator('.wasset .wverify').first().click(); await page().locator('#w-verdict').getByText('Riconosciuto da bitcode').waitFor(); await shot('it-panel-catalog'); await closePanel();
  });
  await step('tokens: opening the panel or a different ID verifies nothing', async () => {
    await openPanel(gold); await shot('it-panel-to-verify');
    await compare(twin, 'L’ID è diverso'); await shot('it-panel-different');
    await compare(almost(gold), 'L’ID è diverso');
    await compare(gold.slice(0, -4), 'Non è un ID completo');
    await closePanel(); await refreshed();
    assert.ok((await card(gold).innerText()).includes(TO_VERIFY));
  });
  await step('tokens: the published ID verifies the token, also after a restart', async () => {
    await openPanel(gold);
    await compare(gold.replaceAll('-', ''), 'È lo stesso token indicato da quella fonte.');
    assert.equal(await focusedId(), 'w-verdict');
    await shot('it-panel-compared'); await closePanel();
    assert.equal(await focusedId(), `w-verify-${gold}`);
    assert.equal(statSync(file).mode & 0o777, 0o600);
    assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).tokens.map(({ assetId }) => assetId), [gold]);
    await reopen();
    assert.ok(!(await card(gold).innerText()).includes(TO_VERIFY));
  });
  await step('tokens: the same ticker on another contract stays apart', async () => {
    await receive(twin, 5); await refreshed();
    const [first, second] = [await card(gold).innerText(), await card(twin).innerText()];
    assert.match(first, /GOLD rgb:\S+/); assert.ok(!first.includes(TO_VERIFY));
    assert.match(second, /GOLD rgb:\S+ \(asset da verificare\)/);
    assert.notEqual(/rgb:\S+/.exec(first)[0], /rgb:\S+/.exec(second)[0]);
  });
  await step('tokens: the warning about USDT stays after the comparison, in send and review', async () => {
    await openPanel(fake); await compare(fake, 'È lo stesso token indicato da quella fonte.'); await shot('it-panel-imitation'); await closePanel();
    const text = await card(fake).innerText();
    assert.ok(text.includes(NOT_USDT) && !text.includes(TO_VERIFY));
    await page().click('#w-send');
    await page().locator('.wpick label', { hasText: /rgb:/ }).filter({ has: page().locator(`input[value="${fake}"]`) }).click();
    assert.ok((await wallet().text('[data-place="wallet:send"]')).includes(NOT_USDT)); await shot('it-send-imitation');
    await page().fill('#w-to', await createInvoice(2, { units: 3, witness: true })); await page().fill('#w-amount', '3'); await page().click('#w-check');
    await page().locator('#w-confirm').waitFor();
    assert.ok((await wallet().text('[data-place="wallet:review"]')).includes(NOT_USDT)); await shot('it-review-imitation');
    await page().click('#w-edit'); await page().locator('#w-check').waitFor();
  });
  await step('tokens: one still to be verified can be received and sent, and the review says it', async () => {
    await wallet().home(); await page().click('#w-receive');
    const choose = id => page().locator('.wpick label', { has: page().locator(`input[value="${id}"]`) }).click();
    await choose(twin); await page().locator('.wcode').waitFor(); await shot('it-receive-to-verify');
    assert.ok((await wallet().text('[data-place="wallet:receive"]')).includes('Asset da verificare'));
    await wallet().home(); await page().click('#w-send'); await choose(twin);
    await page().fill('#w-to', await createInvoice(2, { units: 2, witness: true })); await page().fill('#w-amount', '2'); await page().click('#w-check');
    await page().locator('#w-confirm').waitFor();
    assert.ok((await wallet().text('[data-place="wallet:review"]')).includes(TO_VERIFY)); await shot('it-review-to-verify');
    await page().click('#w-verify-token'); await compare(twin, 'È lo stesso token'); await closePanel();
    assert.equal(await focusedId(), 'w-verify-token');
    assert.ok(!(await wallet().text('[data-place="wallet:review"]')).includes(TO_VERIFY));
    assert.match(await wallet().confirm(), /In attesa di chi riceve/);
    await settle();
    assert.equal((await node(1, '/assetbalance', { asset_id: twin })).settled, 3);
  });
  await step('tokens: a verification is removed, and a damaged file loses only the comparisons', async () => {
    await refreshed(); await openPanel(twin); await page().click('#w-forget'); await page().locator('#w-published').waitFor(); await closePanel();
    assert.ok((await card(twin).innerText()).includes(TO_VERIFY));
    writeFileSync(file, '{"version":1,"tokens":[');
    await refreshed();
    assert.deepEqual([(await card(gold).innerText()).includes(TO_VERIFY), (await card(own).innerText()).includes(TO_VERIFY)], [true, false]);
  });
  await step('tokens: the Node page uses the same names', async () => {
    await page().getByRole('button', { name: 'Nodo', exact: true }).click(); await page().click('#w-rgb-details');
    const details = page().locator('[data-place="node:rgb"]');
    await details.getByText(NOT_USDT).first().waitFor();
    const text = await details.innerText();
    assert.ok(text.includes(TO_VERIFY) && text.includes('USDT rgb:')); await shot('it-node-tokens');
  });
  await step('tokens: English, light theme and a narrow window', async () => {
    const fits = async () => assert.ok(await page().evaluate(() => document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll('.kpanel[open]')].every(panel => panel.scrollWidth <= panel.clientWidth)), 'something is wider than the window');
    await reopen({}, { lang: 'en' }); await shot('en-tokens-home');
    await openPanel(gold); await shot('en-panel-to-verify'); await closePanel();
    await openPanel(own); await shot('en-panel-issued'); await closePanel();
    await reopen({}, { lang: 'it', theme: 'light' }); await shot('it-light-tokens-home');
    await openPanel(fake); await shot('it-light-panel-imitation'); await closePanel();
    for (const width of [980, 640]) {
      await wallet().resize(width, 900); await sleep(400); await fits(); await shot(`it-light-${width}-home`);
      await openPanel(gold); await fits(); await shot(`it-light-${width}-panel`); await closePanel();
    }
    await reopen({}, { lang: 'it', theme: 'dark' });
  });
}
