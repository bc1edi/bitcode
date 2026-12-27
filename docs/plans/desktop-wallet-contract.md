# Contratto della pagina Wallet di Desktop

Vale per W3, W4, W5 e W6 di [buildphases-desktop-wallet.md](buildphases-desktop-wallet.md). Esempi in `tests/fixtures/wallet/overview.json`. Lo cambia solo il coordinatore.

Gli importi sono stringhe intere in unità base: sat per BTC, milionesimi per USDT. Gli orari sono millisecondi. Gli `assetId` sono `btc` o l'identificativo RGB completo.

## Lettura

`wallet.overview` riceve `{ refresh?: boolean }` e risponde sempre, anche se una fonte manca:

```ts
type WalletOverview = {
  at: number;
  computer: {
    status: 'ready' | 'locked' | 'uninitialized' | 'busy' | 'stopped' | 'not_configured' | 'not_test' | 'error';
    network: 'mutinynet' | 'signetcustom' | string | null;
    nodeUrl: string | null;
    fix: string | null;            // azione di rgb.fix che sblocca lo stato
    error: string | null;
    assets: Balance[];             // btc sempre primo; vuoto se status non è ready
    movements: Movement[];         // dal più recente, al massimo 50
    canReceive: boolean;
    canSpend: boolean;
    spendBlockers: string[];       // stessi codici di fin_block_*
    openProposal: object | null;   // proposta "prepared" ancora valida, con origin: 'agent' | 'user'
  };
  phone: { status: 'not_linked' | 'not_shared' | 'shared'; name: string | null; at: number | null; assets: Balance[]; movements: Movement[] };
  policy: { maxPaymentSats: number; dailyLimitSats: number; maxFeeSats: number; minReserveSats: number } | null;
  oldWallet: { network: string; confirmedSats: null } | null;
  price: { eurCentsPerBitcoin: string; at: number; stale: boolean } | null;
};
type Balance = { assetId: string; ticker: string; name: string; precision: number; source: 'bitcoin' | 'kaleidoswap-test' | 'unknown'; contract: Contract | null; verification: Verification | null; spendable: string; incoming: string; reserved: string };
type Contract = { issued: string | null; createdAt: number | null; imitates: 'USDT' | 'BTC' | null };  // null per BTC e per i token del telefono
type Verification = { method: 'catalog' | 'issued' | 'compared'; at: number | null };
type Movement = { id: string; assetId: string; ticker: string; precision: number; direction: 'in' | 'out'; amount: string; feeSats: string | null; state: 'waiting' | 'confirming' | 'done' | 'failed' | 'uncertain'; at: number; txid: string | null; proposalId: string | null; canClose: boolean };
```

- `spendable` di BTC è la parte vanilla del nodo, `reserved` quella colored. L'interfaccia non le somma.
- I movimenti BTC che trasportano un asset non compaiono due volte: resta la riga dell'asset, con la commissione.
- Un token con una quantità non rappresentabile esattamente (oltre 2^53) si salta, con i suoi movimenti, e `computer.error` lo dice. Tutto il resto resta visibile.
- Una richiesta di ricezione non ancora pagata non è un movimento.
- `network` è `mutinynet` solo se il nodo dichiara `SignetCustom` e la sua altezza coincide con quella di Mutinynet, con uno scarto di 20 blocchi. Altrimenti resta `signetcustom`. Il confronto non invia dati del wallet. L'ammissione degli invii dipende dalla classificazione `test`, come oggi.
- `oldWallet` dice solo che il vecchio wallet Signet esiste. Il saldo si legge dalla pagina Nodo, con `finance.overview`: aprire Wallet non invia i suoi indirizzi a nessuno.
- `source: 'unknown'` vale per ogni token fuori dal catalogo. L'interfaccia mostra la sua sigla e, finché `verification` è `null`, la dicitura "asset da verificare".

## Verifica dei token

L'ID di un contratto RGB è l'impronta dell'atto di creazione, che comprende nome, sigla, quantità, decimali e data. Il nodo la ricalcola quando importa un contratto; bitcode si affida al nodo. L'ID identifica il contratto e non dice chi lo ha creato né se vale qualcosa.

- `ticker` e `name` arrivano da chi ha emesso il token: il core toglie caratteri invisibili e bidirezionali e limita la lunghezza (12 e 40). Una sigla vuota diventa "Token senza sigla" nella pagina.
- `verification` è `null` finché il token è da verificare. `catalog`: l'ID è nel catalogo. `issued`: questo nodo ne elenca l'emissione. `compared`: una persona ha incollato un ID uguale a quello del contratto. I primi due si ricavano a ogni lettura e hanno `at: null`.
- `contract.imitates` dice che nome o sigla somigliano a USDT, Tether, BTC o Bitcoin e che l'ID non è nel catalogo. L'avviso resta anche dopo la verifica. In quel caso, e quando due token hanno la stessa sigla, la pagina aggiunge l'inizio e la fine dell'ID.
- "Da verificare" non blocca ricezione e invio. Il riepilogo lo mostra prima della conferma.
- `wallet.verifyToken` riceve `{ assetId, publishedId }` e restituisce `{ result: 'same' | 'different' | 'incomplete', verification }`. Il confronto ignora spazi, prefisso `rgb:` e trattini, e distingue maiuscole e minuscole. Solo `same` viene salvato.
- `wallet.unverifyToken` riceve `{ assetId }` e toglie il confronto salvato. Sono due metodi umani: agente, terminale e telefono non possono chiamarli.
- I confronti stanno in `desktop/verified-tokens.json` nella cartella dei dati, con permessi 0600 e per ID completo. Se il file manca o è rovinato, i token confrontati tornano da verificare e la pagina si apre lo stesso.

