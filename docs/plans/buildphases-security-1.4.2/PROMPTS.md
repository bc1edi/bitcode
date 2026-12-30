# Prompt Cards for bitcode Desktop (`T0`–`T14`)

Copy each card into bitcode Desktop (permission mode: `assisted`, root agent `bitcode` on `openrouter/openai/gpt-6.3-astra`).  
Every card is sized to stay well below bitcode's `60 steps / 200 tool calls` budget and uses at most **2 sub-agent delegations per turn** (`script` writes/tests, `hash` / `node` / `merkle` inspect read-only).

---

## Wave 0 — Baseline

### `T0` — Baseline & Audit Verification (1 chat)
```text
Task T0 (Baseline): Prepare the security audit workspace on commit 74a103c.
1. Delegate to `script`: check `git status` and `git rev-parse --short HEAD`, create branch `security/audit-fixes-1.4.2` if not present, run `npm run check`, `npm run test:desktop`, `npm --prefix mobile test`, and run `npm audit --json` in root, `desktop/`, and `mobile/`.
2. Report: git commit/branch, pass/fail counts for all three test suites, and exact Critical/High/Moderate `npm audit` counts for root, desktop, and mobile.
Do not edit any code in T0.
```

---

## Wave 1 — High Severity (3 parallel Desktop worktree chats)

### `T1` — Chat 1 (Worktree): `N-01` Mainnet Guard on Direct Payment Tools & `signPsbt`
```text
Task T1 (Finding N-01, High): Enforce test-network guard on direct payment tools and `signPsbt`.
Owned files ONLY:
- `src/finance/network-guard.mjs` (new shared helper)
- `src/cashu/tools.mjs` (lines ~152, 167: `cashu_pay_request`)
- `src/lightning/tools.mjs` (line ~125: `taproot_asset_send`)
- `src/bitcoin/tools.mjs` (line ~115: `btc_broadcast`)
- `src/coinjoin/tools.mjs` (lines ~68, 86: `cj_wallet_drain`)
- `src/bitcoin/wallet.mjs` (lines ~221-266: `signPsbt` and mainnet guard ONLY — do NOT edit `persist` at line 30)
- new/updated tests in `tests/`

Workflow (max 2 delegations):
1. Delegate to `script`:
   - Create shared `assertTestNetwork()` in `src/finance/network-guard.mjs` and call it at entry of `cashu_pay_request`, `taproot_asset_send`, `btc_broadcast`, and `cj_wallet_drain`.
   - Where a node or mint exposes live network/chain metadata, verify the live network instead of trusting config strings alone.
   - In `src/bitcoin/wallet.mjs` (`signPsbt`), block mainnet signing even when `broadcast: false` unless `allowMainnetSpend` is explicitly enabled.
   - Add unit tests proving that with mainnet config and without `allowMainnetSpend`, all 4 tools and `signPsbt` refuse before signing or making outbound calls.
   - Run targeted tests via `node --test`.
2. Delegate to `hash` (read-only): read the modified files listed above and verify no mainnet bypass remains for `broadcast: false` or any of the 4 tools.

Fixed when: With mainnet settings and no `allowMainnetSpend`, all 4 tools and `signPsbt` refuse before signing or contacting external services, and tests pass.
```

### `T2` — Chat 2 (Worktree): `N-02` Cashu Quote Tracking & Reconcile
```text
Task T2 (Finding N-02, High): Prevent paid Cashu melts from reconciling as `failed`.
Owned files ONLY:
- `src/finance/rails/cashu.mjs` (lines ~197-209, ~263: quote tracking and reconcile ONLY — do NOT edit `parseMeltOutcome` at line 88, mint blocklist at line 11, or `checkPending`)
- `src/cashu/wallet.mjs` (lines ~20-65: `melt` output parsing and `runCdk` timeout)
- Cashu tests in `tests/`

Workflow (max 2 delegations):
1. Delegate to `script`:
   - Capture `Quote ID: ...` emitted by `cdk-cli` on stdout/stderr before payment executes (including when the process errors or times out) and persist that actual paid quote ID on the payment record.
   - In `src/finance/rails/cashu.mjs` reconcile, query the actual paid quote ID; if unknown, keep status `unknown` and NEVER mark `failed` solely because an unused pre-quote (`q1`) is `UNPAID` (do not refund spending limits on unknown outcomes).
   - Increase or make configurable the 30s timeout in `runCdk` for slower Lightning payments.
   - Add regression tests simulating `q1=UNPAID`, `q2=PAID` followed by disconnect/timeout.
   - Run targeted Cashu tests via `node --test`.
2. Delegate to `hash` (read-only): read `src/finance/rails/cashu.mjs` and `src/cashu/wallet.mjs` and confirm `q1=UNPAID` / `q2=PAID` can only yield `confirmed` or `unknown`, never `failed`.

Fixed when: Reconcile after disconnect returns `confirmed` (when `q2` captured) or `unknown`, never `failed`, and tests pass.
```

