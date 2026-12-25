# Build phase: dal design alla schermata

Aggiornato al 25/12/2026. Stato: in corso. Branch: `feat/mobile-chat-sat`, che parte da `feat/mobile-chat-list-design`. Riguarda `mobile/`, con una piccola aggiunta al protocollo in S1.

## Obiettivo

Portare nell'app le schermate dei mockup con un ciclo breve e ripetibile: un mockup, una schermata, un commit, una verifica. La direzione viene dai mockup di bitcode e dall'analisi di OpenBot Mobile, fatta sulla schermata iniziale della versione 1.4.19 e sul codice della 1.4.18.

Da OpenBot si prendono solo idee. La sua licenza (PolyForm Noncommercial) non è compatibile con la MIT di bitcode, quindi codice, immagini, testi e valori delle animazioni si scrivono da zero.

## Cosa cambia dopo l'analisi

| Idea | In bitcode | Fase |
| --- | --- | --- |
| Una faccia enorme, una frase, un'azione principale | Script in feltro occupa la parte alta da bordo a bordo | S2 |
| Il personaggio accompagna il collegamento | Script si riduce a una fascia, guarda in basso, è contento alla fine | S2 |
| Chi ha bisogno dell'utente viene prima | Gruppo "Ti aspetta" in cima alla lista | S3 |
| Ricerca vicino al pollice | Campo in basso, accanto a "Nuova chat" | S3 |
| Stato della rete in una riga | "Copia salvata" e "Riprova" sotto la barra, senza coprire le chat | S3 |
| Barra di scrittura che cresce al tocco | Una riga a riposo, più spazio mentre si scrive | S4 |

Restano fuori sfondi animati, vetro sfocato, temi personalizzati e menu laterale. Approvazioni e pagamenti si fanno solo sul computer: nessuna schermata ha un pulsante per approvare o pagare.

## Mockup

Edi ha approvato tutti i mockup il 25/12/2026.

| Schermata | Mockup | Commit |
| --- | --- | --- |
| Benvenuto e scansione | `05-benvenuto`, `05c-scansione` | `6a274e2` |
| Confronto del numero, fine, codice scaduto | `05b-confronta-numero`, `05d-collegato`, `05e-scaduto` | `731bea6` |
| Lista, ricerca, computer non raggiungibile | `01b-ti-aspetta`, `01c-cerca`, `01d-non-raggiungibile` | `05c5d30`, `e5bff47`, `711d9e7` |
| Chat e conferma richiesta | `02-chat`, `02b-conferma` | `69f51b5`, `fdbf561` |
| Nuova chat | `03-nuova-chat` | `47892ce`, `3142497` |
| Impostazioni | `04-impostazioni` | `11789d1` |

Differenze volute: chi lavora ha un punto arancione al posto dell'anello che gira, e restano l'ingranaggio, la freccia per tornare indietro e il logo completo dell'app.

## Regole del ciclo

1. Ogni mockup è un HTML con `app.css`, 412×892. `node render.mjs <index.mjs di Playwright>` produce il PNG 1236×2676. La cartella `design/app-android/` è esclusa da Git: esiste solo sul computer di Edi, nel checkout principale.
2. Edi approva il mockup prima che si scriva il codice della schermata.
3. Le schermate leggono solo `src/ui/tokens.ts` e `src/ui/themes.ts`. `tests/ui-screens.test.mjs` fallisce se un file in `src/screens/` contiene un colore scritto a mano.
4. Le immagini stanno in `mobile/assets/`, in WebP. Quelle di una schermata pesano al massimo 300 KB in tutto.
5. I testi nuovi entrano insieme in `it.ts` e `en.ts`.
6. Un commit contiene una schermata o un componente, e passa `npm run typecheck` e `npm test` in `mobile/`.
7. Un solo emulatore e una sola build Gradle alla volta.

## S1: il Sat di ogni chat

Serve prima della lista, e tocca Desktop.

