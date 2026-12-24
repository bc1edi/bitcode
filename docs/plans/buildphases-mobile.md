# BuildPhases: app Android di bitcode con Expo

Aggiornato al 23/12/2026. Base: `main` a `34111b1` (bitcode 1.1.0). Stato: piano approvato, Fase M0 da avviare.

## Obiettivo

Un'app Android che comanda bitcode Desktop dalla rete di casa: leggere le chat, scrivere, seguire la risposta mentre arriva, fermare l'agente e ricevere una notifica quando ha finito o aspetta una conferma. Modelli, file, wallet e nodo restano sul computer.

L'app è scritta con Expo e TypeScript, così la parte comune servirà anche per iPhone. Il codice è nuovo: da OpenBot si prendono solo idee, perché la sua licenza (PolyForm Noncommercial) non è compatibile con la MIT di bitcode.

Restano fuori da questo piano, e hanno una fase propria in fondo: approvazioni dal telefono, uso fuori casa, iPhone. I pagamenti si confermano solo sul computer in tutte le fasi.

## Cosa c'è già e cosa manca

| Area | Oggi | Da fare |
| --- | --- | --- |
| Server | `desktop/core/lan.mjs`: HTTPS con certificato autofirmato, solo su un indirizzo IPv4 privato | Accesso per dispositivo accanto alla password |
| Accesso | Una password e un cookie di 12 ore, uguali per tutti | QR monouso, una chiave per telefono, revoca singola |
| Tempo reale | La pagina web rilegge la chat ogni 4 secondi | Flusso di eventi. Esistono già nel controller (`subscribe`) e `attach.mjs` li usa per la CLI |
| Permessi | `REMOTE_METHODS` contiene solo `chat.submit`; i comandi con `/` sono rifiutati | Una lista separata per i telefoni, con nuova chat e stop |
| Interfaccia Desktop | `desktop/ui/remote.js` | QR, elenco dei telefoni, revoca |
| App | Nessuna | `mobile/` |

Due comportamenti attuali contano per la sicurezza. In modalità `assisted` le modifiche ai file partono senza conferma, quindi chi scrive dal telefono può già far cambiare file. Inoltre l'accesso LAN di oggi permette di scrivere anche in una chat `unattended` creata sul computer. I telefoni non potranno farlo.

## Scelte tecniche

| Tema | Scelta | Motivo |
| --- | --- | --- |
| Trasporto | HTTPS per i comandi, Server-Sent Events per gli aggiornamenti | Il server Node li gestisce senza nuove dipendenze |
| Identità del computer | Impronta SHA-256 del certificato, letta dal QR | Il telefono rifiuta qualsiasi altro certificato, anche se l'indirizzo è lo stesso |
| Identità del telefono | Chiave P-256 creata in Android Keystore; Desktop conserva solo quella pubblica | Chi copia i file di Desktop non ottiene un accesso |
| Sessione | Sfida firmata dal telefono, poi token breve tenuto in memoria | Dopo una revoca il telefono non può riaprirla |
| Codice nativo | Un solo modulo Expo locale in Kotlin, `mobile/modules/bitcode-link` | Certificato, chiave e collegamento in background richiedono codice Android; il resto è TypeScript |
| Notifiche | Servizio in primo piano di tipo `remoteMessaging`, con notifica fissa | Nessun passaggio da Google. Funziona finché il telefono raggiunge il computer |
| Versioni | Expo SDK 58, Android 7 o successivo, Node 22.13 o successivo | Requisiti di Expo 58; sul PC ci sono già Node 24, JDK 17 e Android SDK 36 e 37 |

La Fase M0 mette alla prova la parte nativa prima di costruirci sopra. Se il modulo non regge, si cambia strada lì.

## Squadra

Il coordinatore è la sessione principale di Claude Code. Assegna il lavoro, unisce i branch, esegue i controlli completi e parla con Edi. I subagent hanno un compito, un elenco di file e un modello adeguato al rischio.

