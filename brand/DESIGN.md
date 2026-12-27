# bitcode

> Category: Developer tool · Bitcoin coding agent · Desktop, Wallet, Android, CLI
> Tagline: *Not your code, not your Sats.* — One calm, high-contrast identity across every surface.

## 1. Visual Theme & Atmosphere

Utilitarian, technical, quiet. `bitcode` avoids hype, crypto clichés, gradients on logos, and decorative chrome. Surfaces are neutral paper-warm light (`#f7f7f4`) or deep slate dark (`#0b0e11`). Bitcoin orange (`#f7931a`) appears strictly as a single anchor per screen: the pixel `b` mark, the primary action, and one active focus highlight.

## 2. Color Palette & Roles

Source of truth: [`brand/tokens/core.tokens.json`](tokens/core.tokens.json), [`semantic.tokens.json`](tokens/semantic.tokens.json), [`materials-3d.tokens.json`](tokens/materials-3d.tokens.json) (compiled via `npm run build:tokens`).

- **Brand Accent**: `#f7931a` (active `#d97b0f`, on-accent `#181a20` app / `#0b0e11` web). Never use a third brand accent.
- **Light Theme**: Canvas `#f7f7f4`, Surface `#fafaf7`, Card `#ffffff`, Elevated `#efeee8`, Hairline `#e6e5e0`, Hairline Strong `#cfcdc4`, Ink `#26251e`, Body `#5a5852`, Muted `#807d72`.
- **Dark Theme**: Canvas `#0b0e11`, Surface `#14171c`, Card `#1e2329`, Elevated `#2b3139`, Hairline `#2b3139`, Hairline Strong `#3a414b`, Ink `#ffffff`, Body `#eaecef`, Muted `#707a8a`, Secondary `#929aa5`.
- **Semantics (price/diff only)**: Up `#1f8a65` (light) / `#0ecb81` (dark); Down `#cf2d56` (light) / `#f6465d` (dark); Info `#3b82f6`.
- **Transaction States (fixed across every product)**: Pending `#dfa88f`, Relayed `#9fc9a2`, Mempool `#9fbbe0`, Confirming `#c0a8dd`, Confirmed `#c08532`.
- **Sats (mascots, secondary to logo)**: Node `#3297ff`, Script `#f7931a`, Hash `#b6f500`, Merkle `#c96bff`.
- **Wallet Networks**: On-chain `#f7931a`, Lightning `#c08532`, Liquid `#3297ff`, RGB `#c96bff`.
- **CLI (xterm-256)**: Accent `208`, Ink `255`, Muted `245`, Up `42`, Down `203`, Info `69`, Tx stages `174 / 114 / 110 / 140 / 172`.

## 3. Typography Rules

- **Sans (`Inter`)**: UI text, prose, headlines. Headlines use sentence case and tight tracking (`-0.0125em` to `-0.03em`).
- **Mono (`JetBrains Mono`)**: Code, commands, hashes, satoshi/BTC amounts, labels. Always enable `font-variant-numeric: tabular-nums` for balances and metrics.
- **Scale**:
  - `display-mega`: `72px` / `400` / line `1.05` / tracking `-0.03em`
  - `display-lg`: `36px` / `400` / line `1.2` / tracking `-0.02em`
  - `display-md`: `26px` / `400` / line `1.25` / tracking `-0.0125em`
  - `title-md`: `18px` / `600` / line `1.4`
  - `body-md`: `16px` / `400` / line `1.55` / tracking `-0.015em` (desktop UI dense default `14px` / `1.5`)
  - `caption-uppercase`: `11px` / `600` / line `1.4` / tracking `0.088em`
  - `code`: `13px` / `400` / line `1.6` (mono)

## 4. Component Stylings

