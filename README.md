<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="brand/logo/wordmark-on-dark.svg">
    <img src="brand/logo/wordmark.svg" alt="bitcode" height="44">
  </picture>
</h1>

**Not your code, not your Sats.**

bitcode is a coding agent for the terminal and the Linux desktop. It edits your
project, runs commands and reads your own Bitcoin node, with cloud models or
models that run on your computer. You approve every payment, and the spending
limits are enforced in code.

![The bitcode desktop app asking for approval of a file edit](site/public/assets/desktop/desktop-preview.webp)

## Download the desktop app

Get the file for your system from the [latest release](https://github.com/bc1edi/bitcode/releases/latest):

| System | x64 | arm64 |
|---|---|---|
| Debian, Ubuntu | `_amd64.deb` | `_arm64.deb` |
| Fedora and other RPM systems | `.x86_64.rpm` | `.aarch64.rpm` |
| Other Linux, no installation | `-x86_64.AppImage` | `-arm64.AppImage` |

On Debian or Ubuntu, from the download folder:

```bash
sudo apt install ./bitcode-desktop_*_amd64.deb
bitcode-desktop
```

The `.deb` also installs the `bitcode` command, unless another program already
owns `/usr/bin/bitcode`. Each release includes `SHA256SUMS` to check the download.

## Android app

The Android app reads and writes your Desktop chats from your home network. Each
release from 1.2.0 includes the APK. From 1.3.0 it also has a
[wallet](docs/mobile-wallet.md) for test bitcoin and USDT. From 1.4.0 you can share
its balance with Desktop, and the agent can propose payments that you sign on the
phone. See [bitcode for Android](docs/mobile.md).

## Use it in the terminal

You need Node.js 22 or newer and Bash.

```bash
git clone https://github.com/bc1edi/bitcode.git && cd bitcode
npm ci --ignore-scripts
node bitcode.mjs login                       # choose a provider, enter the API key
node bitcode.mjs                             # interactive session
node bitcode.mjs -p "fix the failing test"   # one request, then exit
```

A local model needs no API key: `node bitcode.mjs -m ollama/gpt-oss:20b`.
Run `npm link --ignore-scripts` to get the `bitcode` command used below.

## What it does

### Code

It reads and edits files, runs commands, uses Git and connects to
[MCP servers](docs/reference.md#mcp). `/plan` investigates without changing
anything, `/diff` shows the last turn and `/undo` restores it. The desktop app
adds an editor, a terminal and approval cards that show each change line by line.

### Your Bitcoin node

```bash
bitcode node install
```

This opens a wizard for Bitcoin Core, with an optional local explorer. You can
also connect a node you already run. Then ask in chat for the balance and latest
transactions of an address: the answer comes from your node, read-only. Address
lookups need electrs and `txindex`. See [node setup](docs/fullnode.md).

### Payments and RGB assets

bitcode prepares Bitcoin, Lightning, Cashu and RGB payments on test networks.
You review the amount, the fee and the recipient, then confirm. In the desktop app,
the Wallet page shows the BTC and test USDT of your RGB node.

```bash
bitcode finance policy 20000 50000 1000 40000   # per payment, per day, fee, reserve (sats)
bitcode finance status
bitcode finance wallet                          # balances and activity of the RGB node
bitcode --profile rgb                           # RGB wallet assistant
```

See [financial proposals](docs/reference.md#financial-proposals-test-networks-only)
and [RGB node setup](integrations/kaleido/README.md).

### Sats

Sats are four subagents with fixed roles. Each one can use only the tools on its
own list.

| Sat | Role |
|---|---|
| Node | research and read-only chain queries |
| Script | implementation |
| Hash | security analysis |
| Merkle | orchestration and review |

Choose one with `/sat merkle`. More in [docs/sats.md](docs/sats.md).

## Models

Pick a model with `-m <provider>/<model>` or with `/models` during a session.

| Runs | Providers |
|---|---|
| On your computer | `ollama`, `lmstudio`, [`qvac`](integrations/qvac/README.md) |
| In the cloud | `anthropic`, `openai`, `openrouter`, `groq`, `kimi`, `kimi-code` |

You can add any [OpenAI-compatible endpoint](docs/reference.md#models-and-providers).
Small local models make more mistakes, for example when they trace where funds
came from. Use a larger one for that work, and check addresses and amounts.

## Safety

- Payments run on test networks. Spending on mainnet is disabled.
- A person confirms each payment prepared by bitcode, on the computer or, for the
  phone wallet, on the phone.
- The code checks your limits per payment, per day, on fees and on the reserve. For
  RGB assets they count the BTC spent on delivery and fees, not the tokens. They do
  not apply to the phone wallet.
- In the desktop app and in `full-auto` mode, agent commands run in a sandbox
  with no network access.
- Private keys, recovery phrases and common API key formats are removed from tool
  results before the model sees them.

In the other terminal modes, commands you approve run with your access to files and
network. On Linux with Bubblewrap they cannot see bitcode's folder, Docker or your
desktop session, and `sudo` does not work. Without Bubblewrap this protection is
missing. Plugins run without it. An RGB node without authentication can still be
called by any program. The [execution policy](docs/reference.md#execution-and-approval-policy)
and the [security audit package](docs/security-audit-1.0.md) have the details.

## Development

```bash
npm run check          # lint, types, version, brand and test coverage
npm run test:desktop
npm run dist:desktop   # builds the .deb
```

- [Full reference](docs/reference.md), with the glossary and the repository layout
- [Architecture](ARCHITECTURE.md)
- [Changelog](CHANGELOG.md)
- [Questo README in italiano](README.it.md)

## License

[MIT](LICENSE)
