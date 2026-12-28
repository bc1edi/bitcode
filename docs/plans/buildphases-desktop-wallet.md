# BuildPhases: wallet in bitcode Desktop

Aggiornato al 28/12/2026. Base: `release/1.3.0`. Branch: `feat/desktop-wallet`. Stato: in preparazione per la 1.4.0 su `release/1.4.0`; mockup approvati il 27/12/2026 con una sola conferma di invio e il valore in euro.

Questo piano prepara la parte Desktop della 1.4. La parte del telefono (proposta e firma) resta in [buildphases-wallet.md](buildphases-wallet.md), fasi E1-E7. Ruoli e regole dei subagent sono gli stessi di quel documento.

## Obiettivo

Chi apre bitcode Desktop trova una pagina Wallet con BTC e USDT, simile a quella del telefono: saldo, Ricevi, Invia, movimenti. Se il telefono è collegato, la stessa pagina mostra anche il suo wallet.

## Scelte di Edi

| Tema | Scelta |
| --- | --- |
| Wallet | Due wallet con chiavi diverse, una vista. Il telefono firma i propri pagamenti |
| Barra laterale | Due voci: Wallet e Nodo |
| Primo piano | BTC e USDT. Lightning, Cashu, Liquid e Taproot Assets stanno in "Altri protocolli" |
| Rete | Mutinynet per tutto. Il vecchio wallet Signet resta consultabile |

## Com'è oggi

- La barra ha due voci con la stessa icona, Nodo e Bitcoin.
- La pagina Bitcoin ha sei schede, una per protocollo (`desktop/ui/finance.js`, 410 righe). Saldi, moduli di connessione, limiti e prove della rete sono tutti sullo stesso piano.
- I BTC di Desktop stanno su Signet, in un wallet suo. Gli USDT stanno su Mutinynet, nel nodo RGB, che contiene anche BTC propri.
- Desktop può inviare USDT ma non può creare una richiesta per riceverli.
- Limiti di spesa, conferma e riconciliazione sono nel motore comune (`src/finance/engine.mjs`) e non cambiano.

## Come diventa

| Voce | Contenuto |
| --- | --- |
| Wallet | "Questo computer": saldo BTC e USDT, Ricevi, Invia, movimenti. "Telefono": saldo e movimenti condivisi, in sola lettura. In fondo, "Altri protocolli" e "Limiti di spesa" |
| Nodo | Nodo Bitcoin, nodi RGB, connessioni dei protocolli, prove della rete, vecchio wallet Signet |

Il wallet di "Questo computer" è quello del nodo RGB su Mutinynet: BTC e USDT vengono da un solo motore, come sul telefono. L'aspetto riprende il telefono: arancione per le azioni, lime di Hash solo per ciò che protegge i fondi.

## Da verificare prima di scrivere codice

| ID | Domanda | Se la risposta è no |
| --- | --- | --- |
| V1 | Il nodo 0.11 crea indirizzi, richieste RGB e riserve, e invia BTC dalle sue API? | Ricevi e Invia restano limitati a ciò che il nodo espone |
| V2 | La prova di rete riconosce Mutinynet anche per i BTC del nodo? | Si estende la prova prima di aprire gli invii |
| V3 | I limiti di spesa valgono per la somma di BTC e sat di consegna? | Si corregge il motore prima dell'interfaccia |

V1 si prova su una regtest usa e getta, mai sui nodi di Edi.

## Lavoro

| ID | Ruolo | Dipende da | File | Risultato |
| --- | --- | --- | --- | --- |
| W0 | P | 1.3 | nessuno in Git | Risposte a V1, V2 e V3 con comandi ed esiti |
| W1 | coordinatore | W0 | `docs/reference.md`, esempi JSON in `tests/fixtures/wallet/` | Contratto `wallet.overview`: saldi, movimenti, blocchi, stato del telefono |
| W2 | U | W1 | solo mockup | Wallet e Nodo in chiaro e scuro, finestra larga e stretta, stati vuoto, bloccato, non raggiungibile |
| W3 | P | W1 | `src/rgb/node-api.mjs`, `src/finance/rails/` | Ricevere BTC e USDT, riserva, inviare BTC dal nodo con proposta, limiti e conferma |
| W4 | T | W1 | nuovo `desktop/core/wallet.mjs`, test | Un solo riepilogo per la pagina, che non si blocca se una fonte non risponde |
| W5 | U | W2 approvati, W4 | nuovo `desktop/ui/wallet.js`, `desktop/ui/finance.js`, `desktop/ui/nodes.js`, `desktop/ui/sidebar.js` | Pagine Wallet e Nodo; `finance.js` diviso per protocollo |
| W6 | P, T | E1, E2, W4 | `desktop/core/phone-wallet.mjs` | Sezione "Telefono" con i dati condivisi della 1.4 |
| W7 | R | W3, W5, W6 | nessuno | Revisione: rete sbagliata, doppio invio, limiti aggirati, dati del telefono scambiati per fondi di Desktop |
| W8 | Q, D | W7 | test, `docs/`, `CHANGELOG.md` | Prova con Desktop vero e telefono emulato, guida, pacchetto |

Ondate:

1. W0, poi W1.
2. W2, W3 e W4 insieme. In parallelo può partire E1.
3. W5 dopo l'ok ai mockup. E2 insieme, perché tocca altri file.
4. W6, poi W7 e W8.

`desktop/ui/i18n.js` e `desktop/ui/styles.css` li modifica solo W5, `desktop/core/finance.mjs` solo W3, `desktop/core/controller.mjs` solo W4.

Modelli: Opus per W0, W3, W5 e W7, Sonnet per W4 e W8, Haiku per la documentazione.

## Soste per Edi

1. Mockup di Wallet e Nodo.
2. Prova sul computer: ricevere e inviare 1 USDT con il telefono, nei due versi.
3. Pubblicazione della 1.4.

## Uscita

- Dalla barra al pulsante Ricevi o Invia bastano due clic.
- Un invio di BTC e uno di USDT tra Desktop e telefono riusciti nei due versi su Mutinynet.
- Nessun pagamento parte senza conferma, e i test dei limiti di spesa di oggi passano senza modifiche.
- Il vecchio wallet Signet è ancora leggibile e i suoi file non sono stati toccati.
- Senza telefono collegato la pagina è completa e non mostra errori.

## Rischi

| Rischio | Risposta |
| --- | --- |
| Chi usa Signet non trova più i suoi BTC | Avviso alla prima apertura, con il percorso in Nodo |
| Il nodo RGB è bloccato o spento | La pagina spiega cosa fare e offre lo sblocco nel terminale, come oggi |
| Saldi di Desktop e telefono sommati per errore | Due sezioni separate, senza totale unico |
| Stessa frase usata su computer e telefono | Desktop non offre l'importazione della frase del telefono: con RGB si possono perdere gli USDT |
