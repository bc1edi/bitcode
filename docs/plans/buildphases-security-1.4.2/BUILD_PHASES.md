# Audit 1.4.2: 5 Models vs 19 Security Bugs (BuildPhases)

Target repository: `bc1edi/bitcode` `1.4.1`, baseline commit `74a103c` (Mutinynet `1.x` line).  
Working branch: `security/audit-fixes-1.4.2`.  
Execution engine: **bitcode Desktop** (`maxActive: 3` parallel chats on isolated git worktrees + FIFO message queue) and **bitcode CLI** (`satModels` supported).

> **Scope invariant**: Fix all **19 findings** (`4 High`, `7 Medium`, `8 Low`) in strict severity order without breaking existing wallet/finance tests or weakening human payment approvals. Mainnet (`2.0.0`) remains disabled by default.

---

## Five-Family Model Routing (OpenRouter + Local Ollama)

| Role | Config Key | Exact Model Spec | Locality | Tools / Role Boundary |
| --- | --- | --- | --- | --- |
| **Root Orchestrator** | `model` | `openrouter/openai/gpt-6.3-astra` | Cloud | Coordinates turns, delegates to Sats, runs wave gates |
| **Script** | `satModels.script` | `openrouter/z-ai/glm-5.4` | Cloud | **Only writer Sat**: `read_file`, `list_dir`, `write_file`, `edit_file`, `bash` |
| **Hash** | `satModels.hash` | `openrouter/qwen/qwen4-max` | Cloud | **Read-only** security audit, bypass analysis, `"Fixed when"` checks |
| **Merkle** | `satModels.merkle` | `openrouter/deepseek/deepseek-v4-pro-0813` | Cloud | **Read-only** diff review, regression check, changelog drafting |
| **Node** | `satModels.node` | `ollama/gemma4-26b:latest` | Local (`$0`) | **Read-only** Bitcoin / Cashu / RGB / Lightning protocol context |

### Native bitcode Constraints Honored by This Plan
1. **Only `script` (and root `bitcode`) can edit files or run `bash`** (`src/sats/policy.mjs`). `hash`, `merkle`, and `node` are strictly read-only and do not have `grep`/`glob` — every prompt card in [`PROMPTS.md`](PROMPTS.md) supplies exact file paths and verified line numbers at `74a103c`.
2. **Per-turn limits**: `maxSteps: 60`, `maxTotalToolCalls: 200` (`desktop/core/controller/runs.mjs:240`). Complex findings (like Cashu Medium `N-03`/`F-05`/`F-04`/`F-06`) are split across sequential FIFO turns (`T5a` → `T5b`) so runs never hit `max_steps`.
3. **Delegation limits**: `depth: 1`, serial delegations inside one chat, `MAX_DELEGATIONS_PER_TURN = 2` in shared channels (`src/sats/channels.mjs:7`). Every turn card uses **at most 2 delegations** (typically `script` to patch+test, then `hash` to verify `"Fixed when"`).
4. **Parallelism**: Up to **`maxActive: 3`** concurrent Desktop chats on disjoint file sets via git worktrees (`worktree.integrate` at each gate). `maxLocal: 1` serializes local `Node` (`ollama/gemma4-26b:latest`) calls cleanly without RAM contention, and Root (cloud) → Node (local) triggers zero egress prompts.

---

## Wave Map & Disjoint File Ownership

### Wave 0 — Baseline (1 chat, read-only + branch setup)

| Turn | Findings | Sats | Scope |
| --- | --- | --- | --- |
| `T0` | Setup | Root + `script` | Create branch `security/audit-fixes-1.4.2`, run baseline tests (`npm run check`, `npm run test:desktop`, `npm --prefix mobile test`) and `npm audit --json` on root/`desktop`/`mobile` |

---

### Wave 1 — High Severity (4 findings · 3 parallel Desktop worktree chats)