| Competenza | Tipo di agente | Modello | Isolamento | Compiti |
| --- | --- | --- | --- | --- |
| Sicurezza e protocollo | `general-purpose` | `opus` | worktree | Accesso dei dispositivi, permessi, modulo Kotlin |
| Sviluppo Desktop | `general-purpose` | `sonnet` | worktree | Eventi, comandi, collegamento con `main.mjs` |
| Sviluppo Expo | `general-purpose` | `sonnet` | worktree | Client, stato, cache, navigazione |
| Interfaccia | `ui-expert` | `opus` | worktree | Pagina dei dispositivi su Desktop, schermate dell'app |
| Test e build | `general-purpose` | `sonnet` | worktree | Server finto, test, CI, APK |
| Ricognizione | `Explore` | `haiku` | sola lettura | Mappe del codice, inventari di stringhe e asset |
| Revisione di sicurezza | `general-purpose` | `opus` | sola lettura per istruzione | Rilegge il lavoro altrui e non corregge |
| Documentazione | `general-purpose` | `haiku` | worktree | Guida, README, changelog, con la skill `humanizer` |

Regole di lavoro:

1. Chi scrive codice lavora nel proprio worktree. Due agenti della stessa wave non hanno file in comune: gli elenchi sotto sono vincolanti.
2. Il contratto di M0 è congelato durante le wave A e B. Se un agente scopre che è sbagliato si ferma e lo riferisce. Solo il coordinatore lo cambia, e avvisa gli altri.
3. Chi ha scritto una parte di sicurezza non può essere anche il suo revisore.
4. Ogni agente consegna: branch, file toccati, comandi eseguiti con il loro esito, dubbi aperti. Il coordinatore ripete i test prima di unire.
5. Al massimo tre agenti scrivono insieme. Una sola build Gradle e un solo emulatore alla volta, con `TMPDIR` su disco perché `/tmp` ha una quota.
6. Prove e test usano un `BITCODE_HOME` separato. Nessun agente legge chiavi, seed o la cartella `~/.bitcode` di Edi.
7. Nessun agente fa push, apre PR, unisce o pubblica. Lo fa il coordinatore, dopo l'ok di Edi.
8. Nel codice e nelle descrizioni degli strumenti non si scrive come il modello deve ragionare.

Ogni incarico contiene queste voci: obiettivo, file che può modificare, file che può solo leggere, contratto da rispettare, test richiesti, cosa non deve fare, formato della consegna.

## Ordine del lavoro

```mermaid
flowchart LR
    M0["M0: contratto e prova nativa"] --> G0{"Ok di Edi"}
    G0 --> A["Wave A: Desktop"]
    G0 --> B["Wave B: app con server finto"]
    A --> C["Wave C: integrazione e prove"]
    B --> C
    C --> D["Wave D: APK e documentazione"]
    D --> G1{"Ok di Edi: pubblicazione"}
    G1 --> E["Dopo: approvazioni, VPN, iPhone"]
```

A e B possono procedere insieme perché condividono solo il contratto e i suoi esempi. Con il limite di tre agenti che scrivono, si parte da A1, B1 e B2; gli altri entrano quando si libera un posto.

## Fase M0: contratto e prova nativa

Branch: `feat/mobile-contract`. Serve a eliminare i dubbi più grandi prima di dividere il lavoro.

| Agente | Competenza | Modello | File |
| --- | --- | --- | --- |
| M0.1 | Ricognizione | `haiku` | Sola lettura: eventi del controller, dati di `session.open` e `run`, campi che non devono uscire dal computer |
| M0.2 | Sicurezza e protocollo | `opus` | `docs/mobile-protocol.md`, `tests/fixtures/mobile/` |
| M0.3 | Sicurezza e protocollo (Android) | `opus` | Progetto di prova in `.sats-build/`, mai nel repository |

### Contratto

M0.2 parte dalla mappa di M0.1 e scrive il protocollo versione 1. Punto di partenza:

