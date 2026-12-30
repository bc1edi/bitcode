# Audit 1.4.2: 5 modelli contro 19 bug — Diario Workflow & Contenuti Social

Titolo serie:
- **IT**: *Audit 1.4.2: 5 modelli contro 19 bug*
- **EN**: *Audit 1.4.2: 5 Models vs 19 Security Bugs*

Documento operativo per trasformare in contenuti social (X thread, clip 16:9 e Reels 9:16 nello stile dei 4 Sats) l'intero sprint di correzione dei **19 finding di sicurezza** eseguito direttamente da **bitcode** con **5 famiglie di modelli (4 cloud OpenRouter + 1 locale Ollama)**.

> **Regola privacy prima di ogni screenshot o clip**: oscura sempre `OPENROUTER_API_KEY`, percorsi assoluti della home, seed/indirizzi privati e usa `bitcode doctor --export` per log redatti. Mostra solo test su mock/regtest/Mutinynet.

---

## 1. Arco narrativo (4 episodi)

| Episodio | Quando si registra | Sat voce | Angolo editoriale |
| --- | --- | --- | --- |
| **Ep. 1 — L'audit aperto** | Wave 0 (`T0`) | 🟩 **Hash** | "Abbiamo fatto un audit serio su bitcode `1.4.1`: 19 finding reali (4 High, 7 Medium, 8 Low). Prima della `2.0.0` mainnet chiudiamo tutto in pubblico, facendo lavorare bitcode stesso sul proprio codice." |
| **Ep. 2 — 5 famiglie, 4 cloud + 1 locale** | Wave 1 (`T1–T4`) | 🟧 **Script** | "Perché un solo modello non basta: `GPT-6.3-Astra` orchestra, `GLM 5.4` scrive i fix, `Qwen4-Max` fa audit indipendente, `DeepSeek v4 Pro` revisiona i diff e `Gemma4 26B` gira in locale su Ollama a `$0`. 3 chat parallele su git worktree." |
| **Ep. 3 — I bug più istruttivi (prima/dopo)** | Wave 2–3 (`T5–T12`) | 🟦 **Node** | Storie concrete senza gergo: la backdoor mainnet chiusa (`N-01`), il pagamento Cashu pagato ma segnato fallito (`N-02`), l'AI che non legge più `.env`/`.ssh` (`F-03`), `web_fetch` bloccato su IP privati (`F-01`) e `grep` immune da ReDoS (`F-12`). |
| **Ep. 4 — 19/19 chiusi + scontrino reale** | Wave 4 (`T13–T14`) | 🟪 **Merkle** | Risultato verificato: `19/19 PASS`, tutti i test verdi, `npm audit` pulito, **costo reale in dollari su OpenRouter** + quota gestita in locale a `$0`. |

---

## 2. Cosa catturare durante ogni Wave (checklist al volo)

### Wave 0 (`T0` — Baseline)
- [ ] Screenshot `/status` in bitcode Desktop con i 5 modelli configurati (`gpt-6.3-astra`, `glm-5.4`, `qwen4-max`, `deepseek-v4-pro-0813`, `ollama/gemma4-26b:latest`).
- [ ] Output `npm audit` iniziale (Desktop: 1 Critical, 4 High, 8 Moderate; Mobile: 3 High, 5 Moderate).
- [ ] Annota commit base (`74a103c`) e ora di inizio.

### Wave 1 (`T1–T4` — 4 High su 3 chat parallele)
- [ ] Screenshot bitcode Desktop con **3 chat attive in parallelo** (`T1`, `T2`, `T3` + `T4` in coda FIFO).
- [ ] Clip breve (6–8 s) di `Script` che lancia il test di regressione rosso → verde su `N-01` o `F-02`.
- [ ] Screenshot della risposta di `Hash` (`qwen4-max`) che verifica il codice scritto da `Script` (`glm-5.4`).
- [ ] Screenshot del merge `worktree.integrate` al Gate 1.

### Wave 2 (`T5–T7` — 7 Medium)
- [ ] Screenshot del test `F-03` che blocca `.env` e symlink verso `.env` consentendo `.env.example`.
- [ ] Screenshot di `Node` (`ollama/gemma4-26b:latest`, badge locale) al lavoro su `rgb.mjs` (`F-07`/`F-08`).
- [ ] Screenshot Gate 2 verde.

### Wave 3 (`T8–T12` — 8 Low)
- [ ] Snippet prima/dopo su `F-12`: `(a+)+$` da `67s` freeze a timeout pulito in worker thread.
- [ ] Output `npm audit` dopo `T12` (Electron `>=44.9.1`, azioni CI pinnate a commit SHA).

### Wave 4 (`T13–T14` — Chiusura)
- [ ] Tabella finale `19/19 PASS` prodotta da `Hash` in `T13`.
- [ ] Diff review e `CHANGELOG.md` prodotti da `Merkle` in `T14`.
- [ ] Screenshot dashboard spesa OpenRouter del giorno (importo esatto del run).

---

## 3. Registro metriche reali (da compilare dopo ogni Gate)