| Chat | Turn(s) | Findings | Exclusive Owned Files (verified on `74a103c`) |
| --- | --- | --- | --- |
| **Chat 1** | `T1` | `N-01` | `src/finance/network-guard.mjs` (new), `src/cashu/tools.mjs:152,167`, `src/lightning/tools.mjs:125`, `src/bitcoin/tools.mjs:115`, `src/coinjoin/tools.mjs:68,86`, `src/bitcoin/wallet.mjs:221-266` (`signPsbt` & mainnet guard only; do NOT edit `persist` at line 30) |
| **Chat 2** | `T2` | `N-02` | `src/finance/rails/cashu.mjs:197-209,263` (quote tracking & reconcile only), `src/cashu/wallet.mjs:20-65` (`melt` stdout/stderr `Quote ID` capture & `runCdk` timeout) |
| **Chat 3** | `T3` → FIFO `T4` | `F-02`, then `F-01` | `T3`: `src/commands/oneshot.mjs:42` · `T4`: `src/security/url-guard.mjs` (new, reusable by RGB in Wave 2), `src/workspace-tools.mjs:26` |

**Gate 1 (Integrate Chat 1 + 2 + 3 worktrees onto `security/audit-fixes-1.4.2`)**:
```bash
npm run check
node --test tests/finance-*.test.mjs tests/oneshot*.test.mjs
```
Proceed to Wave 2 only after Gate 1 is green and `N-01`, `N-02`, `F-02`, `F-01` pass their `"Fixed when"` checks.

---

### Wave 2 — Medium Severity (7 findings · 3 parallel Desktop worktree chats)

| Chat | Turn(s) | Findings | Exclusive Owned Files (verified on `74a103c`) |
| --- | --- | --- | --- |
| **Chat 1** | `T5a` → FIFO `T5b` | `N-03`, `F-05` then `F-04`, `F-06` | `src/finance/rails/cashu.mjs:11,88,180,258-270`, `src/cashu/wallet.mjs:52,84` |
| **Chat 2** | `T6` | `F-03` | `src/security/path-denylist.mjs` (new), `src/file-tools.mjs:56,191,222,257,306` (`defaultResolvePath`, read/glob/edit — do NOT edit `grep` ReDoS at line 334), `src/shell-boundary.mjs:103,170`, `src/mentions.mjs` |
| **Chat 3** | `T7` | `F-07`, `F-08` | `src/finance/rails/rgb.mjs:40,385-394,544-567` (reuses `src/security/url-guard.mjs` from `T4`) |

**Gate 2 (Integrate Chat 1 + 2 + 3 worktrees)**:
```bash
npm run check
npm run test:desktop
```
Verify `F-01` and `F-08` share `src/security/url-guard.mjs` with no duplication. Proceed to Wave 3 only with Gate 2 green.

---

### Wave 3 — Low Severity (8 findings · 3 parallel Desktop worktree chats)

| Chat | Turn(s) | Findings | Exclusive Owned Files (verified on `74a103c`) |
| --- | --- | --- | --- |
| **Chat 1** | `T8` → FIFO `T9` | `F-09`, `F-16`, then `F-10`, `F-11` | `T8`: `src/bitcoin/wallet.mjs:30` (`persist`), `src/finance/store.mjs:44-56` · `T9`: `src/lightning/bolt11.mjs:88`, `src/secrets.mjs:12-33` (read-only reference: `src/diagnostics-export.mjs`) |
| **Chat 2** | `T10` → FIFO `T11` | `F-12`, then `F-13`, `F-14` | `T10`: `src/file-tools.mjs:334-354` (`grep`), `src/workers/grep-worker.mjs` (new) · `T11`: `desktop/core/controller/approvals.mjs:143`, `desktop/main.mjs:330,457`, `desktop/core/controller.mjs:138-146` |
| **Chat 3** | `T12` | `F-15` | `desktop/package.json`, `desktop/package-lock.json`, `mobile/package.json`, `mobile/package-lock.json`, `.github/workflows/*` |

**Gate 3 (Integrate Chat 1 + 2 + 3 worktrees)**:
If `T9` added a BOLT11 package to root `package.json` and `T12` touched lockfiles/CI, reconcile lockfiles cleanly, then run:
```bash
npm run check
npm run test:desktop
npm --prefix mobile run typecheck
npm --prefix mobile test
```

---

### Wave 4 — Final QA, Diff Review & Changelog (1 shared channel)