### `T3` — Chat 3 (Worktree): `F-02` Respect `permissions.mode` in `-p` Oneshot Mode
```text
Task T3 (Finding F-02, High): Stop `-p` oneshot mode from auto-approving shell commands when `permissions.mode` is `suggest`.
Owned files ONLY:
- `src/commands/oneshot.mjs` (line ~42: `hooks.approve`)
- oneshot tests in `tests/`

Workflow (max 2 delegations):
1. Delegate to `script`:
   - Update `hooks.approve` in `src/commands/oneshot.mjs` so it always uses the resolved permissions:
     `hooks.approve = (tc, tool) => !requiresPaymentApproval(tool) && mayAutoApprove({ tool, args: tc.args, permissions });`
   - Ensure `permissions.allow` and explicit `--permission full-auto` still work while respecting sandbox constraints.
   - Add regression tests running oneshot approval with `permissions.mode: "suggest"` (and no `--permission` flag) confirming an unlisted shell command is refused.
   - Run targeted tests via `node --test`.
2. Delegate to `hash` (read-only): read `src/commands/oneshot.mjs` and verify payment tools and unlisted shell commands are both refused under `suggest`.

Fixed when: Under `permissions.mode: "suggest"` without `--permission`, arbitrary shell commands in `-p` mode are refused, and tests pass.
```

### `T4` — Chat 3 (FIFO Queue after `T3`): `F-01` `web_fetch` Approval, Allowlist & SSRF Guard
```text
Task T4 (Finding F-01, High): Require approval/allowlist for `web_fetch` and build a reusable URL/IP SSRF guard.
Owned files ONLY:
- `src/security/url-guard.mjs` (new shared helper — design for reuse by RGB in Wave 2)
- `src/workspace-tools.mjs` (line ~26: `web_fetch`)
- config schema/docs if needed for trusted fetch destinations, plus new tests in `tests/`

Workflow (max 2 delegations):
1. Delegate to `script`:
   - Create `src/security/url-guard.mjs`: resolve DNS to real IP(s), always block cloud metadata IPs/hosts (`169.254.169.254`, `169.254.170.2`, `fd00:ec2::254`, `metadata.google.internal`), reject private/loopback IPs unless the exact host/origin is explicitly listed in user-trusted destinations, and validate every redirect hop before connecting.
   - Update `web_fetch` in `src/workspace-tools.mjs`: remove unconditional read-only bypass; prompt before first fetch to any unlisted destination showing full URL; in `-p` mode allow only allowlisted destinations; in `localOnly` mode allow only allowlisted loopback destinations.
   - Add tests covering: unlisted URL blocked without approval, allowlisted `localhost:3000` permitted, redirect to private IP blocked, cloud metadata blocked, `-p` mode, and `localOnly` mode.
   - Run targeted tests via `node --test`.
2. Delegate to `hash` (read-only): read `src/security/url-guard.mjs` and `src/workspace-tools.mjs` and check for IPv4-mapped IPv6 (`::ffff:127.0.0.1`), redirect bypasses, and DNS rebinding gaps.

Fixed when: Unlisted URLs and private redirects never connect without approval, allowlisted local dev servers still work, and tests pass.
```

---

## Wave 2 — Medium Severity (3 parallel Desktop worktree chats after Gate 1)