1. Sostituire in `Chats.tsx` il Sat scelto dallo stato con il simbolo di bitcode.
2. Aggiungere al protocollo il campo facoltativo `sat` della chat: `node`, `script`, `hash`, `merkle` o `null` per l'agente generale. Desktop lo conosce già come `satId`. È un campo di risposta in più, quindi resta la versione 1.
3. Aggiornare insieme `docs/mobile-protocol.md`, le fixture in `tests/fixtures/mobile/`, `desktop/core/controller/device.mjs`, `parseChat` nell'app e il server finto.
4. Quando il Sat cambia, Desktop invia `chat.updated`.

Chiusura: un valore assente o sconosciuto mostra il simbolo di bitcode. Un'app nuova funziona con un Desktop senza il campo, e viceversa. I test di `desktop/` e `mobile/` passano.

## S2: benvenuto e collegamento

1. Preparare le immagini di Script: feltro senza occhi e occhi separati, con lo sfondo trasparente. La sorgente è la scena in `bitcode-world-3d`. Il feltro resta quello corto da pallina da tennis.
2. Creare `src/ui/SatStage.tsx`, con tre forme (piena, alta, fascia) e quattro espressioni (a riposo, guarda in basso, contento, preoccupato).
3. Benvenuto: forma alta, titolo, testo, "Inquadra il codice QR" e la voce apribile "Dove trovo il codice?", che contiene le istruzioni e la nota sulla stessa rete. Gli avvisi di telefono scollegato e di cancellazione incompleta restano, sotto la faccia.
4. Scansione: la fascia sta in alto e guarda verso la fotocamera.
5. Confronto del numero: fascia, sei cifre grandi, tempo rimasto, annulla.
6. Fine: Script contento per meno di un secondo, poi la lista. Codice scaduto o rifiutato: Script preoccupato, con l'azione per riprovare.

Il passaggio tra le forme dura al massimo 400 ms e muove solo posizione, scala e opacità. Con le animazioni ridotte cambia l'opacità e basta. TalkBack salta la faccia: titolo e testo dicono già tutto.

Chiusura: il collegamento riesce con `scripts/mobile/e2e.mjs`, il feltro arriva ai bordi su 360×640 e su un telefono alto, e con il testo al 200% il pulsante principale resta raggiungibile.

## S3: lista delle chat

1. Gruppo "Ti aspetta" prima di "Oggi", con le chat in `awaiting_approval`. Una chat compare in un solo gruppo. Senza chat in attesa il gruppo non c'è.
2. L'ordine non cambia mentre il dito è sulla lista o la lista scorre. Stato e ora si aggiornano comunque.
3. Icona del Sat da S1, stato "Collegato" nella barra, chat finite più basse di quelle attive.
4. Ricerca per nome della chat e del progetto, senza maiuscole e accenti, sulle 100 chat che il telefono ha già. Se l'elenco è troncato, la ricerca lo dice.
5. Computer non raggiungibile: una riga sotto la barra con l'età della copia e "Riprova". Certificato cambiato e app troppo vecchia tengono l'avviso grande, perché chiedono una scelta.

Chiusura: test per gruppi, ordine e ricerca. La lista resta leggibile senza rete, e `e2e.mjs` passa.

## S4: chat

1. Barra in alto con Sat, nome, progetto e modalità.
2. Conferma richiesta: riquadro sopra la barra di scrittura con "Serve la tua conferma sul computer" e il solo pulsante "Ferma".
3. Barra di scrittura di una riga a riposo, fino a cinque mentre si scrive. La modalità è solo da leggere: il telefono non può cambiarla in una chat esistente.
4. Codice, tabelle ed elenchi con gli stili di Desktop, compreso l'accento sui punti elenco.

L'elenco dei passaggi ("Letto contatti.html") non è in questa fase. Il protocollo esclude i nomi degli strumenti, e i nomi dei file possono dire troppo. Mentre bitcode lavora si vede solo lo stato.

Chiusura: apertura in fondo a una chat da 200 messaggi lunghi, punto di lettura fermo durante una risposta, bozza conservata, campo e "Ferma" visibili con tastiera aperta a 360×640 e testo al 200%.

## S5: nuova chat e impostazioni