- **Buttons**: Radius `8px` (`--radius-md`) or `12px` (`--radius-lg`). Primary uses `#f7931a` with `#181a20` text (`#0b0e11` on web). Minimum touch target `48×48dp` on Android and `≥24×24px` on desktop/web.
- **Cards & Panels**: Flat fill (`--card`), `1px solid --hairline`, radius `12px` (web `14px`–`24px`). Avoid stacked drop shadows.
- **Inputs**: `1px solid --hairlineStrong`, visible `:focus-visible` ring (`0 0 0 2px rgba(59, 130, 246, .5)`). Never rely on placeholder text as the only label.
- **Required States**: default, hover, focus-visible, active, disabled, loading (async), empty/error (data).

## 5. Layout Principles

- **Spacing base**: `4px` (`xxs: 4`, `xs: 8`, `sm: 12`, `base: 16`, `lg: 24`, `xl: 32`, `xxl: 48`, `section: 80`).
- **Max content width**: `1200px` (app/system), `1240px` (web).
- **Android contracts**: `safeHorizontal: 16dp`, `cardPadding: 16dp`, `sheetRadius: 16dp`, `minTarget: 48dp` (`brand/dist/android/DesignTokens.kt`).
- **Whitespace**: prefer hairlines and open space over nested boxed cards.

## 6. Depth & Elevation

- **Flat (0)**: canvas, terminal, code editor, list rows.
- **Raised (1)**: cards, popovers, sheets — separated primarily by surface step (`canvas → surface → card → elevated`) and `1px` hairlines.
- **No glassmorphism, no neumorphism, no heavy colored glow shadows.**

### 3D Feltro Assets (Logo B & Sats)
- Only official 3D style: **3D feltro** (`brand/3d/feltro/`, exported PNGs in `brand/sats-3d-feltro/`).
- Material tokens live in `brand/dist/3d/materials.mjs` (`roughness: 0.92`, `metalness: 0.0`, `sheen: 0.65`).
- Always optimize `.glb` outputs with `npm run optimize:3d` (`@gltf-transform/cli`, meshopt + webp).
- Always provide 2D SVG (`brand/logo/*.svg`) or PNG (`brand/sats-3d-feltro/`) fallbacks for low-power hardware, non-WebGL surfaces, and `prefers-reduced-motion`.

## 7. Do's and Don'ts

- **Do** keep the pixel `b` crisp (`shape-rendering="crispEdges"`), lowercase `bitcode`, one word.
- **Do** give one mark pixel of clear space on every side (`min 16px` mark, `80px` wide wordmark).
- **Do** honor `prefers-reduced-motion: reduce` and keep keyboard navigation complete.
- **Do** maintain ≥4.5:1 contrast for body text and ≥3:1 for large text/UI borders in both themes.
- **Do** write plain, direct copy in both Italian and English without emoji in product UI.
- **Don't** rotate, smooth, skew, or apply gradients to the pixel `b` mark.
- **Don't** introduce a third accent color or use `up`/`down` colors as decoration.
- **Don't** place a Sat mascot over the logo or use the terminal lockup as an avatar.
- **Don't** add ungenerated tokens or hardcode hex values outside `brand/tokens/`.

## 8. Responsive Behavior & Motion

- **Breakpoints**: Desktop `≥1024px`, Tablet `640–1023px`, Phone `<640px` (verify at `390px`, `768px`, `1440px`).
- **Motion personality**: Quiet & precise. Micro `120ms`, standard `220ms`, slow `360ms`. Easing `cubic-bezier(0.2, 0.8, 0.2, 1)` for entrances/UI, `cubic-bezier(0.4, 0, 1, 1)` for exits. Animate only `transform` and `opacity`; pause off-screen/hidden loops. Under `prefers-reduced-motion: reduce`, disable movement.

## 9. Agent Prompt Guide

When editing or building any `bitcode` UI surface:
1. Read `brand/tokens/*.tokens.json` and consume generated variables (`--accent`, `--canvas`, `--ink`, etc.) or `BitcodeTokens` / `THEME` / `FELTRO_3D`.
2. Never invent raw hex colors outside the token system; if a value is missing, map to the closest semantic token and flag it.
3. Verify visually across light and dark themes, keyboard focus states, and console errors before claiming completion.
4. Run `npm run check:brand` after any token, logo, or brand doc change.
