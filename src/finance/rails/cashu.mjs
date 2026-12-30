// @ts-check
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { bitcodeHome } from "../../paths.mjs";
import { cashuWallet, parseCheckPending } from "../../cashu/wallet.mjs";
import { resolveCashuNetwork } from "../../cashu/network.mjs";
import { decodeBolt11 } from "../../lightning/bolt11.mjs";
import { httpGet, httpPostJson } from "../../http.mjs";
import { notExecuted } from "../engine.mjs";
import { railOf } from "../store.mjs";

const TEST_NETWORKS = new Set(["testnet", "regtest", "signet", "testnet4", "simnet"]);
const MAINNET_MINT_HOSTS = new Set(["mint.minibits.cash", "8333.space", "mint.coinos.io", "mint.lnvoltz.com", "mint.macadamia.cash", "stablenut.cashu.space"]);
const ALLOWED_INVOICE_NETS = {
  testnet: new Set(["testnet", "signet"]),
  regtest: new Set(["regtest"]),
  signet: new Set(["signet"]),
};
const SETTLED_ELSEWHERE = new Set(["rejected", "failed"]);
const MIN_DEFAULT_FEE_LIMIT_SATS = 10;

const sha256 = value => createHash("sha256").update(value).digest("hex");

function defaultFeeLimitSats(amountSats, policy) {
  return Math.min(policy.maxFeeSats, Math.max(MIN_DEFAULT_FEE_LIMIT_SATS, Math.ceil(amountSats / 100)));
}

function cashuMintApi(mintUrl) {
  const base = mintUrl.replace(/\/$/, "");
  return {
    info: () => httpGet(`${base}/v1/info`),
    meltQuote: ({ request, unit = "sat" }) => httpPostJson(`${base}/v1/melt/quote/bolt11`, { request, unit }),
    meltQuoteState: quoteId => httpGet(`${base}/v1/melt/quote/bolt11/${encodeURIComponent(quoteId)}`),
  };
}

function parseMintUrl(mintUrl) {
  let u;
  try { u = new URL(mintUrl); } catch { throw new Error("invalid Cashu mintUrl"); }
  if (!["http:", "https:"].includes(u.protocol) || u.username || u.password) throw new Error("Cashu mintUrl must be a plain HTTP(S) URL without credentials");
  const host = u.hostname.replace(/\.+$/, "");
  if (!host || u.href.includes("?") || u.href.includes("#")) throw new Error("invalid Cashu mintUrl");
  if (MAINNET_MINT_HOSTS.has(host)) throw new Error("financial execution is limited to Cashu mints on test networks");
  u.hostname = host;
  return u.href.replace(/\/$/, "");
}

// Desktop owns approval. Never infer it from the configured URL or mint info.
function approvedMintUrl(raw) {
  const url = parseMintUrl(raw);
  let entries;
  try {
    entries = JSON.parse(readFileSync(path.join(bitcodeHome(), "desktop", "cashu-test-mints.json"), "utf8"));
  } catch { entries = []; }
  if (Array.isArray(entries) && entries.some(entry => {
    if (typeof entry !== "string") return false;
    try { return parseMintUrl(entry) === url; } catch { return false; }
  })) return url;
  throw new Error("Cashu mint not approved; add this test mint to the Desktop allowlist first");
}

function extractToken(raw) {
  if (!raw) return null;
  const text = typeof raw === "object" ? raw.token : raw;
  const m = typeof text === "string" ? text.match(/\b(cashu[AB][A-Za-z0-9_-]{8,}={0,2})(?![A-Za-z0-9_=-])/) : null;
  return m ? m[1] : null;
}

