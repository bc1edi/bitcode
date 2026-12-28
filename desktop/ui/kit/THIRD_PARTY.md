# Third-party notices for desktop/ui/kit

The components in this folder are vanilla JavaScript ports of free components from
[UI Stacks](https://uistacks.dev). The originals are React 19, Tailwind v4 and motion;
the ports keep their look and behaviour on the bitcode CSS tokens and use no React,
Tailwind or motion code at runtime. Only components tagged Free (MIT) were ported.

| UI Stacks component | Source | Port |
| --- | --- | --- |
| button | https://uistacks.dev/components/button | `button()` in kit/actions.js |
| icon-button | https://uistacks.dev/components/icon-button | `iconButton()`, `closeButton()` in kit/actions.js |
| copy-button | https://uistacks.dev/components/copy-button | `copyButton()`, `markCopied()` in kit/actions.js |
| kbd | https://uistacks.dev/components/kbd | `kbd()`, `kbdCombo()`, `pressKeycapsWhileHeld()` in kit/display.js |
| tabs | https://uistacks.dev/components/tabs | `tabs()`, `asTabPanel()` in kit/navigation.js |
| approval-request | https://uistacks.dev/components/approval-request | `approvalRequest()` in kit/agent.js |
| code-block | https://uistacks.dev/components/code-block | `codeBlock()`, `codePanel()`, `diffBlock()`, `diffRows()` in kit/display.js |
| timeline | https://uistacks.dev/components/timeline | `timeline()` in kit/display.js |
| status-icon | https://uistacks.dev/components/status-icon | `statusIcon()` in kit/feedback.js |
| badge | https://uistacks.dev/components/badge | `badge()` in kit/feedback.js |
| empty-state | https://uistacks.dev/components/empty-state | `emptyState()` in kit/feedback.js |
| progress | https://uistacks.dev/components/progress | `progressBar()` in kit/feedback.js (bar type) |
| stat-card | https://uistacks.dev/components/stat-card | `sparkline()` in kit/charts.js (its sparkline and scrubber) |

## UI Stacks (MIT)

MIT License

Copyright (c) Meya Lab Studio

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## Lucide (ISC)

The `copy`, `close`, `timer` and `undo` glyphs in desktop/ui/icons.js follow the Lucide icons
(https://lucide.dev), redrawn as single paths.

ISC License

Copyright (c) for portions of Lucide are held by Cole Bemis 2013-2022 as part of
Feather (MIT). All other copyright (c) for Lucide are held by Lucide Contributors 2022.

Permission to use, copy, modify, and/or distribute this software for any purpose
with or without fee is hereby granted, provided that the above copyright notice
and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH
REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND
FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT,
INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS
OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER
TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF
THIS SOFTWARE.

## Bloub (MIT)

`desktop/ui/kit/bloub-motion.js` bundles only the headless motion engine from
[Bloub](https://github.com/meowsora/bloub) tag `v3.0.0`, commit
`1b73d065f87e78923bdadbf9df95dff69d6f027e` (no WebGL renderer, no materials, no
player DOM layer, no color palettes). Kept subset: animation engine, geometry,
expressions, four shapes (`circle`, `diamond`, `squircle`, `hexagon`), six
behaviors (`idle`, `listen`, `think`, `work`, `speak`, `sleep`), and five
gestures (`nod`, `startle`, `hop`, `laugh`, `wink`).

MIT License

Copyright (c) 2026 Jérémy Perret
Copyright (c) 2026 MeowSora

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
