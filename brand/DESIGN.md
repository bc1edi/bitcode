# bitcode

> Category: Developer tool · Bitcoin coding agent · Desktop, Wallet, Android, CLI
> Tagline: *Not your code, not your Sats.* One calm, high-contrast identity across every surface.

## 1. Visual Theme and Atmosphere

Utilitarian, technical, quiet. `bitcode` avoids hype, crypto cliches, gradients on logos, and decorative chrome. Desktop and app surfaces use warm light neutral (`#f7f7f4`) or deep slate dark (`#0b0e11`). The website uses the felt world light theme: white-to-warm-grey sky and cream surfaces. Bitcoin orange (`#f7931a`) is the primary brand accent: the pixel `b` mark, primary actions, and one active focus highlight per screen.

## 2. Color Palette and Roles

Source of truth: [`brand/tokens/tokens.json`](tokens/tokens.json) on `main`, transitioning to W3C DTCG sources (`brand/tokens/{core,semantic,materials-3d}.tokens.json`) compiled by `npm run build:brand` (and verified by `npm run check:brand`). Never edit generated files by hand.

- **Brand Accent**: `#f7931a` (active `#d97b0f`, on-accent `#181a20` app and desktop / `#0b0e11` web). Never add a third brand accent.
- **Security Accent (lime)**: `#b6f500` (`onAccent` `#181a20`) is reserved strictly for security states and checks (for example in the Wallet) and for the Hash Sat mascot. Never use lime for ordinary actions, navigation, or decoration.
- **Desktop and App Light Theme**: Canvas `#f7f7f4`, Surface `#fafaf7`, Card `#ffffff`, Elevated `#efeee8`, Hover `#efeee8`, Hairline `#e6e5e0`, Hairline Strong `#cfcdc4`, Ink `#26251e`, Body `#5a5852`, Muted `#807d72`, Muted Soft `#a09c92`, Text `#26251e`.
- **Desktop and App Dark Theme**: Canvas `#0b0e11`, Surface `#14171c`, Card `#1e2329`, Elevated `#2b3139`, Hover `#252a31`, Hairline `#2b3139`, Hairline Strong `#3a414b`, Ink `#ffffff`, Body `#929aa5`, Muted `#707a8a`, Muted Soft `#59616d`, Text `#eaecef`.
- **Website Light Theme (felt world)**: Canvas `#ffffff`, Canvas Soft `#f8f7f4`, Surface `#fbfaf7`, Surface Strong `#eeebe4`, Sky `#e2e2dd`, Cream `#e7e2d7`, Hairline `#e2e2dd`, Ink `#26251e`, Body `#5a5852`, Muted `#646158`, Muted Soft `#7a766c`, Success `#1f8a65`, On Accent `#0b0e11`.
- **Semantics (price and diff only)**: Up `#1f8a65` (light) / `#0ecb81` (dark); Down `#cf2d56` (light) / `#f6465d` (dark); Info `#3b82f6`.
- **Transaction States (fixed across every product)**: Pending `#dfa88f`, Relayed `#9fc9a2`, Mempool `#9fbbe0`, Confirming `#c0a8dd`, Confirmed `#c08532`.
- **Sats (mascots, secondary to the logo)**: Node `#3297ff` (circle), Script `#f7931a` (soft square), Hash `#b6f500` (hexagon), Merkle `#c96bff` (diamond).
- **CLI**: Uses generated tokens from `src/design-tokens.mjs` (`TOKEN`, `STAGE`, `SAT`, `BRAND`, `THEME`).

## 3. Typography Rules

- **Sans (`Inter`)**: UI text, prose, headlines. Headlines use sentence case and tight tracking (`-0.0125em` to `-0.03em`).
- **Mono (`JetBrains Mono`)**: Code, commands, hashes, satoshi/BTC amounts, labels. Always enable `font-variant-numeric: tabular-nums` for balances and metrics.
- **Scale**:
  - `display-mega`: `72px` / `400` / line `1.05` / tracking `-0.03em`
  - `display-lg`: `36px` / `400` / line `1.2` / tracking `-0.02em`
  - `display-md`: `26px` / `400` / line `1.25` / tracking `-0.0125em`
  - `title-md`: `18px` / `600` / line `1.4`
  - `body-md`: `16px` / `400` / line `1.55` / tracking `-0.015em`
  - `caption-uppercase`: `11px` / `600` / line `1.4` / tracking `0.088em`
  - `code`: `13px` / `400` / line `1.6` (mono)