## Ricevere

`wallet.receive` riceve `{ assetId, amount: string | null }` e restituisce `{ assetId, kind: 'address' | 'invoice', text, amount, expiresAt }`.

Una richiesta USDT usa un UTXO del nodo quando almeno un altro resta libero. Altrimenti chi paga aggiunge i sat di consegna. La risposta lo dice con `payerAddsSats: boolean`.

## Inviare

1. `wallet.prepareSend` riceve `{ assetId, to, amount, feeRate?: number }` e restituisce la proposta del motore comune, con in più `review`: `{ amount, assetId, to, deliverySats, maxFeeSats, maxTotalSats, assetLeft, expiresAt }`.
   Se la richiesta fissa un importo e quello indicato è diverso, risponde con il codice `REQUEST_AMOUNT` e `details.amount` contiene l'importo richiesto. La pagina lo scrive nel campo e non prepara nulla.
2. `wallet.send` riceve `{ proposalId, confirmedId }`. È un metodo umano, come `finance.rgb.execute`: l'agente non può chiamarlo.
3. `wallet.refreshSend` riceve `{ proposalId }` e riconcilia. `wallet.overview` con `refresh` lo fa da sola per gli invii aperti.

BTC passa da un rail nuovo, `rgb-bitcoin`, sullo stesso `wallet` del rail `rgb`. La commissione esatta si conosce solo dopo: il riepilogo mostra il massimo. Una risposta persa di `/sendbtc` porta allo stato `unknown` e non si ripete mai da sola.

Una richiesta di token a cui il nodo ha già provato a pagare, anche senza riuscirci, è rifiutata prima di creare la proposta: il proxy di chi riceve accetta un solo trasferimento per richiesta. La proposta lo registra con `earlierTransfers` vuoto. Per i BTC `earlierTxids` elenca gli invii dello stesso importo che il nodo conosce già, e senza txid la riconciliazione li esclude. Se i trasferimenti nuovi sono più di uno, l'esito resta `unknown`. Le proposte della 1.3.0 non hanno il dato: lì vale la data, e un trasferimento creato prima dell'invio non conta.

   Un invio chiuso dall'utente resta riconciliabile: `wallet.overview` lo cerca a ogni lettura e, se il nodo lo elenca, torna `submitted` o `confirmed`, conta di nuovo nei limiti e occupa una sola riga nei movimenti.

   Se il pagamento è rifiutato prima di partire, `wallet.send` risponde con il codice `PAYMENT_NOT_SENT` e la proposta è `prepared` o `rejected`: non è partito nulla e si può rifare il riepilogo. `wallet.refreshSend` restituisce lo stato anche per `prepared`, `rejected`, `failed` e `confirmed`; mentre un invio è in corso risponde `executing`.

4. `wallet.closeSend` riceve `{ proposalId, confirmedId }`. È un metodo umano. Chiude un invio `unknown` senza txid dopo un'ora, se una nuova lettura del nodo non lo trova; se lo trova, lo riconcilia. Un movimento con `canClose` mostra l'azione. L'interfaccia spiega che chiudere non annulla un pagamento già partito e non lo ripete.

Solo il nodo che ha inviato può riconciliare o chiudere: se quello raggiunto è un altro, il metodo risponde con un errore e lo stato non cambia.

La connessione MCP si riapre quando cambia la configurazione del nodo. Prima di ogni invio la chiave pubblica letta da MCP e quella dichiarata all'indirizzo `RLN_NODE_URL` devono coincidere, quindi `rln_get_node_info` deve essere tra gli strumenti ammessi.

I limiti di spesa contano solo i BTC: per un token la consegna e la commissione, mai la quantità. Il riepilogo di un token lo dice.

5. `wallet.cancelSend` riceve `{ proposalId }`. È un metodo umano. Porta a `rejected` solo una proposta `prepared`, che smette di riservare l'importo; se è già `rejected` non cambia nulla, negli altri stati risponde con un errore. "Modifica" lo chiama. Aprire o lasciare il riepilogo di una proposta aperta, anche dell'agente, non la annulla. Preparare un nuovo riepilogo annulla solo l'ultimo preparato nella stessa finestra, se non è stato confermato.

C'è una sola conferma, nel riepilogo.

## Valore in euro

L'impostazione `showEuro` di Desktop è attiva all'inizio, come sul telefono. Il prezzo viene da `https://mempool.space/api/v1/prices`, letto dal processo principale solo se è attiva e la pagina è aperta, al massimo ogni 5 minuti. Spenta, non parte nessuna richiesta. Vale per i BTC, mai per i token. L'interfaccia scrive "circa" e "indicativo".
