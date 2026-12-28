# bitcode × RGB (KaleidoSwap kit)

bitcode operates an RGB Lightning Node (RLN) through `kaleido-mcp`, pinned here.
The node runs in Docker via `kaleido-cli`; bitcode talks to it only through MCP,
so no native RGB binding is loaded in Node or Electron.

Test funds only: the node runs on Mutinynet (signet).

## Node

```sh
curl -fsSL https://raw.githubusercontent.com/kaleidoswap/kaleido-cli/master/install.sh | sh
kaleido --agent setup --mode local --defaults   # Docker node on signet
kaleido node init                                # in your own terminal: password + mnemonic
kaleido node unlock                              # after every restart; Signet defaults, Block sync
```

The generated `~/.kaleido/default/docker-compose.yml` starts the node with
`--disable-authentication` and publishes the REST API on all interfaces. Bind it
to loopback (`127.0.0.1:3001:3001`) and run `docker compose up -d` there.
Re-running `kaleido setup` may regenerate the file.

Fund it from https://faucet.mutinynet.com, then create colorable UTXOs before
receiving RGB assets (https://faucet.mutinynet.kaleidoswap.com).

## Moving a node from 0.10 to 0.11

Do not only change the image tag. The official 0.11.0 and 0.11.1 images are built
without rgb-lib's import of the older data files. The node unlocks and shows
the old balances, but it cannot send the assets ("contract is unknown"). We
reproduced this on regtest with 0.10.3 and 0.11.1.

This order worked on regtest, with transfers in both directions afterwards:

1. Finish pending transfers. The upgrade fails outgoing transfers that still wait
   for the other side, and invoices still open on 0.10 stop working.
2. Stop the node and copy its whole `volumes` directory. 0.10 cannot open the
   data after the upgrade, so this copy is the only way back.
3. With the node stopped, open the wallet once with the official `rgb-lib` Python
   package, version `0.3.0b9`:
   `rgb_lib.Wallet.load(data_dir, fingerprint, None)`. `data_dir` is the node's
   data directory and `fingerprint` is the content of its
   `wallet_master_fingerprint` file. This imports the data and needs no password.
4. Set the image to `kaleidoswap/rgb-lightning-node:0.11.1`, start the node and
   unlock it with the usual `kaleido node unlock`.

We did not test a node with open Lightning channels. Close them first.
`kaleido node upgrade` in kaleido-cli 0.1.3 writes the 0.10.0 image, so do not run
it on a 0.11 node.

To go back, stop the node, restore the copy and the old image tag. Do this only
if the 0.11 node has not sent or received anything: the copy does not know about
later transfers, and using it could lose assets.

0.11 works only with RGB proxy protocol 1.0, and 0.10 only with 0.2, so the two
versions cannot send assets to each other. The proxy is part of each invoice.
`/unlock` has no proxy field, and `kaleido node unlock --proxy-endpoint` prints
the value without sending it to the node. `kaleido-mcp` takes the proxy for new
invoices from `RGB_PROXY_ENDPOINT` and defaults to 0.2. The desktop app sets the
1.0 endpoint when the node's compose file names a 0.11 or later image; restart
the app after the upgrade. For the CLI, add this to the server's `env`:

```json
"RGB_PROXY_ENDPOINT": "rpcs://proxy.iriswallet.com/1.0/json-rpc"
```

`kaleido-mcp` 0.5.0 cannot send from a 0.11 node because it omits the receiver's
key, encryption setting and invoice expiry. For approved sends on 0.11, bitcode
reads them from the invoice and calls the node's `/sendrgb` itself.

## bitcode

```sh
npm --prefix integrations/kaleido ci
```

Add to `~/.bitcode/config.json` (absolute path to the pinned binary):

```json
{
  "mcp": {
    "kaleido": {
      "command": "/absolute/path/bitcode/integrations/kaleido/node_modules/.bin/kaleido-mcp",
      "env": { "KALEIDO_NETWORK": "signet", "RLN_NODE_URL": "http://localhost:3001" },
      "timeoutMs": 60000,
      "allowedTools": ["rln_get_node_info", "rln_get_balances", "rln_list_assets", "rln_create_rgb_invoice", "rln_send_asset", "..."],
      "readOnlyTools": ["rln_get_balances", "rln_list_assets", "..."],
      "financialTools": ["rln_send_asset", "rln_send_btc", "rln_pay_invoice", "rln_create_utxos", "kaleidoswap_lsp_create_order"]
    }
  }
}
```

`readOnlyTools` run without approval; `financialTools` use bitcode's payment
gate (always confirmed, and refused in one-shot mode); every other
allowed tool asks for normal approval. `kaleido-mcp` exposes each RLN tool twice
(`wdk_*` and `rln_*`); allow one family only.

Run with the RGB profile, which exposes only these tools and a short RGB prompt,
and the local QVAC model (`integrations/qvac`, alias `bitcode-rgb-4b`, Qwen 3.5 4B):

```sh
npm --prefix integrations/qvac start
node bitcode.mjs -m qvac/bitcode-rgb-4b --profile rgb
```

In the RGB profile every tool that changes node state (invoices, issuing,
UTXOs, sends) goes through the payment gate: interactive sessions ask each time,
and one-shot runs refuse them.

Model notes, from testing on this node:

- Qwen 3.5 2B (`bitcode-rgb`) keeps calling tools after it has an answer and,
  when refused, tries other tools for the same goal. 4B stops and explains.
- Set `reasoning_budget` (QVAC model config, here 512); the default is unbounded.
- QVAC 0.14 sometimes failed tool-call generation with `Unexpected empty grammar
  stack after accepting piece: </think>` (about 1 in 6 requests here) and hung
  when streaming. With 0.18 the same send flow ran 16 times in each mode,
  streaming and not, with every completion answering HTTP 200, so
  `providers.qvac.stream: false` is no longer needed. The provider's default
  `idleTimeoutMs` (120000) remains as a safety net. Warm a new model with a plain
  request first: its download counts as silence.
- Keep `providers.qvac.maxOutputTokens` around 1536.

`kaleido-mcp` 0.5.0 passes the invoice `amount` to the node unconverted although
it documents display units: decimals fail to deserialize and integers are read
as base units. Prefer any-amount invoices until this is fixed upstream.

`config.rgb.mcpServer` selects another MCP server name (default `kaleido`).

## Desktop app

In a chat, `/profile rgb` turns the session into the RGB wallet assistant after
the node proves a test network (`/networkinfo`). The controller owns the MCP
connection; the sandboxed worker only calls `rgb.call`, and every state change
is a payment-kind approval card.

The **Wallet** page receives and sends the BTC and USDT of the configured node. On
the **Node** page, **Details** next to that node opens a read-only panel (network
proof, BTC and colored sats, assets, transfers) read through Tether WDK, with the node
registered as a WDK wallet via `@kaleidorg/wdk-wallet-rln` (pinned in
`desktop/package.json`). The node keeps its keys; WDK's required seed is a
throwaway. That adapter's `listTransfers` still sends `{ asset_id }`, which
rgb-lightning-node 0.10 rejects, so the panel passes an asset filter itself.