## 4. Component Stylings

- **Buttons**: Radius `8px` (`--radius-md`) or `12px` (`--radius-lg`). Primary actions use orange `#f7931a` with `#181a20` text (`#0b0e11` on web). Minimum touch target `48x48dp` on Android and at least `24x24px` on desktop/web.
- **Cards and Panels**: Flat fill (`--card`), `1px solid --hairline`, radius `12px` (web `14px` to `24px`). Avoid stacked drop shadows.
- **Inputs**: `1px solid --hairlineStrong`, visible `:focus-visible` ring. Never rely on placeholder text as the only label.
- **Required States**: default, hover, focus-visible, active, disabled, loading, empty/error.

## 5. Layout Principles and Token Outputs

- **Spacing base**: `4px` (`xxs: 4`, `xs: 8`, `sm: 12`, `base: 16`, `lg: 24`, `xl: 32`, `xxl: 48`, `section: 80`).
- **Max content width**: `1200px` (app and desktop), `1240px` (web).
- **Generated token outputs**:
  - Desktop app: `desktop/ui/styles.css` (`brand:begin` / `brand:end` block)
  - Website: `site/public/assets/site/base.css` and `site/src/design-contract.json`
  - Android app (React Native / Expo): `mobile/src/ui/tokens.ts`
  - `/sats` web UI: `ui/sats/styles.css`
  - CLI and Node: `src/design-tokens.mjs`
- **Whitespace**: prefer hairlines and open space over nested boxed cards.

## 6. Depth, Elevation, and Felt 3D

- **Flat (0)**: canvas, terminal, code editor, list rows.
- **Raised (1)**: cards, popovers, sheets separated by surface step (`canvas -> surface -> card -> elevated`) and `1px` hairlines.
- **No glassmorphism, no neumorphism, no heavy colored glow shadows.**

### Felt Assets (Sats and Website 3D)
- Sats use **tennis-ball felt** textures (short, dense felt). No plush, no long fibers, no stickers, and no matrix effect.
- The website's current 3D felt world lives in `site/src/felt-3d/`.
- Always keep 2D SVG (`brand/logo/*.svg`) or felt raster fallbacks for low-power hardware, surfaces without WebGL, and `prefers-reduced-motion: reduce`.

## 7. Do's and Don'ts

- **Do** keep the pixel `b` crisp (`shape-rendering="crispEdges"`), lowercase `bitcode`, one word.
- **Do** give one mark pixel of clear space on every side (`min 16px` mark, `80px` wide wordmark).
- **Do** reserve orange `#f7931a` for primary actions and lime `#b6f500` for security (plus the Hash Sat).
- **Do** honor `prefers-reduced-motion: reduce` and keep keyboard navigation complete.
- **Do** maintain at least `4.5:1` contrast for body text and `3:1` for large text and UI borders in both themes.
- **Do** write plain, direct copy in both Italian and English without emoji in product UI.
- **Don't** rotate, smooth, skew, or apply gradients to the pixel `b` mark.
- **Don't** add a third accent color or use `up`/`down` colors as decoration.
- **Don't** place a Sat mascot over the logo or use the terminal lockup as an avatar.
- **Don't** edit generated token files by hand or hardcode hex values outside `brand/tokens/`.

## 8. Responsive Behavior and Motion

- **Breakpoints**: Desktop `>=1024px`, Tablet `640-1023px`, Phone `<640px`.
- **Motion personality**: Quiet and precise. Animate only `transform` and `opacity`; pause off-screen or hidden loops. Under `prefers-reduced-motion: reduce`, disable movement.

## 9. Working on Any Surface

1. Read `brand/tokens/tokens.json` (and the DTCG sources once merged) and use generated variables (`--accent`, `--canvas`, `--ink`, etc.) or `mobile/src/ui/tokens.ts` / `THEME`.
2. Never invent raw hex colors outside the token system.
3. Verify light and dark themes, keyboard focus states, and console errors before claiming completion.
4. Run `npm run check:brand` after any token, logo, or brand doc change.
