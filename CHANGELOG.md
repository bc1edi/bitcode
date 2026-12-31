# Changelog

## [Unreleased]

## [1.4.2] - 2026-12-31

Fixes the 19 findings of a security audit and brings shared chats, wallet alerts,
questions about the screen and local dictation. Payments still run on test
networks only.

### Security

- A mainnet wallet can no longer be spent by accident: the direct payment tools
  (`cashu_pay_request`, `taproot_asset_send`, `btc_broadcast`, `cj_wallet_drain`)
  and `signPsbt` refuse mainnet even with `broadcast: false` until you opt in,
  and every test-network payment checks its network before signing, broadcasting
  or contacting an external service.
- In one-shot `-p` mode, a shell permission set to `suggest` now refuses unlisted
  commands instead of running them when nobody is there to confirm.
- `web_fetch` no longer connects to private or link-local addresses, cloud
  metadata endpoints, or redirects to them. Unlisted public sites require
  approval, `-p` mode allows only allowlisted destinations, and `localOnly` mode
  allows only allowlisted loopback destinations.
- Cashu sends and melts require mints on your Desktop allowlist (normalizing
  trailing dots); Cashu melts above your approved fee limit are blocked before
  payment and verified against actual `fee_paid=` afterwards; interrupted melts
  reconcile against the actual execution quote ID and stay `unknown` rather than
  marking a paid melt `failed`; `checkPending` reconciles per-payment without
  misclassifying unproven sends.
- RGB transfers confirm the node's actual `amount_raw` on both MCP and direct
  node paths (leaving missing amounts `unknown`) and validate invoice transport
  endpoints through the shared SSRF guard.
- File tools (`read_file`, `grep`, `glob`, `write_file`, `edit_file`), `@file`
  mentions and the shell boundary share one sensitive-path denylist blocking
  `.env*` (while allowing `.env.example`, `.env.sample`, `.env.template`),
  `.ssh`, `.aws`, `.gnupg` and `.git-credentials`, including through symlinks. Git
  over SSH uses the keys loaded in your SSH agent: commands see only `known_hosts`,
  `config` and the public keys in `~/.ssh`.
- Bitcoin wallet files are written atomically with `0700`/`0600` permissions so
  interrupted writes preserve the previous wallet, and Windows finance storage
  skips POSIX directory `fsync`.
- BOLT11 invoices with a tampered, truncated or all-zero signature are refused,
  and secret formats (mnemonics, macaroons, JWTs, query tokens, labeled secrets)
  are redacted from tool results without altering Bitcoin addresses, invoices or
  txids.
- `grep` runs regex matching inside a bounded worker thread with pattern-length
  and timeout limits so backtracking patterns cannot freeze the main thread. A
  search that times out returns the matches it already found.
- The file tools refuse a write that would put a `[redacted …]` marker in place of a
  real value.
- Desktop `networkFetch` stops streaming at 256 KiB or on timeout/cancellation,
  and the Desktop update button accepts only signed releases. No signing key is
  published yet, so in 1.4.2 the button reports an error: look for new versions on
  the releases page.
- Upgraded Electron to `44.13.4` and vulnerable Desktop/Mobile packages (0
  Critical and 0 High `npm audit` findings across root, desktop and mobile),
  added CI `npm audit --audit-level=high`, and pinned GitHub Actions workflows
  to commit SHAs.

### Desktop

- Messages sent while a run is active wait in a queue that survives a restart. The
  queue stops when a run fails or is cancelled, and you can remove what is
  waiting or resume it.
- Alerts for RGB invoices about to expire, open payment proposals and a low reserve
  of UTXOs. An alert opens a screen and never starts a model. You can turn off each
  kind or pause them all.
- Shared chats: a chat can belong to the four Sats, with one of them answering at a
  time. Write `@hash` or use Reassign to pass the turn. Merkle can delegate twice
  in a turn. Each Sat tag has the color of its Sat, also while you type, and the
  work line takes the color of the Sat at work.