### `T5a` — Chat 1 (Worktree): `N-03` & `F-05` Cashu Fee Parsing & Limit Enforcement
```text
Task T5a (Findings N-03 & F-05, Medium): Parse real `cdk-cli` `fee_paid=` output and prevent unguarded Cashu melts above fee limits.
Owned files ONLY:
- `src/finance/rails/cashu.mjs` (lines ~88, ~258-270: `parseMeltOutcome` and melt fee limit handling)
- `src/cashu/wallet.mjs` (line ~52: `melt` invocation)
- Cashu tests in `tests/`

Workflow (max 2 delegations):
1. Delegate to `script`:
   - [N-03] Update `parseMeltOutcome` (`src/finance/rails/cashu.mjs:88`) to parse `fee_paid=<n>` from real `cdk-cli` output (keeping backwards compatibility with `fee: <n> sats`). Never treat an unparseable fee as within limit. If fee exceeds limit, record that payment occurred AND violated the fee limit with an explicit warning (never mark `failed`).
   - [F-05] Check whether pinned `cdk-cli` accepts `maxFeeSats`/`quoteId`. If supported, pass them; if not supported by the pinned binary, refuse silent unguarded melt or require explicit pre-flight warning/guard so a quote exceeding `maxFeeSats` is never paid silently.
   - Add tests with real `cdk-cli` output strings (`fee_paid=500` against limit `5`) and above-limit quote refusal.
   - Run Cashu tests via `node --test`.
2. Delegate to `hash` (read-only): verify `parseMeltOutcome` and the pre-payment fee gate in `src/finance/rails/cashu.mjs` and `src/cashu/wallet.mjs`.

Fixed when: Limit 5 with `fee_paid=500` records 500 + explicit limit-violation warning (not `failed`), quotes above limit are not paid silently, and tests pass.
```

### `T5b` — Chat 1 (FIFO Queue after `T5a`): `F-04` & `F-06` Cashu Mint Allowlist & `checkPending`
```text
Task T5b (Findings F-04 & F-06, Medium): Enforce approved Cashu mint allowlist with trailing-dot normalization and structured `checkPending` reconciliation.
Owned files ONLY:
- `src/finance/rails/cashu.mjs` (lines ~11, ~180, ~263)
- `src/cashu/wallet.mjs` (line ~84: `checkPending`)
- Cashu tests in `tests/`

Workflow (max 2 delegations):
1. Delegate to `script`:
   - [F-04] Require user-approved Cashu mint allowlist (consistent with Desktop). Normalize mint hosts by stripping trailing dots (`mint.minibits.cash.` -> `mint.minibits.cash`). Keep the known-mainnet blocklist as a secondary safety net. Do NOT require a non-standard `network` field from mint info.
   - [F-06] Parse plain-text `checkPending` output (`src/cashu/wallet.mjs:84`) into a structured status matched specifically to the payment/token being reconciled. Without proof for that specific send, keep status `unknown` with actionable manual-check guidance.
   - Add tests for trailing-dot bypass, unapproved mint refusal, and real-text `checkPending` parsing (sent vs unsent vs unproven `unknown`).
   - Run Cashu tests via `node --test`.
2. Delegate to `hash` (read-only): verify trailing-dot normalization and `checkPending` reconciliation cannot misclassify an unproven send.

Fixed when: Unapproved mints (with or without trailing dot) are refused, `checkPending` accurately distinguishes proven vs unproven sends, and tests pass.
```

