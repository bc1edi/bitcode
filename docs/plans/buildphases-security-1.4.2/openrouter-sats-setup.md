# Audit 1.4.2: 5 modelli contro 19 bug — Configurazione OpenRouter + Sats locali

Guida rapida per configurare **bitcode Desktop** (e **bitcode CLI**) con il mix a **5 famiglie di modelli** scelto per risolvere tutti i 19 finding di sicurezza su `74a103c`.

## 1. Mix di modelli configurato

| Ruolo | Chiave | Modello | Famiglia | Costo (per 1M in/out) |
| --- | --- | --- | --- | --- |
| **Root (Orchestratore)** | `model` | `openrouter/openai/gpt-6.3-astra` | OpenAI | `$8.00 / $40.00` |
| **Script** (patch + test) | `satModels.script` | `openrouter/z-ai/glm-5.4` | Z.ai | `$1.40 / $4.40` |
| **Hash** (audit sicurezza) | `satModels.hash` | `openrouter/qwen/qwen4-max` | Qwen | `$1.42 / $4.27` |
| **Merkle** (review + changelog) | `satModels.merkle` | `openrouter/deepseek/deepseek-v4-pro-0813` | DeepSeek | `$1.32 / $3.96` |
| **Node** (protocolli read-only) | `satModels.node` | `ollama/gemma4-26b:latest` | Gemma locale | `$0.00` |

**Stima spesa totale (14 turni, tutti i 19 finding)**: ~$24 – $32 in scenario medio.

## 2. Configurazione chiave OpenRouter

Non scrivere mai la chiave nel repository. Usa uno di questi due metodi:
- **In bitcode Desktop**: apri **Impostazioni → Provider → OpenRouter** e salva la chiave nel keychain locale di Desktop.
- **In bitcode CLI**: esporta la variabile d'ambiente prima di lanciare bitcode:
  ```bash
  export OPENROUTER_API_KEY="sk-or-v1-..."
  ```

## 3. Configurazione file (Desktop e CLI)

### bitcode Desktop — `~/.bitcode/desktop/settings.json`
Campi chiave da avere impostati:
```json
{
  "maxActive": 3,
  "maxLocal": 1,
  "localOnly": false,
  "model": "openrouter/openai/gpt-6.3-astra",
  "satModels": {
    "script": "openrouter/z-ai/glm-5.4",
    "hash": "openrouter/qwen/qwen4-max",
    "merkle": "openrouter/deepseek/deepseek-v4-pro-0813",
    "node": "ollama/gemma4-26b:latest"
  }
}
```

### bitcode CLI — `~/.bitcode/config.json`
Grazie al supporto `satModels` in `src/config.mjs`, `src/tools.mjs` e `src/commands/slash.mjs`, la stessa configurazione funziona anche da terminale (`node bitcode.mjs` / `/subagent <sat> ...`):
```json
{
  "model": "openrouter/openai/gpt-6.3-astra",
  "satModels": {
    "script": "openrouter/z-ai/glm-5.4",
    "hash": "openrouter/qwen/qwen4-max",
    "merkle": "openrouter/deepseek/deepseek-v4-pro-0813",
    "node": "ollama/gemma4-26b:latest"
  }
}
```

## 4. Come eseguire le 4 Wave in bitcode Desktop

1. **Verifica iniziale**: apri bitcode Desktop sul progetto, imposta modalità **`assisted`** (scrittura automatica nel worktree, conferma per comandi shell nuovi; mai `unattended` con shell libera) e digita `/status` per verificare i modelli attivi.
2. **Wave 0 (`T0`)**: apri 1 chat e incolla la scheda `T0` da [`PROMPTS.md`](PROMPTS.md). Verifica baseline e creazione del branch `security/audit-fixes-1.4.2`.
3. **Wave 1 (High — 3 chat parallele con worktree)**:
   - Apri 3 chat sul progetto (bitcode consente `maxActive: 3` e gestisce worktree isolati):
     - Chat 1: incolla `T1` (`N-01`)
     - Chat 2: incolla `T2` (`N-02`)
     - Chat 3: incolla `T3` (`F-02`) e **accoda nella coda FIFO** `T4` (`F-01`)
   - Al termine di tutte e 3 le chat, integra i worktree (`worktree.integrate`) su `security/audit-fixes-1.4.2` ed esegui **Gate 1**.
4. **Wave 2 (Medium — 3 chat parallele con worktree)**:
   - Chat 1: `T5a` + coda FIFO `T5b` (Cashu `N-03`, `F-05`, `F-04`, `F-06`)
   - Chat 2: `T6` (`F-03` denylist)
   - Chat 3: `T7` (`F-07`, `F-08` RGB)
   - Integra i worktree ed esegui **Gate 2**.
5. **Wave 3 (Low — 3 chat parallele con worktree)**:
   - Chat 1: `T8` + coda FIFO `T9` (`F-09`, `F-16`, `F-10`, `F-11`)
   - Chat 2: `T10` + coda FIFO `T11` (`F-12`, `F-13`, `F-14`)
   - Chat 3: `T12` (`F-15` dipendenze e CI)
   - Integra i worktree, riallinea eventuali lockfile ed esegui **Gate 3**.
6. **Wave 4 (Chiusura — 1 canale condiviso)**:
   - Esegui `T13` (matrice 19/19 PASS/FAIL con `Hash` + `Script`) e poi `T14` (diff review + `CHANGELOG.md` con `Merkle` + `Script`).

## 5. Note operative su Ollama locale (`gemma4-26b:latest`)

- `gemma4-26b:latest` occupa ~`18 GB` di RAM. Con `maxLocal: 1`, bitcode serializza automaticamente le richieste locali così le 3 chat parallele non saturano mai i 42 GB disponibili.
- Se mentre girano Desktop + Electron + 3 suite di test noti rallentamenti di memoria, puoi cambiare solo `satModels.node` su `ollama/gpt-oss:20b` (`13.8 GB`) o `ollama/gemma4:e4b` (`9.6 GB`) senza toccare i modelli cloud.
- Quando la chat principale è su cloud (`openrouter/...`) e delega a `Node` (`ollama/...`), Desktop **non** chiede conferme di egress perché nessun dato esce verso il cloud.