- Up to three suggested next prompts under a finished turn. They fill the message
  box and send nothing.
- Ask about the screen with Alt+Q (Option+Space on macOS) or from the tray menu.
  You crop and cover the capture before it is attached. Nothing is written to disk
  until you attach it.
- Images attached to a chat now reach models that accept images. Before, the model
  only received the file name.
- Dictation ends when you stop speaking and can use a local QVAC server. The text
  goes in the message box and is never sent by itself.
- `bitcode://` links open a chat, the wallet or the payment waiting for review. The
  AppImage adds itself to the applications menu.

### Android app

- Wallet alerts, suggested prompts, and the Sat that owns a shared chat, with
  Reassign.
- Sat tags have their colors in shared chats. While a Sat works, the chat names it
  and the dot takes its color.
- `bitcode://` links open a chat, the wallet or a payment waiting for review, after
  the app is unlocked. A pairing link shows the address of the computer and asks first.
- The answer appears while the model is still writing it.

### Reliability and diagnostics

- An approval is sent once, even with a double click or a slow connection.
- A tool server with an invalid schema or a dropped connection no longer stops the
  other tools.
- The diagnostics file leaves out keys, addresses, chat text and personal paths.
  You can save it from Desktop, the phone and the CLI.

## [1.4.1] - 2026-12-29

- The Android app has a new look, a screen for each asset with its chart, and a new
  unlock screen.
- The phone wallet can create two reserve UTXOs of 5,000 sats each.
- **Ask Hash** on a token opens a chat with Hash, which only reads.
- The list of recognised tokens has the current test USDT contract on Mutinynet.
- Desktop has animated Sats and the new line chart for token use and balances.

## [1.4.0] - 2026-12-28

Desktop gets a Wallet page, the phone can share its wallet with Desktop, and the
agent can propose payments that you sign on the phone. Commands run by the agent
no longer reach the folder with your wallet. Payments still run on test networks
only. Desktop, the Android app and the CLI share this version.

### Desktop

- The Wallet page shows the BTC and test USDT of your RGB node, with receive,
  send, activity and spending limits. Lightning, Cashu, Liquid and Taproot Assets
  are under Other protocols.
- Before a send, the review shows the recipient, the costs and the highest network
  fee. You confirm once. This now covers BTC held by the RGB node too.
- The Node page has the Bitcoin node, the RGB nodes, the protocol connections and
  the proof of the network.
- The Wallet uses the RGB node, on Mutinynet. The old Signet wallet is view only,
  in the Node page, and bitcode does not change its files.
- A payment that the node never listed can be closed after one hour, so it no
  longer blocks the spending limits.
- The euro value is indicative and uses the price from mempool.space. You can turn
  it off in Settings. To recognise Mutinynet, Desktop asks mutinynet.com for the
  latest block height.

### Token check

- bitcode recognises the test USDT by its contract ID. Any other token is an
  "asset to verify", whatever name its issuer gave it, and a name close to USDT or
  bitcoin carries a warning.
- You verify a token by comparing its ID with the one its creator published.
  Desktop and the phone keep separate lists. The check does not say who created
  the token or whether it is worth anything, and it does not block payments.

### Phone wallet

These features need version 1.4.0 on both the phone and the computer. All three
are off until you turn them on, on the phone.

- Share the balance: the Wallet page and the agent can read the balance and the
  last 50 transactions. Keys, recovery phrase, addresses and transaction ids stay
  on the phone.
- Save copies on the computer: the phone encrypts its wallet data and Desktop keeps
  the last three copies. Desktop cannot open them. You restore one on a phone
  without a wallet, with its password and the 12 words.
- Accept payment proposals: the agent prepares a payment, and the phone works out
  the fee, shows the review and signs with your fingerprint or PIN. A proposal
  lasts ten minutes, and signing needs the connection to the computer. Unattended
  chats cannot read the phone wallet or make proposals.

In the activity of the phone, a USDT payment now shows the amount you sent. In 1.3.1
it could show what was left in the wallet instead. The payments were correct.