### `T6` — Chat 2 (Worktree): `F-03` Unified Sensitive Path Denylist + Symlink Resolution
```text
Task T6 (Finding F-03, Medium): Block `.ssh`, `.aws`, `.gnupg`, `.env*` (allowing `.env.example`/`.env.sample`/`.env.template`), and `.git-credentials` across all file tools, mentions, and shell boundary.
Owned files ONLY:
- `src/security/path-denylist.mjs` (new shared denylist helper)
- `src/file-tools.mjs` (lines ~56, 191, 222, 257, 306 — do NOT touch `grep` ReDoS worker logic at line 334)
- `src/shell-boundary.mjs` (lines ~103, 170)
- `src/mentions.mjs`
- file-tool / mention / shell-boundary tests in `tests/`

Workflow (max 2 delegations):
1. Delegate to `script`:
   - Create `src/security/path-denylist.mjs` enforcing one shared deny list (`.ssh`, `.aws`, `.gnupg`, `.env*` except `.env.example`/`.env.sample`/`.env.template`, `.git-credentials`) after resolving symlinks via `realpathSync` (walking up to nearest existing parent for new files).
   - Wire it uniformly into `defaultResolvePath` (`read_file`, `grep`, `glob`, `write_file`, `edit_file`), `@file` mentions (`src/mentions.mjs`), and `src/shell-boundary.mjs`.
   - Add tests for every tool on `.env`, `.ssh/id_rsa`, `.aws/credentials`, `.git-credentials`, symlink pointing to `.env`, and allowed `.env.example`.
   - Run tests via `node --test`.
2. Delegate to `hash` (read-only): read `src/security/path-denylist.mjs`, `src/file-tools.mjs`, `src/shell-boundary.mjs`, and `src/mentions.mjs` to confirm symlink and case/path-separator edge cases are closed.

Fixed when: Every file tool and `@file` mention refuses all listed sensitive paths (including via symlinks) while still allowing `.env.example`, and tests pass.
```

### `T7` — Chat 3 (Worktree): `F-07` & `F-08` RGB Amount Verification & Invoice Endpoint SSRF Guard
```text
Task T7 (Findings F-07 & F-08, Medium): Verify RGB transfer amounts strictly and guard RGB invoice endpoints with `src/security/url-guard.mjs`.
Owned files ONLY:
- `src/finance/rails/rgb.mjs` (lines ~40, ~385-394, ~544-567)
- RGB finance tests in `tests/`

Workflow (max 2 delegations):
1. Delegate to `script`:
   - [F-07] Confirm actual `amount_raw` from the node's transfer record on both MCP and direct node paths. If `amount_raw` is missing, keep payment state `unknown` (never mark verified/submitted or failed). Document which RGB node version exposes the amount field.
   - [F-08] Reuse `src/security/url-guard.mjs` (from Wave 1 `T4`) inside RGB invoice endpoint validation (`src/finance/rails/rgb.mjs:40`). Reject local/private endpoints and resolved private IPs before creating a proposal unless explicitly in the user's allowed endpoint list; attach a review warning for unknown external endpoints.
   - Add unit tests for missing `amount_raw` (`unknown`), direct-node amount mismatch, unlisted private RGB endpoint rejection, and allowlisted local test endpoint acceptance.
   - Run RGB tests via `node --test`.
2. Delegate to `node` (read-only, local Ollama) OR `hash` (read-only): read `src/finance/rails/rgb.mjs` and confirm `F-07` and `F-08` match RGB protocol behavior and reuse `url-guard.mjs`.

Fixed when: Responses missing an amount stay `unknown`, unlisted private RGB endpoints are rejected pre-proposal, and tests pass.
```

---

## Wave 3 — Low Severity (3 parallel Desktop worktree chats after Gate 2)

### `T8` — Chat 1 (Worktree): `F-09` & `F-16` Atomic `0o600` Wallet Persist & Windows `store.mjs` Safety
```text
Task T8 (Findings F-09 & F-16, Low): Harden Bitcoin wallet file persistence and skip directory `fsync` on Windows.
Owned files ONLY:
- `src/bitcoin/wallet.mjs` (line ~30: `persist` ONLY)
- `src/finance/store.mjs` (lines ~44-56: directory sync)
- wallet & finance store tests in `tests/`

Workflow (max 2 delegations):
1. Delegate to `script`:
   - [F-09] In `src/bitcoin/wallet.mjs` (`persist`): create parent dir with mode `0o700`, open temp file with `openSync(tmp, "wx", 0o600)`, write, `fsyncSync`, close, and atomically rename over target. Do not swallow permission/`chmod` errors on Linux/macOS.
   - [F-16] In `src/finance/store.mjs:51`: skip directory `fsync` only when `process.platform === "win32"`, keeping full directory sync on POSIX.
   - Add tests verifying `0o700`/`0o600` modes, interrupted write preserving the old wallet file, and the Windows branch behavior.
   - Run targeted tests via `node --test`.
2. Delegate to `hash` (read-only): verify no race window exposes wallet secrets at creation time in `src/bitcoin/wallet.mjs`.

Fixed when: Wallet files are never group/world readable, interrupted writes preserve previous state, `win32` avoids directory `fsync` `EPERM`, and tests pass.
```