| Rotta | Accesso | Uso |
| --- | --- | --- |
| `POST /api/v1/pair` | Codice del QR | Registra nome e chiave pubblica del telefono |
| `POST /api/v1/challenge` | Nessuno, con limite di tentativi | Restituisce una sfida monouso |
| `POST /api/v1/session` | Sfida firmata | Restituisce il token breve |
| `GET /api/v1/projects` | Token | Id e nome dei progetti, senza percorsi |
| `GET /api/v1/chats` | Token | Elenco delle chat |
| `POST /api/v1/chats` | Token | Nuova chat in un progetto esistente |
| `GET /api/v1/chats/:id` | Token | Messaggi, stato e numero di richieste in attesa |
| `POST /api/v1/chats/:id/messages` | Token | Invia un messaggio |
| `POST /api/v1/runs/:id/cancel` | Token | Ferma l'agente |
| `GET /api/v1/events` | Token | Flusso degli aggiornamenti |

Regole da fissare nel documento:

- Il QR contiene versione, indirizzi, porta, impronta del certificato e un codice casuale di almeno 128 bit. Dura cinque minuti, vale una volta e viene annullato quando si chiude la finestra.
- Dopo la scansione, Desktop mostra il nome del telefono e chiede conferma prima di registrarlo.
- La firma copre versione del protocollo, id del dispositivo, impronta del certificato, sfida e scadenza. Così una firma non è riutilizzabile altrove.
- Il codice e il token non compaiono mai in URL o log.
- Ogni messaggio inviato ha un id creato dal telefono. Se la rete cade e il telefono riprova, il computer non lo esegue due volte.
- Gli eventi hanno un numero progressivo. Se il telefono ne perde qualcuno, il server chiede di rileggere la chat.
- Gli eventi passano da un elenco di campi ammessi. Per le richieste in attesa escono solo numero e tipo: niente `digest`, comandi o importi.
- Le risposte indicano le versioni supportate. Un'app troppo vecchia mostra "Aggiorna l'app".

Gli esempi JSON in `tests/fixtures/mobile/` sono la fonte comune: li usano i test di Desktop, il server finto e i test dell'app.

### Prova nativa

M0.3 crea un'app Expo minima con un modulo Kotlin e verifica sull'emulatore:

1. build locale di un APK installabile, senza account Expo;
2. connessione HTTPS a un server con certificato autofirmato e impronta corretta, e rifiuto con impronta diversa;
3. lettura di un flusso di eventi per almeno 30 minuti;
4. firma con chiave P-256 in Android Keystore, verificata da Node;
5. flusso ancora attivo con schermo spento e app in background.

Uscita da M0:

- Contratto ed esempi completi, riletti da un agente di revisione che non li ha scritti.
- Cinque prove con esito e log. Se la 2, la 4 o la 5 falliscono, il coordinatore porta a Edi le alternative.
- Ok di Edi sul contratto.

## Wave A: Desktop

Branch di integrazione: `feat/mobile-desktop-link`.

| Agente | Competenza | Modello | File che può modificare |
| --- | --- | --- | --- |
| A1 | Sicurezza e protocollo | `opus` | `desktop/core/lan.mjs`, nuovo `desktop/core/lan-devices.mjs` |
| A2 | Sviluppo Desktop | `sonnet` | Nuovi `desktop/core/lan-api.mjs` e `desktop/core/lan-events.mjs`, `desktop/core/controller.mjs`, `constants.mjs`, `runs.mjs`, `sessions.mjs`, `projects.mjs` e `models.mjs` in `desktop/core/controller/`, `desktop/main.mjs`, `desktop/ui/composer.js` e `desktop/ui/workbench.js` per il nome delle chat, `desktop/tests/controller*.test.mjs` |
| A3 | Interfaccia | `opus` | `desktop/ui/remote.js`, `desktop/ui/i18n.js`, `desktop/ui/styles.css` |
| A4 | Test e build | `sonnet` | `desktop/tests/lan*.test.mjs` |
| A5 | Revisione di sicurezza | `opus` | Nessuno |

A1 e A2 lavorano insieme sul contratto, poi arrivano A3 e A4. A5 comincia quando gli altri sono stati uniti.

Attività:

