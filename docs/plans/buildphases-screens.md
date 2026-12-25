# Build phase: dal design alla schermata

Stato: in corso. Branch: `feat/mobile-chat-list-design`. Riguarda `mobile/`.

## Obiettivo

Portare nell'app le schermate dei mockup in `design/app-android/` con un ciclo breve e ripetibile: un mockup, una schermata, un commit, una verifica.

## Passi

1. **Mockup.** Ogni schermata è un HTML con `app.css`, dimensioni 412×892. `render.mjs` produce il PNG 1236×2676 da confrontare.
2. **Colori e spaziature.** Le schermate leggono solo `src/ui/tokens.ts` e `src/ui/themes.ts`. Il test `tests/ui-screens.test.mjs` fallisce se un file in `src/screens/` contiene un colore scritto a mano.
3. **Asset.** Le immagini usate nelle schermate stanno in `mobile/assets/`. I file grandi si convertono in WebP prima di entrare nel repository.
4. **Codice.** Una schermata per commit. Ogni commit passa `tsc --noEmit` e `npm test`.
5. **Verifica visiva.** Installare l'APK sull'emulatore, prendere lo schermo con `adb exec-out screencap -p` e confrontarlo con il PNG del mockup. Questo passo è ancora manuale.

## Criteri di accettazione

- `tsc --noEmit` senza errori.
- `npm test` senza fallimenti.
- Ogni schermata cambiata ha uno screenshot dell'emulatore accanto al PNG del mockup.
- Le differenze note sono elencate nel messaggio del commit.

## Differenze note

- La schermata di benvenuto usa il Sat Script come immagine principale, senza il contorno a sfondo che il mockup ottiene con un ritaglio.
