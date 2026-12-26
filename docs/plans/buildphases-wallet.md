# BuildPhases: wallet Bitcoin e USDT nell'app Android

Aggiornato al 26/12/2026. Base: `main` a `f44e34a` (bitcode 1.2.0). Branch: `feat/mobile-wallet`. Stato: piano pronto, nessun codice scritto.

## Obiettivo

Un wallet con chiavi proprie dentro l'app bitcode, in tre versioni:

| Versione | Contenuto |
| --- | --- |
| 1.3 | BTC e USDT su RGB: creare o ripristinare il wallet, ricevere, inviare, cronologia, controvalore in euro, copia cifrata |
| 1.4 | L'agente legge saldo e cronologia e propone pagamenti. Il telefono mostra la proposta e firma. Copia automatica su Desktop |
| 1.5 | Nodo RGB Lightning sul telefono e swap tra BTC e USDT con KaleidoSwap |

Tutte e tre usano solo reti di test. Mainnet resta bloccata finché un revisore esterno non approva la parte finanziaria (`docs/security-audit-1.0.md`). La revisione dovrà coprire anche il telefono.

## Scelte di Edi

| Tema | Scelta |
| --- | --- |
| Posizione | Barra in basso con Chat e Wallet. Il wallet funziona senza computer |
| Seed | Del telefono, separato da quello di Desktop |
| Server | L'utente sceglie al primo avvio tra pubblico e proprio |
| Agente | Vede saldo e cronologia, propone, il telefono firma |
| Swap | Nodo Lightning sul telefono |
| Copia dei dati RGB | File cifrato e copia su Desktop |
| Soste per Edi | Esito delle prove sul telefono, mockup, pubblicazione |
| Modelli dei subagent | Opus per chiavi, protocollo, swap, interfaccia e revisione. Sonnet per il resto, Haiku per ricerche e documentazione |

## Conseguenze delle scelte

1. La rete è Mutinynet, una Signet separata da quella pubblica. Il servizio di prova di KaleidoSwap e il nodo RGB di Desktop sono lì.
2. Il motore è `rgb-lib` al posto di BDK. Contiene già BDK e gestisce insieme BTC e RGB. Due motori sullo stesso seed potrebbero spendere come semplici BTC le monete che portano USDT.
3. Gli indirizzi predefiniti sono Taproot, quindi diversi da quelli del wallet Desktop. "Ripristina" serve per i wallet creati con questa app. La frase di un altro wallet può mostrare un saldo vuoto.
4. La stessa frase non va usata su due dispositivi: con RGB si possono perdere gli USDT. L'app lo dice alla creazione e al ripristino.
5. Esistono più USDT su RGB e non sono intercambiabili: quello di prova di KaleidoSwap su Mutinynet e quelli di UTEXO su Signet pubblica e mainnet. Le versioni 1.3, 1.4 e 1.5 usano il primo. Quello di UTEXO, se si aggiunge, avrà wallet, seed e cartella propri.
6. Le 12 parole recuperano i BTC. Per gli USDT serve anche il file di copia.
7. Il nodo Lightning della 1.5 avrà fondi e dati separati dal wallet 1.3. I due motori non condividono i dati, quindi si passa dall'uno all'altro con una transazione.

## Cosa è stato verificato

Controlli del 26/12/2026:

| Elemento | Esito |
| --- | --- |
| `org.rgbtools:rgb-lib-android` 0.3.0-beta.9 | Su Maven Central, licenza MIT, AAR da 48 MB. In beta |
| `rgb-lightning-node` 0.17.0-beta.3 di UTEXO | Pacchetto Kotlin per Android nelle release, da Android 7, zip da 126 MB per tutte le architetture. In beta |
| KaleidoSwap su Mutinynet | Risponde. Coppia BTC/USDT attiva, canali da 50.000 a 1.000.000 sat |
| Identificativo dell'USDT di prova | Diverso da quello che il servizio dava il 13/12/2026. Su Mutinynet può cambiare ancora |
| Prezzo in euro | `mempool.space/api/v1/prices` restituisce EUR |
| Wallet KaleidoSwap per telefono (`kaleidoswap/Rate`) | MIT, Expo. Il suo modulo Kotlin per `rgb-lib` ha circa 750 righe ed è il riferimento migliore |