| Turn | Sats | Scope |
| --- | --- | --- |
| `T13` | `hash` + `script` | Full regression run (root, desktop, mobile), `npm audit` on all 3 packages, PASS/FAIL verification matrix for all 19 `"Fixed when"` conditions |
| `T14` | `merkle` + `script` | Full diff review vs `74a103c`, `CHANGELOG.md` update highlighting user-facing breaking changes (`F-02`, `F-01`, `F-04`, `F-05`), and filling final verified numbers into [`social-content-log.md`](social-content-log.md) |

---

## Social Content & Devlog Capture

Every wave also feeds [`social-content-log.md`](social-content-log.md) so the audit-and-fix workflow (5 model families: 4 cloud on OpenRouter + local Ollama `Node`) can be turned directly into X threads, 16:9 clips, and 9:16 Reels without exposing secrets or private paths. Capture `/status`, parallel worktree screenshots, before/after test outputs, and real OpenRouter spend at each gate.

---

## Single-Chat Sequential Fallback Order

If you prefer zero worktree merges, enqueue turns into **one Desktop chat** via the FIFO queue (`chat.enqueue`), pausing at each wave gate:

`T0` → `T1` → `T2` → `T3` → `T4` *(Gate 1)* → `T5a` → `T5b` → `T6` → `T7` *(Gate 2)* → `T8` → `T9` → `T10` → `T11` → `T12` *(Gate 3)* → `T13` → `T14`.

---

## Master Tracking Table

| ID | Severity | Wave | Turn | Target Files | Status |
| --- | --- | --- | --- | --- | --- |
| `N-01` | High | Wave 1 | `T1` | `src/finance/network-guard.mjs`, `src/{cashu,lightning,bitcoin,coinjoin}/tools.mjs`, `src/bitcoin/wallet.mjs` | `[ ]` |
| `N-02` | High | Wave 1 | `T2` | `src/finance/rails/cashu.mjs`, `src/cashu/wallet.mjs` | `[ ]` |
| `F-02` | High | Wave 1 | `T3` | `src/commands/oneshot.mjs` | `[ ]` |
| `F-01` | High | Wave 1 | `T4` | `src/security/url-guard.mjs`, `src/workspace-tools.mjs` | `[ ]` |
| `N-03` | Medium | Wave 2 | `T5a` | `src/finance/rails/cashu.mjs` | `[ ]` |
| `F-05` | Medium | Wave 2 | `T5a` | `src/finance/rails/cashu.mjs`, `src/cashu/wallet.mjs` | `[ ]` |
| `F-04` | Medium | Wave 2 | `T5b` | `src/finance/rails/cashu.mjs` | `[ ]` |
| `F-06` | Medium | Wave 2 | `T5b` | `src/cashu/wallet.mjs`, `src/finance/rails/cashu.mjs` | `[ ]` |
| `F-03` | Medium | Wave 2 | `T6` | `src/security/path-denylist.mjs`, `src/file-tools.mjs`, `src/shell-boundary.mjs`, `src/mentions.mjs` | `[ ]` |
| `F-07` | Medium | Wave 2 | `T7` | `src/finance/rails/rgb.mjs` | `[ ]` |
| `F-08` | Medium | Wave 2 | `T7` | `src/finance/rails/rgb.mjs`, `src/security/url-guard.mjs` | `[ ]` |
| `F-09` | Low | Wave 3 | `T8` | `src/bitcoin/wallet.mjs` | `[ ]` |
| `F-16` | Low | Wave 3 | `T8` | `src/finance/store.mjs` | `[ ]` |
| `F-10` | Low | Wave 3 | `T9` | `src/lightning/bolt11.mjs` | `[ ]` |
| `F-11` | Low | Wave 3 | `T9` | `src/secrets.mjs` | `[ ]` |
| `F-12` | Low | Wave 3 | `T10` | `src/file-tools.mjs`, `src/workers/grep-worker.mjs` | `[ ]` |
| `F-13` | Low | Wave 3 | `T11` | `desktop/core/controller/approvals.mjs` | `[ ]` |
| `F-14` | Low | Wave 3 | `T11` | `desktop/main.mjs`, `desktop/core/controller.mjs` | `[ ]` |
| `F-15` | Low | Wave 3 | `T12` | `desktop/package.json`, `mobile/package.json`, `.github/workflows/*` | `[ ]` |