1. Nuova chat: campo di testo subito visibile, sotto progetto e modalità. "Invia" crea la chat e manda il primo messaggio.
2. Se la chat nasce ma il messaggio non parte, l'app apre la chat con il testo nella bozza. Riprovare non crea una seconda chat.
3. In modalità Assistita resta scritto che i file si modificano senza conferma.
4. Impostazioni in riquadri con icone: Computer, Aspetto, Notifiche, Sicurezza. "Scollega il telefono" è l'ultima voce.

La scelta del Sat per una chat nuova è fuori. Desktop rifiuta i campi che non conosce, quindi serve prima un modo per sapere se li accetta.

Chiusura: test per invio riuscito, chat creata con messaggio fallito ed esito sconosciuto.

## S6: verifica

1. Rivedere ogni schermata in chiaro e scuro, italiano e inglese, a 360×640 e 412×892, con testo al 100% e al 200%.
2. Ripetere con TalkBack benvenuto, lista, chat e collegamento.
3. Ripassare il blocco dell'app: le schermate nuove non mostrano chat prima dello sblocco.
4. Eseguire `npm run check`, `npm run test:desktop`, i test di `mobile/` e tre giri di `e2e.mjs`.
5. Costruire l'APK arm64, controllarlo con `check-apk` e provarlo sullo Xiaomi 17T Pro di Edi.

Il confronto con il mockup è manuale: `adb exec-out screencap -p` accanto al PNG. Gli screenshot dal telefono di Edi si fanno solo con bitcode in primo piano, perché una notifica può finire nell'immagine.

## S7: scelta di Sat e modello

Edi l'ha chiesta il 25/12/2026, dopo aver provato l'app: scegliere chi risponde e con quale modello, in una chat, in una nuova chat e nelle impostazioni.

1. Desktop: elenco dei modelli pronti, scelta di una chat, regole del protocollo.
2. App: foglio "Questa chat" dal nome della chat, scelta in "Nuova chat", gruppo "Nuove chat" nelle impostazioni.
3. Prova end to end con cambio di Sat e modello.

## Ordine

S1 e S2 possono andare in parallelo: non hanno file in comune, tranne i testi. S3 viene dopo S1. S4 e S5 vengono dopo S3, perché ne riusano barra, righe e riquadri. S6 chiude.

Chi rivede l'aspetto non è chi ha scritto la schermata. Push, PR e pubblicazione aspettano l'ok di Edi.

## Criteri di accettazione

- `npm run typecheck` e `npm test` senza errori a ogni commit.
- Ogni schermata cambiata ha uno screenshot dell'emulatore accanto al PNG approvato.
- Le differenze volute sono nel messaggio del commit.
- Nessuna schermata mostra un dato che il telefono non riceve.

## Decisioni di Edi

| Domanda | Risposta del 25/12/2026 |
| --- | --- |
| Script sempre, o un Sat diverso a ogni apertura? | Script sempre |
| Aggiungere `sat` al protocollo? | Sì. Durante una risposta è il Sat che sta lavorando, altrimenti quello scelto nella chat |
| Modelli in cloud dal telefono? | Solo se la chiave è già salvata sul computer |
| Mostrare i passaggi dell'agente? | Ancora da decidere. Proposta: più avanti, con una revisione di sicurezza e solo il tipo di passaggio, senza nomi di file |

## Stato

| Fase | Stato |
| --- | --- |
| S1 | Finita: `f5167ec`, `7c91cf3`, `649b973`, `e29c15c`, `e42a3de` |
| S2 | Finita: `332cf0b`, `b9e9cf9`, `6a274e2`, `731bea6` |
| S3 | Finita: `98723ca`, `05c5d30`, `e5bff47`, `964f757`, `711d9e7` |
| S4 | Finita: `69f51b5`, `fdbf561`. L'apertura di una chat da 200 messaggi lunghi non è stata riprovata |
| S5 | Finita: `d3bc2f0`, `47892ce`, `11789d1`, `3142497` |
| S6 | Aperta: mancano TalkBack, lo sblocco dell'app e la prova sullo Xiaomi |
| S7 | Finita sull'emulatore, tre giri di `e2e.mjs` riusciti. Manca la prova sullo Xiaomi |

Da decidere: il bordo dei campi ha poco contrasto con il bianco (1,6:1 a riposo, 2,3:1 in arancione), come nei mockup.