### CLI

- `bitcode finance wallet` shows the balances and activity of the RGB node. The
  finance agent can read them with `finance_wallet`.
- Before an RGB payment, `bitcode finance execute` shows the state of the token, the
  delivery cost and the highest total in BTC.

### Security

These problems are also in 1.3.1, so we recommend updating.

- Commands run by the agent in the terminal had your full access, including the
  wallet folder and the confirmation of payments. On Linux with Bubblewrap they no
  longer see that folder, the node credentials set in the configuration or your
  desktop session.
- Some commands treated as read-only could change files or start programs without
  asking. Only known options are now approved automatically, and changes under
  `.git` always ask.
- Git commands started by bitcode run with the same protection, because a
  repository can name programs for Git to start.
- bitcode skips plans, commands, skills and other project files that lead outside
  the project through a link, or to its own private files.

### What changes for agent commands

On Linux with Bubblewrap, these stop working when the agent runs them. In your own
terminal nothing changes. The [reference](docs/reference.md#what-agent-commands-cannot-reach)
has the full list.

- `docker`, `podman` and similar tools. To allow Docker again, add `"docker"` to
  `shell.hostAccess`. A command with that access can reach the wallet.
- `sudo`, `su` and `pkexec`.
- Programs that use the system keyring or the desktop session. `"desktop-session"`
  in `shell.hostAccess` allows them again, with the same risk.
- `git` over HTTPS with a login saved in the system keyring, also from the Git
  buttons of Desktop. Use SSH, a credential helper that keeps a file, or your
  terminal.
- In Desktop, Git has the network only for fetch, pull and push. A hook or Git LFS
  that downloads during a commit fails, unless you add `"git-network"`.

### Stats

- Tokens per day is now a line chart, graph btc, that you read by pointer or arrow
  keys. Days without activity count as zero.
- Totals from one million are shortened, such as 1.78M, so they fit their card. The
  exact number appears on hover.

### Icon

- Desktop, Android and the website share one icon: the pixel b on white. On
  Android it replaces the Hash Sat.

### Known limits

- Without Bubblewrap, on macOS and on Windows, agent commands still have your full
  access. bitcode says so when it starts and in `bitcode doctor`.
- An RGB node that runs without authentication accepts requests from any program on
  the computer, including agent commands in the terminal.
- With a cloud model, the balances and transactions the agent reads go to the
  provider of the model.
- The wallets have had no external security review.

## [1.3.1] - 2026-12-27

Fixes for payments in Desktop and the CLI. Payments still run on test networks
only. The Android app does not change: its APK stays at 1.3.0.

### Payments

- An RGB payment is never settled with an earlier transfer to the same invoice.
  In 1.3.0, a payment whose answer was lost could be marked as failed because an
  earlier one had failed, and bitcode then allowed a new attempt. In our tests
  with RGB Lightning Node 0.11.1, no second payment went through.
- bitcode refuses to prepare an RGB payment to an invoice that your node has
  already tried to pay, even if that payment failed. Ask the receiver for a new
  invoice.
- bitcode checks, sends and reconciles an RGB payment on the same node, also
  when the configuration changes while Desktop is open.
- The spending limits count the network fee of RGB payments. The review shows
  the highest fee before you confirm, and once the payment is confirmed the
  daily limit counts the fee paid.
- The daily limit and the minimum reserve also apply to RGB payments that carry
  no sats, and the reserve is shared by all payments from the same wallet.
- A payment counts on the day it is sent.
- bitcode tells Mutinynet apart from public Signet.

### Known limit

- If a payment never reaches the node, or someone else has already used the
  invoice, it can stay in an unknown state. You then cannot change the spending
  limits, and its amount keeps counting in them.

### Before you update

- If your maximum fee is below about 925 sats, bitcode can refuse an RGB payment.
  The message says how much it needs.
- If you set `allowedTools` for the RGB server, add `rln_get_node_info` and
  `rln_get_balances`, or RGB payments stop. See the
  [example](integrations/kaleido/README.md).
- You may have to prepare again a payment that was waiting for your confirmation.

## [1.3.0] - 2026-12-27

The Android app gets its own wallet. Payments still run on test networks only.

### Android app

- A new Wallet tab holds test BTC and test USDT on the Mutinynet network, with
  the keys on the phone. It works without a linked computer. See
  [docs/mobile-wallet.md](docs/mobile-wallet.md).
- The app opens on the wallet when no computer is linked, and the app lock covers
  the wallet too.
- The app icon is the Hash Sat. In the wallet, its lime marks what protects your
  funds.
- The release includes a signed APK for 64-bit ARM phones, with Android 7.0 or
  later. The chats still need bitcode Desktop 1.2.0 or later.

### RGB

- bitcode can send assets from RGB Lightning Node 0.11, and Desktop picks the
  RGB proxy that matches the version of the node. Read the
  [upgrade steps](integrations/kaleido/README.md#moving-a-node-from-010-to-011)
  before you change the image: the official 0.11 image alone cannot spend
  assets received on 0.10.
- bitcode can pay an RGB invoice from a wallet that holds no bitcoin yet, such as
  a new phone wallet. The invoice amount stays the same. You add 1,000 sats to
  deliver the asset, and the review shows them apart and says why.
- Reconciling an RGB payment reads its state from the node again.
- In Desktop, set the spending limits from the RGB, Lightning or Cashu tab. They
  no longer need a verified Bitcoin connection when another one is on a test
  network.

## [1.2.0] - 2026-12-26

The first release with the Android app. Payments still run on test networks only.

### Android app

- A new app lists and reads the chats of bitcode Desktop on your home network,
  sends and queues messages, stops runs and creates Manual or Assisted chats.
  Approvals and payments stay on the computer. The release includes a signed APK
  for 64-bit ARM phones, with Android 7.0 or later.
- It can notify you when an answer is ready or your confirmation is needed, and
  has an app lock. See [docs/mobile.md](docs/mobile.md).

### Desktop

- In Remote access, with the Local network mode, link a phone with a QR code and
  a six-digit number to compare, and revoke it from the list of phones.

## [1.1.0] - 2026-12-23

### Personal Bitcoin node

- `node_address` reads the balance and latest transactions of an address from
  your own node. It needs electrs and `txindex`; without electrs it returns
  `ELECTRS_NOT_READY`.
- `node_rpc` calls nine allowlisted, read-only chain methods of Bitcoin Core.
  The RPC cookie stays in the node service.
- `node_address` covers the ten latest transactions: the ones asked for in full,
  the others in brief with their senders or recipients.
- The Hash Sat can use both tools and the Node Sat can use `node_address`.
- Block and transaction times are returned as UTC text.

### Desktop

- Drag the borders of the sidebar and the right panel to resize them. The
  widths are saved, and the content and the terminal adapt to them.
- Approval requests show a diff with line numbers. Toasts stack, and
  confirmations use a dialog or a 1.2 second hold.
- The Bitcoin and Node pages show status badges, sync progress and a chart of
  the confirmed balance when the full history is available.
- Prepared RGB proposals have a Review button.
- In narrow windows the sidebar becomes a drawer.
- Generic error codes in toasts are translated.

### Fixes

- RGB transfers are read directly from the node when the MCP call fails.
- Liquid fee estimates and asset lookups work again.
- Updated the MCP client, `cross-spawn`, `fast-uri` and `zod` to versions
  without known vulnerabilities.

### Website

- New landing page with live 3D felt Sats, 3D navigation and a recorded
  21 USDT demo in English and Italian.

## [1.0.0] - 2026-12-06

### Safety

- Tools declare an effect: `read`, `local-write`, `node-state` or
  `value-moving`. Approval prompts, `/plan` and `--read-only` decide from it.
  Lightning invoice creation is `node-state`, so read-only runs no longer
  offer it.
- A run without an approval handler denies every tool that is not `read`.
- `bitcoin_rpc` accepts only read-only Bitcoin Core methods.
- `wallet_create` no longer accepts a recovery phrase or `force`, and never
  returns the phrase. `bitcode wallet import` restores a wallet from a phrase
  typed in the terminal.
- Shell commands run by the agent no longer inherit provider keys, tokens or
  passwords from the environment. `shell.envPassthrough` keeps the names a
  command needs.
- Tool results are redacted for private keys, recovery phrases, API
  credentials, URL passwords, Cashu bearer tokens (`cashuA`/`cashuB`) and Cashu
  proof secrets before the model, hooks or saved sessions see them.
- Desktop's local-only mode counts a model as local only when its endpoint is
  on this machine; a `local: true` label alone is not enough.
- CLI `@path` mentions (`src/mentions.mjs`) enforce workspace path confinement
  via `src/project.mjs` and skip denied secret directories/files.
- Both CLI `/undo` (`src/checkpoint.mjs`) and Desktop timeline reverts exclude
  `.bitcode`, `finance/{state.json,audit.jsonl,lock}`, secret directories and
  `BITCODE_HOME`.

### Finance (test networks only)

- Unified rail-agnostic finance engine (`src/finance/engine.mjs`) covering
  Bitcoin on-chain, Lightning (BOLT11), Cashu (verified test mints) and RGB
  (verified test nodes via `kaleido-mcp` with exact `BigInt` base-unit
  conversion in bitcode code).
- `wallet_send`, `ln_invoice_pay`, `cashu_send`, `cashu_melt` and RGB
  `send_asset` only prepare approval-bound proposals. A person executes them
  with `bitcode finance execute <id>` or from the Desktop review card, which
  renders the same canonical fields.
- `--allow-payments` was removed; one-shot runs can prepare proposals but never
  approve value-moving tools.
- Finance state changes use atomic JSON writes, a cross-process lock, and a
  durable `fsync` audit log (`finance/audit.jsonl`), proven by multi-process
  race tests for Bitcoin/Lightning and Cashu.
- BOLT11 amounts decode as exact millisatoshi.

### Agent loop and model capabilities

- Automatic context compaction in `src/agent.mjs`: persists full session via
  `onCheckpoint` before compacting, preserves tool call/result pairs, and
  enforces `localOnly` without cloud fallback.
- Anthropic prompt caching (`cache_control: { type: "ephemeral" }`) on system
  prompts, tool definitions and conversation breakpoints, with normalized
  cached read/write token metrics across Anthropic, OpenAI Chat and Responses
  displayed in `work-meter.mjs`, CLI status and Desktop.
- Model capability registry (`src/model-catalog.mjs`) with context window,
  tools, vision, reasoning and caching metadata wired into `/models`,
  `bitcode doctor`, auto-compaction and CLI image checks.
- CLI image input (`@image.png` mentions + clipboard image paste helper)
  serialized across Anthropic, OpenAI Chat and Responses.
- Guarded opt-in `web_search` tool (`effect: "read"`), strictly excluded in
  `--finance` and `localOnly` sessions.
- Deterministic small-model loop guard (`maxRepeatedToolCalls`) detecting
  consecutive identical calls and 2-step alternating cycles cleanly.
- Repeatable local-model evaluation suite (`npm run eval:local`) for QVAC,
  Ollama and LM Studio (plus `--mock` offline mode) and hardware-tier model
  recommendations in `doctor` and `/models`.

### CLI, Desktop and development

- CLI and Desktop share one version (`npm run check:version` fails on drift).
- `npm run typecheck` (`tsc -p tsconfig.json`) and `npm run test:coverage`
  (enforced per-group thresholds) run in `npm run check` and CI.
- Modularized `src/cli.mjs` into `src/commands/*.mjs`, `desktop/core/controller.mjs`
  into `desktop/core/controller/*.mjs`, and `src/tui/app.mjs` into modular TUI
  helpers; unified CLI and Desktop worker file tools in `src/file-tools.mjs`
  with a shared parity suite and a 600-line module ceiling test.
- Added owner-only (`0600`) Desktop Unix attach socket (`bitcode attach`),
  keeping slash commands and all human/financial RPCs blocked over attach.
- Extended Linux packaging and CI to `.deb`, `.rpm` and `AppImage` on `amd64`
  and `arm64`, and added verified release update checking (`desktop/core/updater.mjs`)
  requiring valid cryptographic signature over `SHA256SUMS` and matching digest
  with `autoInstall: false`.

## Desktop 0.3.0 · CLI 0.4.0 — 2026-10-30

### Personal Bitcoin node

- Shared CLI and Desktop installer for Bitcoin Core 31.1: Mainnet full or
  pruned, Signet and Testnet4; separately pinned experimental Mutinynet builds.
- Core archives require matching hashes and at least three distinct valid
  signatures from the bundled Guix builder keys before extraction.
- Optional local explorer with electrs, mempool backend/frontend, a loopback
  API/WebSocket proxy and the bitcode theme.
- Discover, connect to and adopt existing installations; install, resume,
  start, stop, restart, update along reviewed paths, diagnose and remove
  managed services while retaining data. Adopted detach retains original units.
- Separate Core, indexer and explorer readiness checks; live Signet challenge
  verification and stale operation recovery.
- Explicit node selection connects bitcode's Bitcoin tools to local RPC and,
  when installed, the local explorer. RPC and P2P ports can be selected to run
  an additional Core instance alongside an existing node.
- Node agent tools and the bundled `bitcoin-fullnode` skill; privileged actions
  require system authentication through a fixed-operation administrative helper.
- Real-host checks cover Signet installation, Mainnet adoption and lifecycle,
  experimental Mutinynet builds and service startup after reboot. Detailed
  release gates and their current evidence: [release 0.3.0](docs/releases/0.3.0.md).

### Desktop

- Read-only Plan mode works in the selected project directory; saved plans live
  in that project's `.bitcode/plans` directory.
- The cloud model picker displays the complete provider catalog and respects
  vendor-prefix visibility settings.
- Bitcoin → RGB tells a locked, wallet-less, unlocking or stopped node apart
  from a connection error, explains it and offers the next step (unlock,
  create the wallet, start the Docker node) in an app terminal where you type
  the password yourself. It lists every kaleido node in `~/.kaleido` and
  checks again by itself until the node is ready.
- English is the default language for new installs; Italian stays available
  in Settings. Tray, dialogs and notifications follow the app language; the
  fix prompt, the phone (LAN) page and the `/sats` observer are in English.
  The CLI follows: English unless `BITCODE_LANG=it` or the saved `lang`
  setting (`/settings` → Language).
- The sidebar leads with chats; Stats, Archive, Issues, Remote access,
  Scheduled tasks and Integrations fold under **More**.
- One labeled **Panel** toggle replaces seven glyph buttons; timeline, keep
  and export move to the chat's **…** menu; clicking a Sat in the top bar
  lets you use it in the chat or read about it.
- Composer: a **+** menu (attachments, goal, dictation, model comparison), a
  **Build / Plan** toggle (`Shift+Tab`) in the terminal's mode colors, and
  agent and permission chips instead of drop-downs.
- Tool calls carry the dot of the Sat whose role they serve, with short
  names (read, edit, shell…).
- A first-run checklist covers model, project folder and sandbox.
- The worker runs the CLI's file tools (`read_file` ranges, `edit_file`
  with `edits[]`, `grep`, `glob`) behind the same desktop boundary: checked
  paths, denied paths filtered from search results, writes through the
  controller's lease and approval. `bash` stays sandbox-specific.
- The renderer is split into one module per area; no behavior change.


### CLI

- Full-screen terminal interface: home screen, conversation with Markdown,
  prompt fixed at the bottom with multi-line editing, status bar and a sidebar
  with Sats, context, plan, modified files and MCP servers. `BITCODE_UI=line`
  keeps the line REPL, which pipes and colorless terminals still use.
- Every tool call carries the dot of the Sat whose role it serves (Node,
  Script, Hash, Merkle); consecutive reads collapse to one line and edits show
  a colored diff.
- `Tab` switches BUILD and PLAN; `Esc Esc` interrupts; `Ctrl+P` palette,
  `Ctrl+L` sessions, `Ctrl+B` sidebar, `Ctrl+O` expand; `@` mentions files.
- Approval cards with `y`/`a`/`n`; "always" lasts for the session and never
  applies to payments.
- `/models` picks a provider, then one of the models it reports live;
  `/settings` changes model, profile, permissions, Sat and API keys with the
  arrow keys.
- Copy by dragging, paste with `Ctrl+V`, a right-click Copy/Paste menu, and
  pasted API keys masked as dots.
- `/help` grouped by task; `/status`, `/skills`, `/mcp`, `/commands` and
  `/sat info` print readable text instead of JSON.
- Terminal colors follow a dark background unless `BITCODE_THEME=light` or
  `COLORFGBG` says otherwise.
- MCP stdio server logs go through bitcode instead of writing over the screen.

### Runtime

- Token usage is published on the event bus (`model.usage`).
- Run states from the runtime reducer resolve to the same Sat visual states.

### Brand

- One brand source in `brand/`: tokens generate the site, desktop, `/sats` and
  CLI colors; official logo files, design system page, Sats profiles and the
  social kit. The pixel "b" replaces the lightning bolt in `/sats` and in the
  demo videos.
- The name is always lowercase: **bitcode**. The desktop product name follows,
  so new `.deb` installs go to `/opt/bitcode` instead of `/opt/Bitcode`;
  `bitcode desktop` still finds an existing 0.2 install. Launchers no longer
  name the install directory: the menu entry, autostart and `bitcode desktop`
  start `/usr/bin/bitcode-desktop`, the `/usr/bin/bitcode` wrapper resolves
  its own path, and `/opt/Bitcode` links to the new directory so menus and
  pinned launchers cached from 0.2 still start the app.
- Site: `favicon.ico`, touch icon, 192/512 px icons and a web manifest.

### Repository

- The npm package has no `postinstall`: installing it no longer compiles the
  Cashu binaries with Rust or downloads Wavelength. Run `npm run build:cdk`
  and `npm run build:wavelength` when you need them; `bitcode doctor` reports
  whether they are present.
- Runtime Markdown moved to `content/` (agents, commands, Sats); the website
  lives in `site/` and Vercel serves `site/public/`; completed plans are in
  `docs/archive/`.

## CLI 0.3.0 · Desktop 0.2.0 — 2026-10-19

### Desktop (Linux)

- The `.deb` installs the terminal CLI as `/usr/bin/bitcode`, running on the
  Node.js runtime bundled with the app; an existing `/usr/bin/bitcode` from
  another installation is left untouched.
- Package scripts remove links and the AppArmor profile only on a real
  removal, not on upgrade, and refresh the hicolor icon cache.
- Icons for every hicolor size from 16 to 512 px; desktop entry with
  `StartupNotify` and search keywords.
- Start at login (XDG autostart) from Settings → System, starting hidden in
  the tray (`--hidden`).
- Window size, position and maximized state are restored when still on a
  display.
- A crashed window reloads by itself twice in a row, then asks before trying
  again.
- System suspension is blocked only while an agent run is active.
- Tray: a click shows or hides the window; pending requests are listed and
  open the Activity view (approval always happens in the window).
- Clicking a notification opens the related chat or the Activity view.
- `SIGTERM`, `SIGINT` and `SIGHUP` stop workers and terminals before exit.

### CLI

- `bitcode desktop` opens the installed desktop app.
- Full-auto checks that Bubblewrap can actually create its namespaces instead
  of only finding the binary; `bitcode doctor` reports the result, with a hint
  when AppArmor restricts unprivileged user namespaces.