1. A1 realizza collegamento, sfida, token, elenco e revoca. Le chiavi pubbliche stanno in un file leggibile solo dal proprietario (`0600`). La revoca chiude subito anche il flusso aperto. Il limite dei tentativi vale per collegamento e sfida.
2. A1 permette al server di partire con almeno un telefono collegato o con un codice QR attivo, anche se non c'è una password. La pagina web con password continua a funzionare come oggi.
3. A2 aggiunge l'origine `device` al controller con una lista propria: elenco e lettura delle chat, nuova chat, invio, stop. Ogni metodo non elencato è rifiutato, comprese le chiamate a `approval.*`, `finance.*`, `settings.*` e i comandi con `/`.
4. A2 impone le regole sulle chat: dal telefono si crea solo in `manual` o `assisted`, e una chat `unattended` si legge ma non accetta messaggi.
5. A2 porta gli eventi sul flusso SSE con campi filtrati, segnale periodico, limite di connessioni e limite di memoria per i telefoni lenti.
6. A3 aggiunge alla pagina Remoto il QR con conto alla rovescia, la conferma del nuovo telefono, l'elenco con ultimo accesso e il pulsante per revocare. Italiano e inglese, tema chiaro e scuro.
7. A4 copre: codice scaduto o già usato, firma sbagliata, sfida ripetuta, impronta diversa, revoca durante il flusso, messaggio duplicato, evento perso, metodi vietati, campi che non devono uscire.
8. A5 prova ad aggirare i permessi e consegna i problemi in ordine di gravità.

Per generare il QR serve una libreria piccola oppure codice proprio. A3 propone la scelta al coordinatore, che la motiva nella PR.

Uscita dalla wave A:

- `npm run check`, `npm run test:desktop`, `npm run build:desktop` e `npm run test:package` verdi.
- Nessun file in `desktop/core/` sopra le 600 righe, come già richiede `tests/lint.test.mjs`.
- Nessun problema grave o medio aperto nella revisione di A5.
- Pagina dei dispositivi controllata su schermo nei due temi e nelle due lingue.

## Wave B: app con server finto

Branch di integrazione: `feat/mobile-app`. L'app si sviluppa contro il server finto, quindi non aspetta la wave A.

| Agente | Competenza | Modello | File che può modificare |
| --- | --- | --- | --- |
| B1 | Sicurezza e protocollo (Android) | `opus` | `mobile/modules/bitcode-link/` |
| B2 | Sviluppo Expo | `sonnet` | Configurazione di `mobile/`, `mobile/src/core/`, `mobile/src/app/` |
| B3 | Interfaccia | `opus` | `mobile/src/ui/`, `mobile/src/screens/`, `mobile/src/i18n/`, `mobile/assets/` |
| B4 | Test e build | `sonnet` | `scripts/mobile/`, `mobile/tests/`, `.github/workflows/mobile.yml`, `.npmignore`, `scripts/version.mjs` e il suo test |

Il coordinatore crea prima lo scheletro di `mobile/` e blocca le versioni delle dipendenze. Da lì in poi solo B2 modifica `mobile/package.json`; gli altri chiedono.

Attività:

1. B1 trasforma la prova di M0 in modulo stabile: richieste con impronta verificata, flusso di eventi, chiave in Keystore, servizio in primo piano, notifiche. L'interfaccia TypeScript è piccola e non dipende da Android, così su iPhone si potrà rifare in Swift.
2. B2 scrive il client del protocollo, lo stato delle chat, la riconnessione con attese crescenti, la coda dei messaggi scritti offline e la rilettura dopo eventi persi.
3. B2 salva solo l'elenco delle chat e gli ultimi messaggi, cifrati, e li cancella quando il telefono viene scollegato. Il backup automatico di Android resta disattivato.
4. B3 disegna le schermate con i colori di `brand/tokens/tokens.json` e i Sats già pronti in `assets/sats/`: benvenuto, scansione, elenco chat, chat, nuova chat, impostazioni, blocco.
5. B3 cura gli stati meno comodi: computer spento, rete diversa, telefono revocato, app da aggiornare, elenco vuoto, testo molto lungo, carattere grande, TalkBack.
6. B2 e B3 aggiungono il blocco con impronta o PIN del telefono all'apertura e dopo qualche minuto in background. L'anteprima nelle app recenti è coperta.
7. B4 scrive il server finto a partire dagli esempi di M0, con errori e ritardi simulabili, e la CI che esegue controllo dei tipi, test e build di prova.
8. B4 aggiunge `mobile/` a `.npmignore`, perché oggi finirebbe nel pacchetto npm della CLI, e fa controllare a `scripts/version.mjs` anche la versione dell'app.