### `T9` — Chat 1 (FIFO Queue after `T8`): `F-10` & `F-11` BOLT11 Signature Verification & Secret Redaction
```text
Task T9 (Findings F-10 & F-11, Low): Verify BOLT11 invoice signatures/bounds and expand credential redaction in `src/secrets.mjs`.
Owned files ONLY:
- `src/lightning/bolt11.mjs` (line ~88: `decodeBolt11`)
- `src/secrets.mjs` (lines ~12-33; read `src/diagnostics-export.mjs` read-only for credential patterns)
- `package.json` / `package-lock.json` ONLY if a vetted BOLT11/secp256k1 verifier is needed (prefer existing installed crypto deps if already present)
- tests in `tests/`

Workflow (max 2 delegations):
1. Delegate to `script`:
   - [F-10] Upgrade `decodeBolt11` (`src/lightning/bolt11.mjs:88`) to verify the cryptographic signature, enforce a maximum invoice length, and reject truncated/malformed tagged fields. Add tests with all-zero signatures, wrong signatures, oversized strings, and truncated fields.
   - [F-11] Port ONLY credential-redaction rules from `src/diagnostics-export.mjs` into `src/secrets.mjs` (quoted/JSON-array mnemonics, macaroons, JWTs, `?access_token=...`, labeled secrets). Do NOT redact normal Bitcoin addresses, Lightning invoices, or txids needed by the agent.
   - Add positive tests per secret format and negative tests proving normal BTC addresses, invoices, and txids remain intact.
   - Run tests via `node --test`.
2. Delegate to `hash` (read-only): read `src/lightning/bolt11.mjs` and `src/secrets.mjs` and confirm zeroed/tampered invoices fail and normal Bitcoin data is never mangled.

Fixed when: Tampered/zero-signature BOLT11 invoices are rejected, all listed secret formats are redacted without touching normal Bitcoin data, and tests pass.
```

### `T10` — Chat 2 (Worktree): `F-12` `grep` ReDoS Isolation via Worker Thread + Timeout
```text
Task T10 (Finding F-12, Low): Prevent catastrophic regex backtracking in `grep` from freezing the main thread.
Owned files ONLY:
- `src/file-tools.mjs` (lines ~334-354: `grep` ONLY — preserve `F-03` denylist!)
- `src/workers/grep-worker.mjs` (new `worker_threads` worker)
- grep tests in `tests/`

Workflow (max 2 delegations):
1. Delegate to `script`:
   - Enforce a maximum regex pattern length in `grep`.
   - Execute regex matching inside a `worker_threads` worker (`src/workers/grep-worker.mjs`) terminated cleanly after a short timeout (e.g. 2-3s) or on `AbortSignal` cancellation, keeping the `F-03` denylist intact.
   - Add a regression test running `(a+)+$` against a 30+ char line verifying it aborts quickly with a timeout error and leaves the main thread responsive.
   - Run tests via `node --test`.
2. Delegate to `hash` (read-only): verify worker termination cleans up resources on both timeout and abort signal, and does not bypass `F-03` path filtering.

Fixed when: `(a+)+$` stops quickly with a timeout message while the main thread stays responsive, and tests pass.
```

