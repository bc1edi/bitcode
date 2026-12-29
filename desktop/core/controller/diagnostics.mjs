import { homedir } from 'node:os';
import { resolveNetwork } from '../../../src/bitcoin/network.mjs';
import { dependencyReport, modelReport, providerReport } from '../../../src/diagnostics.mjs';
import { buildDiagnosticsBundle, knownSecretsIn } from '../../../src/diagnostics-export.mjs';
import { VERSION } from '../../../src/version.mjs';

const networkName = config => { try { return resolveNetwork(config).name; } catch { return null; } };

// Desktop does not keep these connections open, so their state here is only the configured one.
const mcpRows = config => Object.entries(config.mcp || {}).map(([name, spec]) => ({
  name, disabled: spec?.enabled === false, transport: spec?.url ? 'http' : 'stdio',
}));

/** Create the area that exports the redacted diagnostics bundle. */
export function createDiagnosticsArea(ctx) {
  const exportBundle = () => {
    const config = ctx.config();
    ctx.redactKnownKeys('');
    return buildDiagnosticsBundle({
      surface: 'desktop', version: VERSION, electron: process.versions.electron, network: networkName(config),
      sandbox: ctx.sandbox, dependencies: dependencyReport(config),
      model: modelReport(config, { cliModel: ctx.defaultSpec() }), providers: providerReport(config, { savedKey: name => ctx.secrets.get(name) }),
      mcpServers: mcpRows(config),
      errors: [...ctx.runs.values()].filter(run => ['error', 'interrupted'].includes(run.state)).map(run => ({ code: run.errorCode, status: run.errorStatus })),
      knownSecrets: [...ctx.redactor.values, ...knownSecretsIn(config)], homeDir: homedir(), now: ctx.now,
    });
  };
  return { methods: { 'diagnostics.export': exportBundle } };
}