USDT di UTEXO, dalla [documentazione ufficiale](https://docs.utexo.com/usdt-on-bitcoin/overview) del 24/12/2026:

| Elemento | Stato |
| --- | --- |
| Asset | `USDTBitcoin`, 6 decimali. Lo crea UTEXO bloccando USDT0 su Arbitrum |
| Mainnet | `rgb:k5Xrr3uw-jJ38RVZ-dDWbmiW-4qBqh9i-uUR4V7X-R_yHB58`. Creato il 23/12/2026 senza token in circolazione, emissione non ancora aperta |
| Signet pubblica | `rgb:aLvfTddr-1JFgHMk-eWhCKg4-c3bKHdR-sXDrcGu-umKmTBw`. Per ottenerlo si bloccano USDT0 veri su Arbitrum |
| Uso con `rgb-lib` | Dalla 0.3.0-beta.9: schema BFA attivo, file del contratto importato dopo il controllo SHA-256, server Arbitrum per verificare le emissioni e leggere la lista di blocco |
| Stabilità | `rgb-lib` avverte che BFA può cambiare e può compromettere altri asset nello stesso wallet. Lo consiglia solo su reti di test |
| Lightning | L'SDK per telefoni lo indica come in lavorazione e solo per test |

Prove del nodo Lightning sul telefono, dicembre 2026. La versione è la stessa, 0.17.0-beta.3, ma nel pacchetto per il runtime Bare e non in quello Kotlin previsto qui:

| Prova | Esito |
| --- | --- |
| Swap da BTC a un asset RGB | Due riusciti in 2-3 secondi, su Signet pubblica con un maker di prova. KaleidoSwap su Mutinynet e il verso contrario restano da provare |
| Chiusura forzata, primo telefono | 30 riaperture corrette su 30, di solito in 9-15 secondi. Tre hanno richiesto da 41 a 102 secondi |
| Chiusura forzata, secondo telefono | 50 riaperture corrette e 2 blocchi, dovuti al difetto 2. In un'altra prova è comparso il difetto 1 |
| Copia remota VSS tra due telefoni | Il secondo telefono resta bloccato finché il primo è attivo, poi recupera il saldo esatto |
| Peso | Circa 45 MB compressi nell'APK, solo `arm64-v8a` |

Le prove hanno trovato due difetti del nodo, presenti nell'ultima versione pubblicata:

1. Saldo contato due volte. Se l'app si chiude mentre un pagamento viene registrato, il telefono può mostrare un saldo RGB diverso da quello della controparte. La differenza resta dopo il riavvio e dopo il ripristino.
2. Wallet bloccato. Il nodo salva su VSS lo stato dei canali in due scritture separate. Se l'app si chiude nel mezzo, il nodo rifiuta di ripartire. Il canale resta aperto, ma il wallet non si usa.

Non ancora verificato:

- se le due librerie native convivono nello stesso APK;
- se `rgb-lib` 0.3.0-beta.9, il nodo Desktop e il nodo per Android accettano lo stesso USDT. Le versioni recenti hanno cambiato l'identificativo di alcuni schemi RGB e i pacchetti usano varianti diverse di `rgb-lib`;
- se il nodo Lightning 0.17.0-beta.3, di ottobre e basato su una versione precedente di `rgb-lib`, accetta l'USDT di UTEXO;
- quale schema RGB usa l'USDT di KaleidoSwap;
- peso dell'APK, tempi e consumo sul telefono di Edi.

Strade scartate: il fork di UniSat (l'app mobile non è pubblica, il resto dipende dai loro server), la decompilazione del loro APK (codice senza licenza), BDK (non gestisce RGB), `@scure` nel telefono (nessun supporto RGB), il fork di Rate (molte reti e funzioni da togliere, usa mainnet). Da Rate si può copiare codice conservando il copyright in `mobile/THIRD_PARTY_NOTICES.md`.

## Architettura

```text
mobile/src/screens/wallet/     schermate, non conoscono rgb-lib
        |
mobile/src/wallet/             stato, regole, formati, prezzi (TypeScript, testabile in Node)
        |
mobile/src/wallet/types.ts     contratto WalletEngine, con un motore finto per test e interfaccia
        |
mobile/modules/bitcode-wallet/ modulo Kotlin: vault, rgb-lib, copie cifrate
        |
Android Keystore               server Esplora e proxy RGB scelti dall'utente
```

| Tema | Scelta |
| --- | --- |
| Frase e seed | Creati e cifrati in Kotlin con una chiave di Android Keystore. Non arrivano a JavaScript |
| Schermata della frase | Vista nativa con screenshot bloccati, sia per mostrarla sia per inserirla |
| Firma | Il wallet collegato alla rete lavora senza chiavi. Il seed si apre solo per firmare, dopo impronta o PIN |
| Importi | Interi in sat e in unità dell'asset, passati come stringhe. Mai numeri con la virgola |
| USDT | Riconosciuto dall'identificativo del contratto, mai da nome e simbolo, che si possono falsificare. Su Mutinynet l'identificativo arriva via HTTPS dal servizio di KaleidoSwap e l'app lo salva. Se cambia, l'app lo segnala e tiene separato il saldo del vecchio asset. Per mainnet sarà scritto nel codice |
| Prezzo | Una richiesta senza indirizzi né importi. Etichetta "indicativo", interruttore nelle impostazioni |
| Server proprio | Solo HTTPS, perché l'app rifiuta il traffico in chiaro |

Regole che valgono sempre:

1. Frase, seed e password delle copie non entrano in log, notifiche, appunti, chat, Desktop o segnalazioni di errore.
2. Prima della firma l'app rilegge la transazione e la confronta con il riepilogo: destinatario, importo, commissione, resto, rete.
3. Un invio dall'esito incerto non riparte da solo. L'app controlla la rete e mostra "Da verificare".
4. Un solo processo apre i dati del wallet.
5. L'agente non può firmare, confermare, cambiare la commissione o aprire il wallet.

## Come lavorano i subagent

Il coordinatore è la sessione principale di Claude Code. Prepara i contratti, assegna, unisce, compila e parla con Edi.

| Sigla | Ruolo | Tipo | Modello | Isolamento |
| --- | --- | --- | --- | --- |
| K | Kotlin e sicurezza | `general-purpose` | `opus` | worktree |
| P | Protocollo e Desktop | `general-purpose` | `opus` | worktree |
| T | Logica TypeScript | `general-purpose` | `sonnet` | worktree |
| U | Interfaccia | `ui-expert` | `opus` | worktree |
| Q | Test e build | `general-purpose` | `sonnet` | worktree |
| E | Ricerche | `Explore` | `haiku` | sola lettura |
| R | Revisione di sicurezza | `general-purpose` | `opus` | sola lettura per istruzione |
| D | Documentazione | `general-purpose` | `haiku` | worktree |

### Regole per non sprecare lavoro

1. Prima il contratto, poi il parallelo. Il coordinatore scrive tipi, esempi JSON e motore finto. Da quel momento interfaccia, logica e Kotlin non si aspettano.
2. Ogni file ha un solo proprietario per ondata. Le tabelle sotto sono vincolanti.
3. File condivisi solo al coordinatore: `package.json`, lockfile, `app.json`, `types.ts`, `_layout.tsx`, `i18n/it.ts`, `i18n/en.ts`, workflow CI. Chi ha bisogno di una modifica la scrive nella consegna.
4. Al massimo tre agenti scrivono insieme. Lettura e revisione possono affiancarli.
5. Una sola build Gradle, un solo emulatore e un solo telefono alla volta, gestiti dal coordinatore o da Q. Gli altri usano test in Node o test JVM del modulo.
6. Ogni agente riceve una scheda di contesto di due pagine al massimo (`.sats-build/wallet/contesto.md`, fuori da Git) con contratto, percorsi e comandi. Legge solo i file della sua scheda, senza riesplorare il repository.
7. Le correzioni tornano a chi ha scritto il codice, con `SendMessage`, così non si ricarica il contesto. Chi rivede è sempre un agente nuovo.
8. Dopo due tentativi falliti sullo stesso problema l'agente si ferma e consegna quello che ha trovato.
9. Un compito vale al massimo circa 600 righe di codice, test esclusi. Se cresce, il coordinatore lo divide.
10. `TMPDIR` e build stanno su disco: `/tmp` ha poco spazio e il disco è pieno al 94%. I worktree uniti si rimuovono uno per uno, senza `rm` con caratteri jolly.
11. Nessun agente legge `~/.bitcode`, frasi, chiavi di firma o dati del wallet di Edi. Le prove usano wallet creati apposta.
12. Commit piccoli in formato Conventional Commits. Push, PR e release solo dal coordinatore, dopo l'ok di Edi.
13. Nel codice e nelle descrizioni degli strumenti non si scrive come il modello deve ragionare.
14. Il codice già disponibile da adattare lo prepara il coordinatore in `.sats-build/wallet/riuso/`, fuori da Git, con nomi e testi già ripuliti. Gli agenti leggono solo quella cartella.

### Codice da adattare

| Pezzo | Compito | Lavoro da fare |
| --- | --- | --- |
| Controllo tra fattura e riepilogo confermato | B3, L3 | Portarlo sui tipi del contratto. Destinatario, asset, importo o data diversi fermano l'invio |
| Attesa dell'esito | B3, L3 | Un tempo scaduto diventa "Da verificare", mai riuscito o fallito |
| Cronologia senza doppioni e con scrittura sicura | B3 | Estenderla a BTC e a più asset, con importi interi |
| Client KaleidoSwap e macchina a stati dello swap | L3 | Copre solo BTC verso USDT. Aggiungere il verso contrario e i test |
| Maker di prova e controllo dei servizi Mutinynet | P0.5, L0, L6 | Usarli come strumenti in `scripts/mobile/`, fuori dall'app |
| Prova di chiusura forzata nei momenti delicati | L0, L6 | Riscriverla per il modulo Kotlin |

### Modello di incarico

```text
Compito:        ID e risultato atteso, in una frase
Branch:         nome e commit di partenza
Può modificare: elenco chiuso
Può leggere:    elenco chiuso
Contratto:      file e versione
Test richiesti: comandi esatti
Vietato:        limiti specifici del compito
Consegna:       commit, file toccati, comandi con esito, modifiche richieste ai file condivisi, dubbi
```

La consegna sta in 40 righe. I log lunghi restano in un file e se ne indica il percorso. Il coordinatore ripete i test prima di unire.

### Ordine generale

```mermaid
flowchart LR
    P0["P0: prove sul telefono"] --> G1{"Edi: esito"}
    G1 --> A["A: contratto"]
    G1 --> MK["Mockup 1.3"]
    MK --> G2{"Edi: mockup"}
    A --> B["B: vault, motore, logica"]
    G2 --> S["C: schermate"]
    A --> S
    B --> I["D: integrazione e revisione"]
    S --> I
    I --> G3{"Edi: pubblica 1.3"}
    G3 --> V14["1.4: agente"]
    V14 --> V15["1.5: Lightning e swap"]
```

I mockup partono insieme al contratto, così l'attesa di Edi non ferma la logica.

## P0: prove sul telefono

Codice di prova in `.sats-build/wallet/`, mai nel repository. Serve il telefono di Edi collegato via USB, più Bitcoin e USDT di prova. Il faucet di Mutinynet dà solo Bitcoin e chiede un accesso GitHub nel browser, quindi lo usa Edi.

| ID | Ruolo | Dipende da | Prova |
| --- | --- | --- | --- |
| P0.1 | E | nessuno | Elenco delle funzioni di `rgb-lib-android` da usare, server Esplora e proxy RGB per Mutinynet, versione e proxy del nodo Desktop. Da dove ottenere USDT di prova: al 13/12 non risultava nessun faucet. Schema dell'USDT di KaleidoSwap, file del contratto Signet di UTEXO con la sua impronta, server Arbitrum utilizzabili |
| P0.2 | K | P0.1 | App minima: creare il wallet, ricevere BTC, preparare senza chiavi, firmare a parte, inviare. Tempi e peso dell'APK |
| P0.3 | K | P0.2 | USDT di prova, o un asset emesso da noi se non si trovano, verso il telefono, dal telefono al nodo Desktop e ritorno. Copia e ripristino in una cartella nuova. A parte, in un wallet Signet nuovo: importare il contratto USDT di UTEXO e creare una richiesta di pagamento, senza bloccare USDT0 |
| P0.4 | K | P0.2 | Vault: impronta, PIN, riavvio, nuova impronta registrata, Android 7 su emulatore |
| P0.5 | K | P0.2 | Lightning: caricare anche `rgb-lightning-node` nello stesso APK, avviarlo su Mutinynet con Esplora, collegarlo al nodo di KaleidoSwap. Nessuno swap |

P0.3, P0.4 e P0.5 usano lo stesso telefono, quindi vanno in fila.

Criteri:

| Prova | Passa se | Altrimenti |
| --- | --- | --- |
| P0.2 | Apertura entro 2 secondi e invio confermato | Provare `@utexo/rgb-sdk-rn`, con il seed che passa da JavaScript |
| P0.3 | Asset ricevuto, rispedito e ripristinato. Con un asset nostro la compatibilità con USDT resta da provare. L'esito sull'USDT di UTEXO si annota e non ferma la 1.3 | Fissare un'altra versione di `rgb-lib`; se non basta, 1.3 esce solo con BTC |
| P0.4 | Il seed resta illeggibile senza sblocco | Alzare la versione minima di Android per il wallet |
| P0.5 | Le librerie convivono e il nodo si collega | 1.3 e 1.4 proseguono; per la 1.5 si torna da Edi con le alternative |

Sosta 1: il coordinatore porta a Edi una pagina con esiti, tempi, peso dell'APK e decisione proposta.

## Versione 1.3: BTC e USDT

Branch di integrazione: `feat/mobile-wallet`.

### Fase A: contratto

Un solo autore, il coordinatore, poi una lettura di R.

1. `mobile/src/wallet/types.ts`: stato del wallet, saldi, movimenti, preventivo, riepilogo, errori, eventi.
2. Interfaccia `WalletEngine`: `status`, `create`, `restore`, `receive`, `prepareSend`, `confirmSend`, `discard`, `refresh`, `history`, `exportBackup`, `importBackup`, `setServers`, `erase`.
3. `mobile/tests/fixtures/wallet/`: esempi validi e non validi, usati da TypeScript e Kotlin.
4. `mobile/tests/wallet-fake-engine.mjs`: motore finto con saldo, ritardi, errori e invii incerti.
5. Dipendenze, scheletro del modulo e scheda di contesto.

`prepareSend` restituisce un riepilogo con identificativo e scadenza. `confirmSend` accetta solo quell'identificativo: l'interfaccia non può cambiare importo o destinatario dopo la conferma.

Uscita: tipi compilati, esempi verificati, nessun dubbio aperto di R. Da qui il contratto è congelato fino alla fase D.

### Fase B: motore e logica

| ID | Ruolo | Dipende da | File | Risultato |
| --- | --- | --- | --- | --- |
| B1 | K | A, P0.4 | `mobile/modules/bitcode-wallet/**/vault/` | Creazione, cifratura, sblocco, schermata nativa della frase, verifica di tre parole, cancellazione |
| B2 | K | A, P0.3 | `mobile/modules/bitcode-wallet/**/engine/` | `rgb-lib`: saldo, ricezione, invio BTC e USDT, aggiornamento, blocco dei dati, copie cifrate |
| B3 | T | A | `mobile/src/wallet/` escluso `types.ts`, `mobile/tests/wallet-*.test.mjs` | Stato, formati, lettura di indirizzi, URI BIP21 e fatture RGB, limiti, prezzi, promemoria di copia |
| B4 | R | B1 | nessuno | Revisione del vault, prima che altro codice ci si appoggi |

B1, B2 e B3 partono insieme. B1 e B2 sono due agenti diversi che condividono solo l'interfaccia Kotlin `SeedSource`, scritta nella fase A.

Test richiesti:

- B1: JVM per formati ed errori, strumentali su emulatore per Keystore, sblocco, riavvio e screenshot.
- B2: fondi insufficienti, importo minimo, commissione assurda, rete sbagliata, asset sconosciuto, server che mente, connessione caduta prima e dopo l'invio, wallet già aperto, copia rovinata o vecchia.
- B3: tutti gli esempi del contratto, arrotondamenti in euro, doppio tocco su Conferma, app chiusa durante l'invio.

### Fase C: interfaccia

| ID | Ruolo | Dipende da | File | Risultato |
| --- | --- | --- | --- | --- |
| C1 | U | sosta 1 | `design/app-android/` nel checkout principale | Mockup in tema chiaro e scuro |
| C2 | U | C1 approvato, A | `mobile/src/ui/TabBar.tsx`, `mobile/src/screens/wallet/` (benvenuto, server, ripristino, saldo), `mobile/src/i18n/wallet.*.ts` | Barra Chat e Wallet, primo avvio, schermata principale |
| C3 | U | C2 | `mobile/src/screens/wallet/` (ricevi, invia, riepilogo, cronologia, dettaglio, copia, impostazioni) | Resto delle schermate |

C2 e C3 sono dello stesso agente, in fila, per mantenere uno stile unico. Lavorano sul motore finto.

Elenco dei mockup: barra con le due sezioni, benvenuto, scelta del server, avviso sulla frase, saldo, saldo vuoto, ricevi, invia, riepilogo, esito, esito da verificare, cronologia, copia da aggiornare, impostazioni.

Regole: sotto il saldo c'è sempre "Rete di prova"; ogni stato ha testo oltre al colore; italiano e inglese insieme; TalkBack; colori solo dai token.

Sosta 2: Edi approva i mockup prima di C2.

### Fase D: integrazione, prove e pubblicazione

| ID | Ruolo | Dipende da | Lavoro |
| --- | --- | --- | --- |
| D1 | coordinatore | B, C | Unisce, collega il motore vero, attiva la barra. L'app si apre sul Wallet se non c'è un computer collegato |
| D2 | Q | D1 | Estende `scripts/mobile/e2e.mjs` con il wallet e un server di prova, aggiorna `check-apk.mjs` e CI |
| D3 | R | D1 | Revisione completa: seed, riepilogo, copie, server ostile, dipendenze |
| D4 | D | D1 | `docs/mobile.md`, che oggi dice che l'app non ha un wallet, changelog, dipendenze, note di terze parti |
| D5 | coordinatore | D2, D3 | Prova sul telefono: ricezione e invio di BTC e USDT, disinstallazione, ripristino da frase e file |

D2, D3 e D4 vanno in parallelo. I difetti trovati da D3 tornano agli autori di B1 e B2.

Uscita:

- `npm run check`, `npm run test:desktop`, `npm run typecheck` e `npm test` in `mobile/`, test JVM e prova end-to-end verdi;
- nessun problema grave o medio aperto;
- frase assente da log, file dell'app e screenshot;
- aggiornamento da 1.2.0 riuscito senza perdere il collegamento a Desktop.

Sosta 3: Edi prova l'APK e decide se pubblicare la 1.3.0.

## Versione 1.4: l'agente propone, il telefono firma

Branch: `feat/mobile-wallet-agent`, dopo la 1.3.

### Regole della proposta

1. L'agente indica destinatario, importo, asset e motivo. La commissione la calcola il telefono.
2. Una proposta aperta per telefono, valida 10 minuti. Le chat Unattended non possono crearne.
3. Il telefono ricontrolla tutto e mostra chat di origine, destinatario e avviso se è nuovo. Poi chiede impronta o PIN.
4. L'esito torna alla chat: inviato, rifiutato, scaduto, fallito o da verificare.
5. Una proposta ripetuta con lo stesso identificativo non genera un secondo pagamento.
6. La notifica dice solo che c'è una proposta da controllare, senza importo o destinatario.

### Dati condivisi

La condivisione si attiva quando si collega il wallet a Desktop, con una schermata che spiega cosa esce. Desktop riceve saldi e ultimi 50 movimenti con data, asset, importo, direzione e stato. Restano sul telefono indirizzi, identificativi delle transazioni, frase e file del wallet in chiaro.

Con un modello cloud, saldo e cronologia letti dall'agente escono dal computer. La schermata lo dice e la condivisione si può spegnere.

### Aggiunte al protocollo

| Rotta o evento | Uso |
| --- | --- |
| `PUT /api/v1/wallet/state` | Saldi e movimenti condivisi |
| `GET /api/v1/wallet/proposals` | Proposte aperte, anche dopo una disconnessione |
| `POST /api/v1/wallet/proposals/:id/outcome` | Esito |
| `PUT` e `GET /api/v1/wallet/backup` | Copia già cifrata dal telefono |
| Evento `wallet.proposal` | Avvisa il telefono |

Un'app 1.3 e un Desktop 1.4 devono continuare a capirsi, e viceversa.

### Lavoro

| ID | Ruolo | Dipende da | File | Risultato |
| --- | --- | --- | --- | --- |
| E1 | P | 1.3 | `docs/mobile-protocol.md`, `tests/fixtures/mobile/` | Contratto ed esempi, riletti da R |
| E2 | P | E1 | `desktop/core/lan-*.mjs`, nuovo `desktop/core/phone-wallet.mjs`, `desktop/core/controller/device.mjs` | Rotte, archivio delle proposte, copie con permessi `0600` |
| E3 | T | E1 | Nuovo `src/phone-wallet/tools.mjs`, test | Strumenti `phone_wallet_status` e `phone_payment_propose`, con la stessa classe di permessi degli strumenti di proposta esistenti |
| E4 | T | E1 | `mobile/src/wallet/proposals.ts`, `mobile/src/core/` | Ricezione, coda degli esiti, invio dello stato e delle copie |
| E5 | U | mockup approvati | `mobile/src/screens/wallet/`, `desktop/ui/remote.js` | Proposta, consenso, stato della copia su Desktop |
| E6 | R | E2, E3, E4 | nessuno | Attacchi: istruzioni nascoste in un file, proposta modificata, ripetuta o scaduta, telefono revocato, copia vecchia |
| E7 | Q, D | E6 | `scripts/mobile/`, documenti | Prova end-to-end e guida |

E2, E3 ed E4 vanno in parallelo dopo E1. I mockup si preparano durante E1.

Desktop tiene le ultime tre copie di ogni telefono e non può aprirle. Il ripristino avverte se la copia è più vecchia dell'ultima operazione conosciuta.

Uscita: nessun percorso porta a una firma senza il tocco dell'utente sul telefono; proposta, rifiuto e perdita della rete provati con Desktop vero.

## Versione 1.5: Lightning e swap

Branch: `feat/mobile-lightning`, dopo la 1.4. È la parte più incerta: il nodo è in beta e un errore sui dati dei canali può far perdere i fondi, anche di prova.

### Controllo prima di iniziare

Prima di L0 un agente E verifica sulle fonti ufficiali di UTEXO e KaleidoSwap:

1. se l'emissione di USDT su mainnet è aperta;
2. se è uscito un nodo più recente della 0.17.0-beta.3, con quale `rgb-lib` e con quali correzioni ai due difetti;
3. quale USDT accetta KaleidoSwap e su quale rete;
4. se lo schema BFA è dichiarato stabile.

Il coordinatore porta a Edi le differenze rispetto a questo piano. L'apertura su mainnet non toglie il blocco: serve comunque la revisione esterna.

### Scelte di partenza

- Modulo separato `mobile/modules/bitcode-lightning/`, con pacchetto scaricato in versione fissa e controllo SHA-256.
- Seed e cartella separati dal wallet 1.3, custoditi nello stesso vault. L'interfaccia mostra "Wallet" e "Lightning" come due saldi.
- Un canale aperto tramite il servizio di KaleidoSwap, tra 50.000 e 1.000.000 di sat.
- Nodo attivo con l'app aperta. Durante uno swap resta attivo con una notifica fissa fino all'esito.
- Swap in quest'ordine: preventivo, avvio, controllo che i dati coincidano col preventivo, autorizzazione sul nodo, esecuzione, attesa dell'esito.
- I dati dei canali non entrano nel file di copia. Ripristinarne una versione vecchia può far perdere i fondi.
- Se i dati locali o la copia remota non sono leggibili, il nodo non si collega a nessuno e l'app spiega perché.
- Dopo una chiusura forzata il nodo può risultare ancora attivo altrove. L'app chiede "Usa il wallet su questo telefono" e non lo fa da sola, perché due telefoni attivi sullo stesso canale mettono a rischio i fondi.
- Prima di eseguire uno swap l'app ne salva l'identificativo. Se il salvataggio fallisce, lo swap non parte.
- La 1.5 resta su reti di prova finché i due difetti del nodo non sono corretti e riprovati, anche se la revisione esterna approva il resto.

### Lavoro

| ID | Ruolo | Dipende da | Risultato |
| --- | --- | --- | --- |
| L0 | K | P0.5, 1.4 | Prova completa sul telefono: canale, swap nei due versi, app chiusa a metà, telefono riavviato, chiusura del canale. 30 chiusure forzate per telefono: canale aperto, ricezione, invio, copia e swap. Verifica dei due difetti sul pacchetto Kotlin. Confronto tra le strade per il recupero dei canali |
| L1 | coordinatore | sosta su L0 | Contratto `LightningEngine` e `SwapSession`, esempi, motore finto |
| L2 | K | L1 | Modulo del nodo: avvio, arresto, canali, dati, servizio in primo piano |
| L3 | T | L1 | Client di KaleidoSwap e macchina a stati dello swap, con ripresa dopo un riavvio |
| L4 | U | L1, mockup approvati | Attivazione, saldo Lightning, canale, preventivo, swap, esiti |
| L5 | R | L2, L3 | Revisione: preventivo cambiato, servizio ostile, stato vecchio, doppia esecuzione, fondi bloccati |
| L6 | Q, D | L5 | Prove ripetute, consumo in un'ora, guida ai rischi |

L2, L3 e L4 vanno in parallelo. L0 si può anticipare durante la 1.4 se il telefono è libero.

L0 è positiva con 10 swap riusciti per verso, nessun fondo perso e saldo uguale a quello della controparte dopo ogni interruzione. Un wallet bloccato conta come prova fallita. In caso contrario Edi sceglie tra aspettare una correzione, rimandare e far eseguire lo swap al nodo Desktop.

Se i difetti si ripetono, il coordinatore prepara una segnalazione per UTEXO con i passi per riprodurli. La pubblica solo dopo l'ok di Edi.

Per recuperare i canali dopo la perdita del telefono serve un archivio remoto aggiornato a ogni operazione. Il nodo supporta VSS. L0 confronta un server VSS su Desktop con quello di UTEXO e porta la scelta a Edi. Senza una soluzione provata, l'app dichiara che perdere il telefono significa perdere i fondi nel canale.

Uno swap chiesto dall'agente segue le regole delle proposte 1.4, con il preventivo calcolato dal telefono. Entra nella 1.5 solo se L5 non lascia problemi aperti.

## Rischi

| Rischio | Quando si scopre | Risposta |
| --- | --- | --- |
| Versioni RGB incompatibili tra telefono, nodo e servizio | P0.3 | Fissare una combinazione provata e scriverla nella documentazione |
| Le librerie in beta cambiano formato dei dati | A ogni aggiornamento | Versioni esatte, copia obbligatoria prima dell'aggiornamento, prova di migrazione |
| Saldo errato o wallet bloccato dopo una chiusura improvvisa | L0 | Solo reti di prova, segnalazione a UTEXO, confronto del saldo con la controparte |
| L'USDT di prova cambia identificativo | P0.3 e durante l'uso | Leggerlo dal servizio e tenere separato il vecchio saldo |
| Si confondono USDT diversi con lo stesso nome | P0.3 e B3 | Saldi separati per identificativo, provenienza visibile, nessuna somma tra asset diversi |
| Le due librerie native non convivono | P0.5 | Valutare un solo motore per la 1.5 |
| APK troppo pesante | P0.2 e P0.5 | Solo `arm64-v8a`; decidere con Edi se separare Lightning |
| Servizio di prova spento | Durante le prove | Motore finto per i test, prove dal vivo separate dalla CI |
| Android ferma il nodo in background | L0 | Swap solo con app aperta o notifica fissa |

## Primo passo

Avviare P0.1. Per P0.2 serve il telefono di Edi collegato via USB con il debug attivo.