Le notifiche dicono solo "Risposta pronta" o "Serve la tua conferma sul computer". Il testo della chat non compare nella schermata di blocco.

Uscita dalla wave B:

- Tipi e test dell'app verdi, APK di prova costruito in locale e in CI.
- Percorso completo contro il server finto sull'emulatore: collegamento, lettura, invio, stop, riconnessione, revoca.
- Schermate guardate una per una nei due temi e nelle due lingue.
- `npm run test:package` conferma che `mobile/` non entra nel pacchetto della CLI.
- Elenco delle dipendenze con licenza e motivo.

## Wave C: integrazione e prove

Branch: `feat/mobile-integration`, dopo le wave A e B.

| Agente | Competenza | Modello | Compito |
| --- | --- | --- | --- |
| C1 | Test e build | `sonnet` | Prova completa automatica: Desktop vero con `BITCODE_HOME` di prova ed emulatore |
| C2 | Revisione di sicurezza | `opus` | Rilettura di telefono, rete e computer insieme |
| C3 | Interfaccia | `opus` | Revisione visiva e di accessibilità sulle schermate reali |

Il coordinatore unisce i due branch, corregge le differenze dal contratto e assegna i problemi trovati a chi ha scritto quella parte. C2 e C3 ricontrollano le correzioni.

Prove sul telefono di Edi, collegato via USB:

1. collegamento con QR e una conversazione vera con il modello locale;
2. un'ora con schermo spento, poi arrivo della notifica;
3. Wi-Fi spento e riacceso, computer sospeso e ripreso;
4. indirizzo IP del computer cambiato;
5. revoca dal computer mentre l'app è aperta;
6. consumo di batteria in una giornata d'uso.

Uscita dalla wave C:

- Prova automatica verde per tre volte di seguito.
- Prove sul telefono annotate con modello, versione di Android ed esito.
- Nessun problema grave o medio aperto.

## Wave D: APK e documentazione

Branch: `release/mobile`.

| Agente | Competenza | Modello | File |
| --- | --- | --- | --- |
| D1 | Test e build | `sonnet` | Build di rilascio, controllo di firma e permessi, checksum |
| D2 | Documentazione | `haiku` | `docs/mobile.md`, `README.md`, `README.it.md`, `CHANGELOG.md` |
| D3 | Revisione di sicurezza | `opus` | Controllo finale in sola lettura dell'APK che verrà pubblicato |

Attività:

1. Edi crea la chiave di firma sul proprio PC e ne conserva due copie. La password la digita Edi: nessun agente la vede e la chiave non entra nel repository né in CI. Se la chiave va persa, chi ha già l'app non può più aggiornarla.
2. D1 prepara lo script che costruisce l'APK. La firma la lancia Edi con un comando pronto.
3. D1 verifica che nell'APK non ci siano indirizzi di prova, chiavi, traffico in chiaro ammesso o permessi in più rispetto a quelli previsti: rete, fotocamera per il QR, notifiche, servizio in primo piano, biometria.
4. D2 scrive la guida: installazione dell'APK, collegamento, limiti, cosa fare se il telefono viene perso.
5. Il coordinatore prepara la bozza della release e si ferma.

Il job di pubblicazione in `.github/workflows/node-release.yml` è ancora fisso su `v0.3.0`: non va usato per questa release finché non viene sistemato in una PR separata.

Uscita dalla wave D: APK firmato e installato sul telefono di Edi, checksum corretti, guida provata seguendola da capo, ok di Edi alla pubblicazione.

## Dopo la prima versione

Ogni voce avrà un piano proprio.