export function parseCashuBalanceSats(raw, mintUrl) {
  if (typeof raw === "number") {
    if (!Number.isSafeInteger(raw) || raw < 0) throw new Error("invalid Cashu balance");
    return raw;
  }
  if (raw && typeof raw === "object") {
    const n = Number(raw.balanceSats ?? raw.sats);
    if (!Number.isSafeInteger(n) || n < 0) throw new Error("invalid Cashu balance");
    return n;
  }
  if (typeof raw === "string") {
    const text = raw.trim();
    if (!text || /no\s+(?:funds|balance|mints|proofs)/i.test(text)) return 0;
    if (/^\d+$/.test(text)) return Number(text);
    const lines = text.split("\n").map(l => l.trim()).filter(Boolean);
    if (lines.some(l => /https?:\/\/\S+/i.test(l))) {
      const target = parseMintUrl(mintUrl);
      const line = lines.find(l => {
        const url = l.match(/https?:\/\/\S+/i)?.[0];
        if (!url) return false;
        try { return parseMintUrl(url) === target; } catch { return false; }
      });
      if (!line) return 0;
      const m = line.replace(/^\d+:\s*/, "").replace(/https?:\/\/\S+/i, "").match(/(\d[\d,]*)\s*(?:sats?)?\b/i);
      if (m) return Number(m[1].replace(/,/g, ""));
    } else {
      const m = text.match(/(\d[\d,]*)\s*sats?\b/i);
      if (m) return Number(m[1].replace(/,/g, ""));
    }
  }
  throw new Error("could not parse Cashu balance");
}

function checkedFee(limit, rawFee) {
  if (rawFee == null) return undefined;
  const fee = Number(rawFee);
  if (!Number.isSafeInteger(fee) || fee < 0 || fee > limit) {
    throw new Error("mint reported a fee above the approved maximum");
  }
  return fee;
}

/**
 * Parses a melt fee and compares it with the approved maximum.
 * A fee that cannot be parsed is returned as `undefined`; the caller decides
 * how to report it. A paid melt is never turned into a failure or an unknown
 * outcome because of its fee: the ecash is already spent, so the payment must
 * be recorded as confirmed with the fee it actually cost, and a fee above the
 * approved maximum is reported loudly instead of hidden behind a throw the
 * engine would turn into `status: "unknown"`.
 * @param {number | null | undefined} limit approved maximum fee in sats
 * @param {unknown} rawFee fee reported by the mint or the CLI
 * @returns {number | undefined}
 */
function meltFeePaidSats(limit, rawFee) {
  if (rawFee == null || rawFee === "") return undefined;
  const fee = Number(rawFee);
  if (!Number.isSafeInteger(fee) || fee < 0) return undefined;
  if (limit != null && fee > limit) {
    // The payment happened; it cannot be undone or marked failed. Warn so the
    // violation is visible, and record the real fee so the daily limit counts
    // what was actually spent.
    console.warn(`Cashu melt paid a fee of ${fee} sats, above the approved maximum of ${limit} sats`);
  }
  return fee;
}

/**
 * A paid melt whose fee the CLI did not report is a real gap: the sats are
 * spent but their cost is unknown. It is recorded as confirmed without
 * `feePaidSats`, so the store keeps charging the daily limit the approved
 * maximum (`reservedSats`) instead of a guessed fee. Nothing is thrown, so the
 * payment is not misreported as failed or unknown.
 * @param {unknown} raw
 */
function warnUnparsedMeltFee(raw) {
  const text = typeof raw === "string" ? raw : JSON.stringify(raw);
  console.warn(`Cashu melt succeeded but its fee could not be read from the wallet output: ${String(text).slice(0, 200)}`);
}

// `fee: 12 sats`, `Fee paid: 40 sat`, cdk-cli `fee_paid=500` and
// `fee paid = 500 sats` all carry the same number.
const FEE_PAID_PATTERN = /\bfee(?:[\s_]+paid)?\s*[:=]\s*(\d[\d,]*)\s*(?:sats?)?\b/i;
const PREIMAGE_PATTERN = /\bpreimage\s*[:=]\s*([0-9a-f]{64})\b/i;

