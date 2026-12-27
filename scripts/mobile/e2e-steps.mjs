// The steps of an end to end run: one line each on the terminal, a picture of the phone, and results.md.
import { writeFileSync } from 'node:fs';
import path from 'node:path';

const cell = text => text.replaceAll('|', '/').replace(/\s+/g, ' ');

export function createSteps({ out, total, screenshot }) {
  const results = [];

  async function step(name, action) {
    const started = Date.now();
    const result = { name, status: 'FAIL', seconds: 0, detail: '' };
    results.push(result);
    try {
      result.detail = await action() || '';
      result.status = 'ok';
    } catch (error) {
      result.detail = error.message;
      throw error;
    } finally {
      result.seconds = Math.round((Date.now() - started) / 1000);
      console.log(`${result.status.padEnd(4)} ${name} (${result.seconds} s)`);
      const file = `${String(results.length).padStart(2, '0')}-${name.replace(/\W+/g, '-')}.png`;
      await screenshot(path.join(out, file)).catch(() => {});
    }
  }

  /** Writes the table and sets the exit code. */
  function report(facts) {
    const isGood = results.length === total && results.every(({ status }) => status === 'ok');
    const text = [
      `# Prova end to end: ${isGood ? 'superata' : 'FALLITA'}`,
      '',
      ...facts,
      '',
      '| Passo | Esito | Secondi | Dettaglio |',
      '| --- | --- | --- | --- |',
      ...results.map(({ name, status, seconds, detail }) => `| ${name} | ${status} | ${seconds} | ${cell(detail)} |`),
      ...(results.length < total ? ['', `Passi non eseguiti dopo il fallimento: ${total - results.length}.`] : []),
    ].join('\n');
    writeFileSync(path.join(out, 'results.md'), `${text}\n`);
    console.log(`\n${text}\n\nSchermate e registri: ${out}`);
    process.exitCode = isGood ? 0 : 1;
  }

  return { step, report };
}
