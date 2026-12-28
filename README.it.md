<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="brand/logo/wordmark-on-dark.svg">
    <img src="brand/logo/wordmark.svg" alt="bitcode" height="44">
  </picture>
</h1>

**Not your code, not your Sats.**

bitcode è un agente di programmazione per il terminale e per il desktop Linux.
Modifica il tuo progetto, esegue comandi e legge il tuo nodo Bitcoin, con modelli
cloud o con modelli che girano sul tuo computer. Ogni pagamento lo approvi tu, e i
limiti di spesa sono imposti dal codice.

![L'app desktop di bitcode chiede di approvare la modifica di un file](site/public/assets/desktop/desktop-preview.webp)

## Scarica l'app desktop

Prendi il file per il tuo sistema dall'[ultima release](https://github.com/bc1edi/bitcode/releases/latest):

| Sistema | x64 | arm64 |
|---|---|---|
| Debian, Ubuntu | `_amd64.deb` | `_arm64.deb` |
| Fedora e altri sistemi RPM | `.x86_64.rpm` | `.aarch64.rpm` |
| Altri Linux, senza installazione | `-x86_64.AppImage` | `-arm64.AppImage` |

Su Debian o Ubuntu, dalla cartella dei download:

```bash
sudo apt install ./bitcode-desktop_*_amd64.deb
bitcode-desktop
```

Il `.deb` installa anche il comando `bitcode`, a meno che `/usr/bin/bitcode` non
appartenga già a un altro programma. Ogni release include `SHA256SUMS` per
controllare il file scaricato.

## App Android

L'app Android legge le chat di bitcode Desktop e permette di scrivere dal
telefono, sulla rete di casa. Ogni release dalla 1.2.0 include l'APK. Dalla
1.3.0 ha anche un [wallet](docs/mobile-wallet.md) per bitcoin e USDT di prova. Dalla
1.4.0 puoi condividerne il saldo con Desktop, e l'agente può proporre pagamenti che
firmi sul telefono. Vedi [bitcode per Android](docs/mobile.md) (in inglese).

## Usalo nel terminale

Servono Node.js 22 o successivo e Bash.

```bash
git clone https://github.com/bc1edi/bitcode.git && cd bitcode
npm ci --ignore-scripts
node bitcode.mjs login                       # scegli un provider, inserisci la chiave API
node bitcode.mjs                             # sessione interattiva
node bitcode.mjs -p "fix the failing test"   # una richiesta, poi esce
```

Un modello locale non richiede chiavi API: `node bitcode.mjs -m ollama/gpt-oss:20b`.
Esegui `npm link --ignore-scripts` per avere il comando `bitcode` usato qui sotto.

## Cosa sa fare

### Codice

Legge e modifica file, esegue comandi, usa Git e si collega ai
[server MCP](docs/reference.md#mcp). `/plan` analizza senza cambiare nulla,
`/diff` mostra l'ultimo turno e `/undo` lo annulla. L'app desktop aggiunge un
editor, un terminale e schede di approvazione che mostrano ogni modifica riga per
riga.

### Il tuo nodo Bitcoin

```bash
bitcode node install
```

Apre una procedura guidata per Bitcoin Core, con un explorer locale opzionale.
Puoi anche collegare un nodo che hai già. Poi chiedi in chat il saldo e le ultime
transazioni di un indirizzo: la risposta arriva dal tuo nodo, in sola lettura. Per
cercare gli indirizzi servono electrs e `txindex`. Vedi
[installazione del nodo](docs/fullnode.md).

### Pagamenti e asset RGB

bitcode prepara pagamenti Bitcoin, Lightning, Cashu e RGB su reti di test. Tu
controlli importo, commissione e destinatario, poi confermi. Nell'app desktop la
pagina Wallet mostra i BTC e gli USDT di prova del tuo nodo RGB.

```bash
bitcode finance policy 20000 50000 1000 40000   # per pagamento, al giorno, commissione, riserva (sat)
bitcode finance status
bitcode finance wallet                          # saldi e movimenti del nodo RGB
bitcode --profile rgb                           # assistente per il wallet RGB
```

Vedi [proposte di pagamento](docs/reference.md#financial-proposals-test-networks-only)
e [installazione del nodo RGB](integrations/kaleido/README.md).

### Sats

I Sats sono quattro subagenti con un ruolo fisso. Ognuno può usare solo gli
strumenti del proprio elenco.

| Sat | Ruolo |
|---|---|
| Node | ricerca e lettura della blockchain |
| Script | implementazione |
| Hash | analisi di sicurezza |
| Merkle | coordinamento e revisione |

Scegline uno con `/sat merkle`. Il resto è in [docs/sats.md](docs/sats.md).

## Modelli

Scegli un modello con `-m <provider>/<modello>` o con `/models` durante una sessione.

| Dove gira | Provider |
|---|---|
| Sul tuo computer | `ollama`, `lmstudio`, [`qvac`](integrations/qvac/README.md) |
| Nel cloud | `anthropic`, `openai`, `openrouter`, `groq`, `kimi`, `kimi-code` |

Puoi aggiungere qualsiasi [endpoint compatibile con OpenAI](docs/reference.md#models-and-providers).
I modelli locali piccoli sbagliano di più, per esempio quando devono capire da
dove arrivano dei fondi. Per questi lavori usane uno più grande, e controlla
indirizzi e importi.

## Sicurezza

- I pagamenti funzionano su reti di test. La spesa su mainnet è disattivata.
- Ogni pagamento preparato da bitcode lo conferma una persona, sul computer o, per il
  wallet del telefono, sul telefono.
- Il codice controlla i tuoi limiti per pagamento, al giorno, sulle commissioni e
  sulla riserva. Per gli asset RGB contano i BTC spesi per consegna e commissioni, non
  i token. Non valgono per il wallet del telefono.
- Nell'app desktop e in modalità `full-auto` i comandi dell'agente girano in una
  sandbox senza accesso alla rete.
- Chiavi private, frasi di recupero e i formati più comuni di chiavi API vengono
  tolti dai risultati degli strumenti prima che il modello li veda.

Nelle altre modalità del terminale i comandi che approvi hanno il tuo accesso ai file
e alla rete. Su Linux con Bubblewrap non vedono la cartella di bitcode, Docker o la
tua sessione desktop, e `sudo` non funziona. Senza Bubblewrap questa protezione
manca. I plugin ne restano fuori. Un nodo RGB senza autenticazione può essere
chiamato da qualsiasi programma. I dettagli sono nelle
[regole di esecuzione](docs/reference.md#execution-and-approval-policy) e nel
[pacchetto per l'audit di sicurezza](docs/security-audit-1.0.md).

## Sviluppo

```bash
npm run check          # lint, tipi, versione, brand e copertura dei test
npm run test:desktop
npm run dist:desktop   # costruisce il .deb
```

- [Riferimento completo](docs/reference.md) in inglese, con glossario e struttura del repository
- [Architettura](ARCHITECTURE.md)
- [Changelog](CHANGELOG.md)
- [This README in English](README.md)

## Licenza

[MIT](LICENSE)