| Wave | Durata reale | Finding chiusi | Test aggiunti | Costo OpenRouter ($) | Turni `Node` locale (`$0`) | Note / imprevisti interessanti per il racconto |
| --- | --- | --- | --- | --- | --- | --- |
| Wave 0 (`T0`) | — | Baseline (`74a103c`) | — | | | Desktop `npm audit`: 1 Critical, 4 High, 8 Moderate; Mobile: 3 High, 5 Moderate |
| Wave 1 (`T1–T4`) | — | `N-01, N-02, F-02, F-01` | +39 | | | 4 High chiusi su 3 worktree paralleli; `F-02` ha stretto anche i test `-p` senza permessi |
| Wave 2 (`T5–T7`) | — | `N-03, F-05, F-04, F-06, F-03, F-07, F-08` | +12 | | | `rgb.mjs` compattato a 595 righe per rispettare il cap lint di 600 righe |
| Wave 3 (`T8–T12`) | — | `F-09, F-16, F-10, F-11, F-12, F-13, F-14, F-15` | +21 | | | Electron `44.5.1 → 44.13.4`; 0 Critical / 0 High su root, desktop e mobile; azioni CI pinnate a SHA |
| Wave 4 (`T13–T14`) | — | QA + Review + Changelog | — | | | 19/19 verificati, `CHANGELOG.md` aggiornato, 0 `console.log`/`TODO` nel diff |
| **TOTALE** | | **19 / 19** | **+72** | **$___** | | **62 file cambiati (+3566 / -434), 19 nuovi file, 0 Critical/High** |

---

## 4. Scheletri post X pronti (<= 280 caratteri, da riempire con i numeri reali)

### Post Ep. 1 — Annuncio sprint (🟩 Hash)
```text
🟩 Here Hash.

Audit 1.4.2: 5 Models vs 19 Security Bugs.

We audited bitcode 1.4.1 (4 High, 7 Medium, 8 Low) and now bitcode is fixing its own codebase with 5 model families: 4 cloud on OpenRouter + 1 local on Ollama ($0).

#Bitcoin #RGB #OpenSource
```

### Post Ep. 2 — L'architettura 5 famiglie (🟧 Script)
```text
🟧 Here Script.

Never let one model write and audit security fixes alone. Our setup in bitcode Desktop (3 parallel worktrees):
• Root: GPT-6.3-Astra
• Script: GLM 5.4 (code + tests)
• Hash: Qwen4-Max (read-only audit)
• Merkle: DeepSeek v4 Pro (review)
• Node: Gemma4 26B local ($0)
```

### Post Ep. 4 — Chiusura 19/19 + costo reale (🟪 Merkle)
```text
🟪 Here Merkle.

19/19 security findings fixed, tested, and cross-audited by bitcode itself.

• 4 High, 7 Medium, 8 Low -> all PASS
• New regression tests: +[N]
• Total OpenRouter spend: $[XX.XX]
• Local Ollama lookups: $0

Full changelog: [LINK_PR_O_RELEASE]
#Bitcoin #Security
```

---

## 5. Idea per clip video finale (30 s · 16:9 EN + 9:16 IT)
Usando lo stesso motore grafico di `design/mockup-smartphone/` e `design/roadmap/`:
1. **0–6 s**: "19 security findings before 2.0.0 Mainnet" (4 High, 7 Medium, 8 Low).
2. **6–14 s**: I 4 Sats + Root con badge modello (4 famiglie cloud + `Node` locale su Ollama `$0`).
3. **14–23 s**: Montaggio rapido 3 chat parallele + test rosso → verde su `N-01`, `F-01`, `F-03`, `F-12`.
4. **23–30 s**: "19/19 PASS · $[XX] total · `1.4.2` ready on Mutinynet → next stop `2.0.0` Mainnet".

---

## 6. Riepilogo verificato finale (`T14` — Diff Review & Gate)

- **Diff su `74a103c..HEAD`**: 62 file di codice/test modificati (`+3566 / -434`, 19 nuovi file), più `CHANGELOG.md` e questo registro.
- **Nuovi test di regressione**: **+72** (`+39` Wave 1, `+12` Wave 2, `+21` Wave 3) distribuiti su 22 file di test (`tests/` e `desktop/tests/`).
- **Suite verificate sull'host**:
  - Root `npm run check`: PASS (`lint` 301 file OK, `tsc` 0 errori, `check:version` 1.4.1, `check:brand` OK, coverage `src` **88.84%** linee / `agent core + finance` **97.82%** linee).
  - Desktop `npm run test:desktop`: **481 / 482 PASS** (unico fail preesistente dal baseline `74a103c`: `desktop/tests/sat-channels.test.mjs:245`).
  - Mobile `typecheck` + `test`: PASS (`tsc` 0 errori, **374 / 374** test verdi).
- **`npm audit` prima vs dopo (`F-15`)**:
  - `root`: `0 / 0 / 0` → **`0 Critical / 0 High / 0 Moderate`**
  - `desktop`: `1 Critical / 4 High / 8 Moderate` → **`0 Critical / 0 High / 6 Moderate`** (Electron `44.13.4`, 6 `minimatch` Moderate build-time documentati in `.github/workflows/ci.yml`)
  - `mobile`: `0 Critical / 3 High / 5 Moderate` → **`0 Critical / 0 High / 3 Moderate`**
- **Pulizia diff**: `0` `console.log`/`console.debug`, `0` `TODO`/`FIXME` aggiunti, azioni CI pinnate a commit SHA, nessun segreto o dato sensibile esposto.