### `T11` — Chat 2 (FIFO Queue after `T10`): `F-13` & `F-14` Desktop Fetch Limits & Signed Update Button
```text
Task T11 (Findings F-13 & F-14, Low): Stream-bound `networkFetch` downloads and wire the Desktop update button through signature verification.
Owned files ONLY:
- `desktop/core/controller/approvals.mjs` (line ~143: `networkFetch`)
- `desktop/main.mjs` (lines ~330, ~457: `app.update.check`)
- `desktop/core/controller.mjs` (lines ~138-146: `updater.check` / `updater.verify`)
- desktop tests in `desktop/tests/`

Workflow (max 2 delegations):
1. Delegate to `script`:
   - [F-13] In `networkFetch` (`desktop/core/controller/approvals.mjs:143`), stream response chunks and abort immediately once 256 KB is exceeded; combine `AbortSignal.timeout(...)` with the run's abort signal via `AbortSignal.any`.
   - [F-14] Connect `app.update.check` (`desktop/main.mjs:457`) to the signature-verifying update path in `desktop/core/controller.mjs:138`. Hardcode the repository and release public key inside app code, ignoring any renderer-supplied repo/key values, allow invocation only from a human user action, and surface verification failures clearly.
   - Add desktop tests for endless/slow streams aborting automatically and badly signed releases being rejected from the update button path.
   - Run `npm run test:desktop`.
2. Delegate to `hash` (read-only): audit `desktop/main.mjs`, `desktop/core/controller.mjs`, and `desktop/core/controller/approvals.mjs` to ensure renderer parameters cannot override repo/public key.

Fixed when: Endless/slow fetches abort cleanly within byte/time caps, invalid release signatures are rejected by the update button, and desktop tests pass.
```

### `T12` — Chat 3 (Worktree): `F-15` Dependency Upgrades, CI `npm audit`, and SHA-Pinned Actions
```text
Task T12 (Finding F-15, Low): Upgrade vulnerable dependencies (Electron >= 44.9.1, Desktop & Mobile), add CI `npm audit`, and pin GitHub Actions to commit SHAs.
Owned files ONLY:
- `desktop/package.json`, `desktop/package-lock.json`
- `mobile/package.json`, `mobile/package-lock.json`
- `.github/workflows/*`

Workflow (max 2 delegations):
1. Delegate to `script`:
   - Run `npm audit` in root, `desktop/`, and `mobile/`.
   - Upgrade Electron in `desktop/package.json` to `>=44.9.1` (latest safe 44.x) and update vulnerable Desktop and Mobile packages.
   - Add `npm audit` checks across root, `desktop/`, and `mobile/` in CI, and pin all GitHub Actions in `.github/workflows/*.yml` to full commit SHAs (matching `.github/workflows/mobile.yml`).
   - Run `npm run check`, `npm run test:desktop`, `npm --prefix mobile run typecheck`, `npm --prefix mobile test`. Document written justification for any residual build-only advisory that cannot be upgraded without a breaking change.
2. Delegate to `hash` (read-only): inspect `.github/workflows/*` and `npm audit` output to verify every action is SHA-pinned and no unexplained Critical/High advisory remains.

Fixed when: Zero unexplained Critical/High advisories remain across root/desktop/mobile, all CI actions are SHA-pinned, and all tests pass.
```

---

## Wave 4 — Final QA, Diff Review & Changelog (1 shared channel after Gate 3)

### `T13` — Full Verification Matrix (All 19 Findings)
```text
Task T13 (Final QA): Verify all 19 audit findings on integrated branch `security/audit-fixes-1.4.2`.
1. Delegate to `script`: run `npm run check`, `npm run test:desktop`, `npm --prefix mobile run typecheck`, `npm --prefix mobile test`, and `npm audit` on root, `desktop/`, and `mobile/`.
2. Delegate to `hash` (read-only): produce a 19-row PASS/FAIL table for N-01..N-03 and F-01..F-16 mapping each finding's "Fixed when" criterion to the exact test file and result observed.
```

### `T14` — Diff Review, `CHANGELOG.md` & Social Devlog Summary
```text
Task T14 (Final Review, Changelog & Social Summary):
1. Delegate to `merkle` (read-only): review the full diff against `74a103c` for regressions, leftover debug code, hardcoded secrets, or cross-platform error handling gaps; draft the `CHANGELOG.md` entry explicitly calling out user-facing changes (`F-02` `-p` permissions, `F-01` `web_fetch` allowlist/approval, `F-04` Cashu mint allowlist, `F-05` Cashu melt fee-limit guard); and summarize verified non-sensitive metrics (total new tests, files changed, `npm audit` before vs after) for `docs/plans/buildphases-security-1.4.2/social-content-log.md`.
2. Delegate to `script`: write the approved `CHANGELOG.md` update and metrics summary into `docs/plans/buildphases-security-1.4.2/social-content-log.md`, then re-run `npm run check` to confirm a clean green tree.
```