function parseMeltOutcome(p, raw) {
  if (raw && typeof raw === "object") {
    const status = String(raw.status ?? raw.state ?? "").toUpperCase();
    if (["FAILED", "UNPAID", "EXPIRED"].includes(status)) {
      return { status: "failed", failureReason: String(raw.failureReason || raw.failure_reason || status) };
    }
    if (["PAID", "SUCCEEDED", "CONFIRMED"].includes(status)) {
      const rawFee = raw.feePaidSats ?? raw.fee_paid ?? raw.feePaid;
      const feePaidSats = meltFeePaidSats(p.feeLimitSats, rawFee);
      if (feePaidSats == null) warnUnparsedMeltFee(raw);
      const preimage = raw.preimage || raw.payment_preimage;
      return { status: "confirmed", ...(feePaidSats != null ? { feePaidSats } : {}), ...(preimage ? { preimage: String(preimage) } : {}) };
    }
    if (status === "PENDING") return null;
    throw new Error(`cashu melt is ${status || "in an unknown state"}`);
  }
  if (typeof raw === "string") {
    const text = raw.trim();
    if (/\b(?:unpaid|failed|error|expired)\b/i.test(text) && !/\bpaid\b/i.test(text)) {
      return { status: "failed", failureReason: text.slice(0, 200) };
    }
    if (/\bpending\b/i.test(text)) return null;
    if (/\bpaid\b|melt\s+successful|\bsucceeded\b/i.test(text)) {
      const feeMatch = text.match(FEE_PAID_PATTERN);
      const preimageMatch = text.match(PREIMAGE_PATTERN);
      const feePaidSats = meltFeePaidSats(p.feeLimitSats, feeMatch?.[1]);
      if (feePaidSats == null) warnUnparsedMeltFee(text);
      return { status: "confirmed", ...(feePaidSats != null ? { feePaidSats } : {}), ...(preimageMatch ? { preimage: preimageMatch[1] } : {}) };
    }
  }
  throw new Error("cashu melt returned unrecognized output");
}

async function readBalanceSats(ctx) {
  return parseCashuBalanceSats(await ctx.wallet.balance(), ctx.mintUrl);
}

