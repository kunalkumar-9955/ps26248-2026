# PS 26248: Accessible & Air-Gapped Design System (Phase 10)

**Project:** Immersive Multi-Domain Decision-Making Trainer for Degraded Communication Environments  
**CSS Architecture:** Vanilla CSS Custom Properties (`apps/web/src/index.css`) — Zero external CDNs or web-font imports  
**Date:** 2026-12-08

---

## 1. Palette & WCAG 2.2 AA Contrast Verification

All core foreground tokens on dark tactical panel surfaces meet or exceed **4.5:1** contrast ratio (`apps/web/tests/phase10_a11y_i18n.test.tsx` automated relative luminance check):

| Token | Hex Value | Role | Against `--bg-panel` (`#0d1828`) | Against `--bg-surface` (`#111f35`) |
| :--- | :---: | :--- | :---: | :---: |
| `--text-bright` | `#f8fafc` | Primary headings, active values, labels | > 14:1 (AAA) | > 13:1 (AAA) |
| `--text-primary` | `#e2e8f0` | Standard body text, table cells, form values | > 11:1 (AAA) | > 10:1 (AAA) |
| `--text-muted` | `#94a3b8` | Secondary metadata, tab labels, subtitles | >= 4.5:1 (AA Pass) | >= 4.5:1 (AA Pass) |
| `--text-dim` | `#7f94b0` | Axis legends & tertiary annotations (upgraded from `#334155`) | >= 4.5:1 (AA Pass) | ~4.2–4.5:1 (large/secondary) |
| `--cyan-bright` | `#22d3ee` | Active focus indicator (`2px solid`), primary telemetry | > 8:1 | > 7.5:1 |
| `--green-bright` | `#34d399` | Operational / Pass indicator (paired with `✓`) | > 8:1 | > 7:1 |
| `--amber-bright` | `#fbbf24` | Degraded / Stale / Warning indicator (paired with `⚠`) | > 9:1 | > 8:1 |
| `--red-bright` | `#f87171` | Down / Jammed / Error indicator (paired with `✕`) | > 5.5:1 | > 5:1 |

---

## 2. Typography & Air-Gapped Font Stack

```css
--font-tactical: 'Bahnschrift', 'Segoe UI', 'Liberation Sans', sans-serif;
```
- Verified zero external `https://fonts.googleapis.com` or CDN `<link>` references in `apps/web/index.html`, `apps/web/src/index.css`, and compiled `deploy/ps26248-airgap/public/` assets.
- Devanagari Hindi (`hi`) renders using built-in OS system fonts (`Nirmala UI` / `Noto Sans Devanagari` fallback on Windows/Linux).

---

## 3. Non-Color Status & Semantic UI Primitives

- **Track Symbols (Map & Table):** `◆ RED` (Hostile), `■ BLUE` (Friendly), `● NTL` (Neutral/Other), plus state flags `⚠ STALE`, `⚠ SPOOF`, `✓ CURRENT`.
- **Network Health Badges:** `✓ UP / OPERATIONAL`, `⚠ DEGRADED`, `✕ DOWN / JAMMED`.
- **Accessibility Primitives in `index.css`:**
  - `.sr-only` — Visually hidden live announcement regions (`sr-live-polite`, `sr-live-assertive`) and icon-only control labels.
  - `.skip-link` — Focus-revealed skip anchor jumping directly to `#main-content`.
  - `:focus-visible` — High-contrast `2px solid var(--cyan-bright)` ring (`outline-offset: 2px`) across buttons, links, inputs, selects, textareas, and focusable rows.
  - `.a11y-table` & `.map-split-layout` — Sticky header data table paired seamlessly below or in place of the radar canvas.
  - `.a11y-alert-banner` — High-contrast inline banners for session timeout, WebSocket loss, form errors, and destructive confirmations.
  - `@media (prefers-reduced-motion: reduce)` & `html[data-reduced-motion='true']` — Eliminates continuous animations cleanly.
