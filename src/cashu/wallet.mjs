// Cashu wallet — wraps `cdk-cli` as a subprocess, the same pattern
// LND/tapd use for REST (but here it is CLI calls since cdk-cli is a
// terminal tool).  Every call spawns `cdk-cli` with the right flags and
// returns parsed JSON or plain text output.
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { currentToolSignal } from "../runtime.mjs";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const execute = promisify(execFile);
const CLI_SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "deps", "cdk", "bin", "cdk-cli");
export function cdkCliPath() {
  if (existsSync(CLI_SRC)) return CLI_SRC;
  return "cdk-cli";
}

// Keep the streams separate: a quote line can span multiple data events.
function watchQuote(stream, onQuote) {
  let pending = "";
  const readLine = line => {
    const match = line.match(/^\s*Quote ID:\s*(\S+)\s*$/i);
    if (match) onQuote(match[1]);
  };
  stream.on("data", chunk => {
    const lines = (pending + chunk).split("\n");
    pending = lines.pop();
    for (const line of lines) readLine(line);
  });
  stream.on("end", () => readLine(pending));
}

export async function runCdk(ctx, args, onQuote) {
  const bin = ctx.cliPath || cdkCliPath();
  const cmd = [
    "--work-dir", ctx.workDir,
    "--unit", ctx.unit,
    "--non-interactive",
    ...(ctx.proxy ? ["--proxy", ctx.proxy] : []),
    ...args,
  ];
  const timeout = args[0] === "melt" ? (ctx.meltTimeoutMs ?? 120_000) : 30_000;
  try {
    const running = execute(bin, cmd, { encoding: "utf8", timeout, signal: currentToolSignal(), maxBuffer: 2 * 1024 * 1024 });
    let recorded = false;
    let recordError;
    if (onQuote) {
      const capture = id => {
        if (recorded) return;
        recorded = true;
        // A store error must not escape the stream event handler.
        try { onQuote(id); } catch (err) { recordError = err; }
      };
      watchQuote(running.child.stdout, capture);
      watchQuote(running.child.stderr, capture);
    }
    const { stdout } = await running;
    if (recordError) throw recordError;
    return stdout.trim();
  } catch (err) {
    const stderr = err.stderr?.trim() || "";
    if (args[0] === "mint" && /Timed out.*waiting for.*quote to be paid/i.test(stderr) && /Please pay:/.test(err.stdout || "")) return `Quote created; payment pending. Claim with cashu_mint_pending after paying.\n${err.stdout.trim()}`;
    const msg = [err.stdout?.trim(), stderr || (err.code === "ENOENT" ? "cdk-cli not installed; run npm run build:cdk" : err.message)].filter(Boolean).join("\n");
    throw new Error(`cdk-cli error: ${msg}`);
  }
}

// Only a complete, labelled send record is evidence. Wallet-wide totals,
// individual unspent proofs and absence from the pending list prove nothing.
export function parseCheckPending(raw, proposal) {
  const unknown = { status: "unknown" };
  if (!proposal) return unknown;
  let row = raw;
  if (typeof raw === "string") {
    const match = raw.trim().match(/^(payment[ _-]?id|proposal[ _-]?id|token[ _-]?hash|token)\s*[:=]\s*(\S+)[ \t]+(?:status[ \t]*[:=][ \t]*)?([a-z]+|not sent)$/i);
    if (!match || /[\r\n]/.test(raw.trim())) return unknown;
    const key = match[1].replace(/[ _-]/g, "").toLowerCase();
    const field = key === "tokenhash" ? "tokenHash" : key === "token" ? "token" : "paymentId";
    row = { [field]: match[2], status: match[3] };
  }
  if (!row || typeof row.status !== "string") return unknown;
  const paymentId = row.paymentId ?? row.proposalId;
  if (row.proposalId != null && row.proposalId !== paymentId) return unknown;
  if (paymentId != null && (!paymentId || paymentId !== proposal.id)) return unknown;
  let tokenHash = row.tokenHash;
  if (row.token != null) {
    if (typeof row.token !== "string" || !/^cashu[AB][A-Za-z0-9_-]{8,}={0,2}$/.test(row.token)) return unknown;
    const digest = createHash("sha256").update(row.token).digest("hex");
    if (tokenHash != null && tokenHash !== digest) return unknown;
    tokenHash = digest;
  }
  if (tokenHash != null && (!/^[a-f0-9]{64}$/.test(tokenHash) || tokenHash !== proposal.tokenHash)) return unknown;
  if (!paymentId && !tokenHash) return unknown;
  const status = row.status.toLowerCase();
  const ref = tokenHash ? { tokenHash } : { paymentId };
  if (["confirmed", "sent", "spent"].includes(status)) return { status: "confirmed", ...ref };
  if (["failed", "unsent", "not sent"].includes(status)) return { status: "failed", ...ref };
  if (["pending", "submitted"].includes(status)) return { status: "submitted", ...ref };
  return unknown;
}