1. Approvazioni di file e comandi dal telefono, con impronta a ogni conferma e firma legata al `digest` della richiesta. Il telefono deve ricevere la richiesta completa prima di mostrare "Consenti". Le richieste di tipo `payment` sono rifiutate dal server.
2. Uso fuori casa con VPN. Oggi il server accetta solo le reti `10.x`, `172.16-31.x` e `192.168.x`, quindi gli indirizzi di Tailscale (`100.64.0.0/10`) vanno aggiunti come scelta esplicita.
3. iPhone: riscrittura del modulo nativo in Swift e nuova soluzione per le notifiche, perché iOS non permette un collegamento sempre attivo. Servono un Mac o un servizio di build e un account sviluppatore Apple.

## Rischi

| Rischio | Quando si scopre | Risposta |
| --- | --- | --- |
| Android o il produttore chiude il servizio in background. Lo Xiaomi 17 è un buon banco di prova, perché HyperOS può limitare le app in background | M0 e prove sul telefono | Guida per avvio automatico e batteria; all'apertura l'app si riallinea sempre |
| Il firewall del computer blocca la porta | Wave C | Messaggio chiaro con la porta da aprire; bitcode non modifica il firewall |
| L'indirizzo del computer cambia | Wave C | Il telefono prova gli indirizzi conosciuti e verifica l'impronta; altrimenti nuovo QR |
| Il certificato scade o viene rigenerato (oggi dura 825 giorni) | Test di A4 | Avviso su Desktop e nuovo collegamento con QR |
| Telefono perso | Sempre | Revoca dal computer, blocco dell'app, chiave non esportabile |
| Un aggiornamento di Expo rompe il modulo nativo | CI | Versioni bloccate, aggiornamenti in PR dedicate |

## Punti in cui serve Edi

1. Ok al contratto alla fine di M0. Edi ha chiesto il 23/12/2026 di proseguire fino alla fine delle fasi senza fermarsi qui.
2. Ok a ogni push, PR e merge.
3. Telefono collegato via USB per la wave C.
4. Creazione e custodia della chiave di firma.
5. Ok alla pubblicazione.

Decisioni di Edi del 23/12/2026:

- L'app segue il numero di versione di bitcode.
- L'app esce prima degli strumenti MCP nella chat Desktop, che erano previsti per la 1.2.
- Le prove si fanno sullo Xiaomi 17 di Edi. La versione di Android e di HyperOS si legge dal telefono quando viene collegato.

## Prompt di avvio

```text
Esegui la Fase M0 di docs/plans/buildphases-mobile.md come coordinatore. Usa i subagent
indicati, con i loro modelli, file e isolamento. Lavora su feat/mobile-contract partendo da
origin/main. Fermati al gate di M0 e mostrami contratto, esito delle cinque prove native e
domande aperte. Non fare push e non aprire PR senza il mio ok.
```

Per le fasi successive basta sostituire il nome della fase e il branch.

## Stato

| Fase | Stato | Prove |
| --- | --- | --- |
| M0: contratto e prova nativa | Finita il 23/12/2026 | Due revisioni del contratto, `tests/mobile-protocol.test.mjs` 13 su 13. Cinque prove native passate sull'emulatore API 37: APK locale, impronta, flusso di 32 minuti senza perdite, firma verificata da Node, flusso attivo in Doze |
| Wave A: Desktop | Finita il 24/12/2026, revisione di sicurezza chiusa | `npm run check` verde, `npm run test:desktop` 188 su 188, pagina vista in Electron nei due temi e nelle due lingue |
| Wave B: app | Finita il 24/12/2026 | 121 test dell'app, 54 test del modulo Android, APK costruito in locale. La CI su GitHub non è ancora stata eseguita |
| Wave C: integrazione | Emulatore finito, manca il telefono | `scripts/mobile/e2e.mjs` 13 passi su 13 per tre volte di seguito, con Desktop vero. Revisioni di sicurezza, visiva e TalkBack chiuse. Le sei prove sullo Xiaomi 17 sono da fare |
| Wave D: APK e documentazione | APK candidato pronto, non firmato | Guida in `docs/mobile.md`, comandi di firma in `mobile/README.md`. Mancano la chiave di Edi, la scelta della versione e la pubblicazione |