/** @param {{ walletImpl?: any, mintImpl?: any }} [impls] @returns {import("../engine.mjs").RailAdapter} */
export function createCashuRail({ walletImpl, mintImpl } = {}) {
  return {
    rail: "cashu",
    context(config) {
      const net = resolveCashuNetwork(config);
      if (!TEST_NETWORKS.has(net.name)) throw new Error("financial execution is limited to Cashu mints on test networks");
      if (net.unit !== "sat") throw new Error('Cashu financial execution only supports unit "sat"');
      net.mintUrl = approvedMintUrl(net.mintUrl);
      const wallet = walletImpl || cashuWallet(net);
      const mint = mintImpl || (walletImpl ? null : cashuMintApi(net.mintUrl));
      return { network: net.name, mintUrl: net.mintUrl, workDir: net.workDir, unit: net.unit, wallet, mint };
    },
    intent(input = {}) {
      const action = input.action || (input.invoice != null ? "melt" : "send");
      if (action !== "send" && action !== "melt") throw new Error('Cashu action must be "send" or "melt"');
      if (action === "send") {
        if (input.invoice != null) throw new Error("Cashu send does not take an invoice");
        const amountSats = Number(input.amountSats ?? input.amount);
        if (!Number.isSafeInteger(amountSats) || amountSats <= 0) throw new Error("amountSats must be a positive safe integer");
        const rawLock = input.locktimeSeconds ?? input.locktime_seconds;
        let locktimeSeconds = null;
        if (rawLock != null && rawLock !== "") {
          locktimeSeconds = Number(rawLock);
          if (!Number.isSafeInteger(locktimeSeconds) || locktimeSeconds <= 0) throw new Error("locktimeSeconds must be a positive integer");
        }
        return { action: "send", amountSats, locktimeSeconds };
      }
      if (typeof input.invoice !== "string" || !input.invoice.trim()) throw new Error("BOLT11 invoice required");
      const cleanInvoice = input.invoice.trim().replace(/^lightning:/i, "").toLowerCase();
      const decoded = decodeBolt11(cleanInvoice);
      if (decoded.network === "mainnet") throw new Error("financial execution is limited to test networks; mainnet invoices are refused");
      if (decoded.amountMsat == null || decoded.amountMsat <= 0 || decoded.amountMsat % 1000 !== 0) {
        throw new Error("the invoice must state a positive whole amount in sats");
      }
      if (!decoded.paymentHash) throw new Error("the invoice has no payment hash");
      const feeLimitSats = input.maxFeeSats == null || input.maxFeeSats === "" ? null : Number(input.maxFeeSats);
      if (feeLimitSats != null && (!Number.isSafeInteger(feeLimitSats) || feeLimitSats < 0)) {
        throw new Error("maxFeeSats must be a nonnegative safe integer");
      }
      return {
        action: "melt",
        invoice: cleanInvoice,
        amountSats: decoded.amountMsat / 1000,
        paymentHash: decoded.paymentHash,
        invoiceNetwork: decoded.network,
        destination: decoded.payeeNodeKey || null,
        description: decoded.description || "",
        expiresAt: new Date((decoded.timestamp + decoded.expirySeconds) * 1000).toISOString(),
        feeLimitSats,
      };
    },
    async prepare(ctx, intent, policy) {
      if (intent.action === "melt" && !ALLOWED_INVOICE_NETS[ctx.network]?.has(intent.invoiceNetwork)) {
        throw new Error(`invoice is for ${intent.invoiceNetwork}, the Cashu mint is on ${ctx.network}`);
      }
      if (typeof ctx.mint?.info === "function") {
        const info = await ctx.mint.info();
        if (info?.network && !TEST_NETWORKS.has(info.network)) throw new Error("financial execution is limited to Cashu mints on test networks");
        if (intent.action === "melt" && info?.nuts?.["5"]?.disabled) throw new Error("mint has disabled Lightning melting");
        if (intent.action === "send" && info?.nuts?.["3"]?.disabled) throw new Error("mint has disabled ecash token swaps");
      }
      const balanceSats = await readBalanceSats(ctx);
      if (intent.action === "send") {
        return {
          action: "send",
          mintUrl: ctx.mintUrl,
          wallet: ctx.workDir,
          amountSats: intent.amountSats,
          feeSats: 0,
          ...(intent.locktimeSeconds != null ? { locktimeSeconds: intent.locktimeSeconds } : {}),
          balanceSats,
        };
      }
      let feeLimitSats;
      let meltQuoteId = null;
      let expiresAt = intent.expiresAt;
      if (typeof ctx.mint?.meltQuote === "function") {
        const quote = await ctx.mint.meltQuote({ request: intent.invoice, unit: ctx.unit });
        if (!quote || typeof quote !== "object") throw new Error("mint returned an invalid melt quote");
        if (quote.amount != null && Number(quote.amount) !== intent.amountSats) throw new Error("mint melt quote amount does not match invoice");
        const reserve = Number(quote.fee_reserve ?? 0);
        if (!Number.isSafeInteger(reserve) || reserve < 0) throw new Error("mint returned an invalid fee reserve");
        if (intent.feeLimitSats != null && reserve > intent.feeLimitSats) {
          throw new Error(`mint fee reserve (${reserve} sats) exceeds maxFeeSats (${intent.feeLimitSats})`);
        }
        feeLimitSats = intent.feeLimitSats ?? reserve;
        if (quote.quote != null) meltQuoteId = String(quote.quote);
        if (quote.expiry != null) {
          const expiryMs = Number(quote.expiry) * 1000;
          if (Number.isFinite(expiryMs) && expiryMs < new Date(expiresAt).getTime()) expiresAt = new Date(expiryMs).toISOString();
        }
      } else {
        feeLimitSats = intent.feeLimitSats ?? defaultFeeLimitSats(intent.amountSats, policy);
      }
      return {
        action: "melt",
        mintUrl: ctx.mintUrl,
        wallet: ctx.workDir,
        ...(intent.destination ? { to: intent.destination } : {}),
        amountSats: intent.amountSats,
        feeLimitSats,
        paymentHash: intent.paymentHash,
        ...(intent.description ? { description: intent.description } : {}),
        ...(meltQuoteId ? { meltQuoteId } : {}),
        balanceSats,
        invoice: intent.invoice,
        expiresAt,
      };
    },
    conflicts(proposal, proposals) {
      if (proposal.action !== "melt") return null;
      const taken = proposals.some(
        p => railOf(p) === "cashu" && p.action === "melt" && p.paymentHash === proposal.paymentHash && !SETTLED_ELSEWHERE.has(p.status),
      );
      return taken ? "this invoice already has an open or paid Cashu melt proposal" : null;
    },
    async live(ctx, p) {
      approvedMintUrl(ctx.mintUrl); // Approval may have been revoked during human review.
      if (p.mintUrl !== ctx.mintUrl) throw new Error("proposal was prepared for a different Cashu mint");
      if (p.wallet !== ctx.workDir) throw new Error("proposal was prepared for a different Cashu wallet");
      return { balanceSats: await readBalanceSats(ctx) };
    },
    reference(p) {
      if (!p.sendStartedAt) return null;
      return p.action === "melt" ? (p.txid || p.paymentHash) : (p.tokenHash || p.id);
    },
    async execute(ctx, p, record) {
      try { record({ sendStartedAt: new Date().toISOString() }, "sending"); }
      catch (err) { throw notExecuted(err); }
      if (p.action === "send") {
        const raw = await ctx.wallet.send(p.amountSats, p.locktimeSeconds);
        const token = extractToken(raw);
        if (!token) throw new Error("wallet did not return an ecash token");
        // The CLI doesn't know our proposal ID. Persist only the token digest
        // before settlement; interruptions before this point need manual review.
        const tokenHash = sha256(token);
        record({ tokenHash }, "send_token_hash");
        const feePaidSats = checkedFee(p.feeSats, typeof raw === "object" ? raw.feePaidSats : undefined) ?? 0;
        return { status: "confirmed", feePaidSats, token, tokenHash };
      }
      // meltQuoteId is the approval-bound fee estimate. The CLI creates its own
      // quote, whose ID is the transaction reference for this melt.
      // F-05: the pinned cdk-cli is not vendored, so no `--max-fee-sats` style
      // flag could be verified; an invented flag could be ignored and pay above
      // the limit silently. The limit is therefore enforced before approval by
      // the `fee_reserve` check in `prepare`, and after payment by the `fee_paid`
      // check in `parseMeltOutcome`, which warns on a violation instead of
      // hiding it behind a failed or unknown status.
      const raw = await ctx.wallet.melt(p.invoice, {
        maxFeeSats: p.feeLimitSats,
        onQuote: txid => record({ txid }, "melt_quote"),
      });
      const outcome = parseMeltOutcome(p, raw);
      if (!outcome) throw new Error("cashu melt is in an unknown pending state");
      return outcome;
    },
    async reconcile(ctx, p) {
      if (p.action === "melt") {
        // Throwing leaves the reservation intact, including for legacy records.
        if (!p.txid) throw new Error("Cashu melt outcome unknown: missing execution quote ID");
        if (typeof ctx.mint?.meltQuoteState !== "function") throw new Error("cannot query Cashu melt quote");
        const q = await ctx.mint.meltQuoteState(p.txid);
        if (q?.quote != null && String(q.quote) !== p.txid) throw new Error("Cashu melt quote ID mismatch");
        return parseMeltOutcome(p, q) || { status: "submitted" };
      }
      const guidance = "Cashu send outcome unknown; manually check the original wallet's outgoing history and token proofs at the approved mint before retrying";
      if (p.wallet !== ctx.workDir || p.mintUrl !== ctx.mintUrl) throw new Error(guidance);
      let raw;
      try { raw = await ctx.wallet.checkPending(p); } catch { throw new Error(guidance); }
      const result = parseCheckPending(raw, p);
      // The engine preserves the existing reservation on throw; unknown isn't a settlement.
      if (result.status === "unknown") throw new Error(guidance);
      if (result.status === "failed") return { status: "failed", failureReason: "not_sent" };
      return { status: result.status, ...(result.tokenHash ? { tokenHash: result.tokenHash } : {}) };
    },
  };
}