export function cashuWallet(ctx) {
  return {
    balance: async () => {
      const out = await runCdk(ctx, ["balance"]);
      return out;
    },

    mint: async (amount) => {
      const out = await runCdk(ctx, ["mint", "--wait-duration", "1", "--", ctx.mintUrl, String(amount)]);
      return out;
    },

    // `maxFeeSats` is the approved fee ceiling. The pinned cdk-cli binary is
    // not vendored in this checkout (deps/cdk is an unbuilt submodule), so no
    // flag name for a maximum melt fee could be verified against it. An
    // invented flag could be accepted but silently ignored, which would pay a
    // fee above the limit while looking guarded, so no unverified flag is
    // passed. The limit is enforced by the `fee_reserve` check in the rail's
    // `prepare` before approval and by the `fee_paid` check after payment.
    melt: async (invoice, { onQuote, maxFeeSats } = {}) => {
      const args = ["melt", "--mint-url", ctx.mintUrl, "--invoice", invoice];
      if (maxFeeSats != null && (!Number.isSafeInteger(maxFeeSats) || maxFeeSats < 0)) {
        throw new Error("maxFeeSats must be a nonnegative safe integer");
      }
      return runCdk(ctx, args, onQuote);
    },

    send: async (amount, locktimeSec) => {
      const args = ["send", "--mint-url", ctx.mintUrl, "--amount", String(amount)];
      if (locktimeSec != null) args.push("--locktime", String(locktimeSec));
      const out = await runCdk(ctx, args);
      return out;
    },

    receive: async (token) => {
      const out = await runCdk(ctx, ["receive", "--", token]);
      return out;
    },

    decodeToken: async (token) => {
      const out = await runCdk(ctx, ["decode-token", "--", token]);
      return out;
    },

    mintInfo: async (mintUrl) => {
      const out = await runCdk(ctx, ["mint-info", "--", mintUrl || ctx.mintUrl]);
      return out;
    },

    pendingMints: async () => {
      const out = await runCdk(ctx, ["mint-pending"]);
      return out;
    },

    checkPending: async (proposal) => {
      const out = await runCdk(ctx, ["check-pending"]);
      return parseCheckPending(out, proposal);
    },

    listProofs: async () => {
      const out = await runCdk(ctx, ["list-mint-proofs"]);
      // Proof secrets are bearer material; keep them out of model context.
      return out.split("\n").map(line => { const cols = line.split("|"); if (cols.length >= 6 && /^\s*\d+\s*$/.test(cols[1])) cols[4] = " [redacted] "; return cols.join("|"); }).join("\n");
    },

    restore: async () => {
      const out = await runCdk(ctx, ["restore", "--", ctx.mintUrl]);
      return out;
    },

    burn: async (token) => {
      const out = await runCdk(ctx, ["burn", token]);
      return out;
    },

    createRequest: async (amount, description) => {
      const args = ["create-request", "--amount", String(amount), "--transport", "none", "--mints", ctx.mintUrl];
      if (description) args.push("--", description);
      const out = await runCdk(ctx, args);
      return out;
    },

    payRequest: async (request) => {
      const out = await runCdk(ctx, ["pay-request", "--", request]);
      return out;
    },

    decodeRequest: async (request) => {
      const out = await runCdk(ctx, ["decode-request", "--", request]);
      return out;
    },
  };
}
