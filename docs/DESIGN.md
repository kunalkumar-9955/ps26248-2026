# PS 26248: Military Tactical C2 Visual Design System (`DESIGN.md`)

**System:** PS 26248 Immersive Multi-Domain Decision-Making Trainer  
**Visual Identity:** Restrained Modern Military Command & Control (DSSC / MoD Dark Tactical Operations Interface)  
**Runtime Policy:** 100% Air-Gapped Local CSS Variables & System Fonts — Zero External Fonts or CDNs

---

## 1. Color Palette & WCAG 2.2 AA Contrast Tokens

All foreground/background pairings maintain strict WCAG 2.2 AA contrast (`>= 4.5:1` verified automatically across `--bg-panel` and `--bg-surface`):

| Category | Token | Hex Value | Purpose |
| :--- | :--- | :---: | :--- |
| **Canvas / Base** | `--bg-void` | `#050a12` | Application shell backdrop |
| **Primary Dark Navy** | `--bg-primary` | `#08101c` | Primary viewport & map field |
| **Secondary Charcoal Navy** | `--bg-secondary` | `#0c1626` | Header bar, drawers, secondary strips |
| **Panel Surface** | `--bg-panel` | `#0f1b2e` | Primary HUD panels, cards & modals |
| **Interactive Surface** | `--bg-surface` | `#14233b` | Buttons, inputs, list items, table headers |
| **Elevated Control** | `--bg-elevated` | `#1a2d4c` | Hover states, active pills, dropdown menus |
| **Subtle Border** | `--border` | `#1f3354` | Standard 1px hairline framing |
| **Elevated Border** | `--border-bright` | `#2e4a75` | Active panel dividers & table grids |
| **Informational Accent** | `--cyan` / `--cyan-bright` | `#0891b2` / `#22d3ee` | Selected controls, focus rings, telemetry highlights |
| **Secondary Blue Accent** | `--blue` | `#3b82f6` | Friendly unit markers & informational banners |
| **Operational / Healthy** | `--green` / `--green-bright` | `#10b981` / `#34d399` | Live datalink, UP links, mission completion, passing KPIs |
| **Warning / Degraded** | `--amber` / `--amber-bright` | `#d97706` / `#fbbf24` | DEGRADED links, STALE/SPOOF warnings, Replay HUD |
| **Critical / Hostile** | `--red` / `--red-bright` | `#dc2626` / `#f87171` | RED adversary tracks, DOWN/JAMMED links, Critical alerts |
| **Text Hierarchy** | `--text-bright` | `#f8fafc` | Primary titles, headings, active numbers (>13:1 on `--bg-surface`) |
| | `--text-primary` | `#e2e8f0` | Standard body text, table cells, form inputs (>10:1) |
| | `--text-muted` | `#94a3b8` | Metadata labels, tab descriptions (>=4.5:1) |
| | `--text-dim` | `#8397b3` | Muted column subheaders & timestamps (>=4.5:1) |

### Color Restraint Rules
- **Red** strictly denotes genuine CRITICAL failures or HOSTILE units (`◆ RED`).
- **Green** strictly denotes HEALTHY / LIVE operational status (`✓`).
- **Amber** strictly denotes DEGRADED / STALE / WARNING states (`⚠`).
- **Cyan/Blue** highlights interactive focus, active navigation, and friendly operational context (`■ BLUE`) — never smeared across decorative borders.

---

## 2. Typography Scale (No External CDNs)

```css
--font-tactical: 'Bahnschrift', 'Segoe UI', 'Liberation Sans', system-ui, sans-serif;
--font-body:     'Segoe UI', 'Ubuntu', 'Liberation Sans', system-ui, sans-serif;
--font-mono:     'Cascadia Mono', 'Consolas', 'Liberation Mono', ui-monospace, monospace;
```
*(Devanagari Hindi script automatically falls back to built-in OS system fonts `Nirmala UI` / `Noto Sans Devanagari`.)*

| Role | Size & Weight | Usage |
| :--- | :--- | :--- |
| **Command Header Title** | `14px` Bold uppercase (`letter-spacing: 0.06em`) | Application identity |
| **Section / Panel Title** | `12px` Bold (`font-tactical`, `0.06em`) | Panel headers, modal headers |
| **Body & Controls** | `13px` Medium (`font-body`, `line-height: 1.5`) | Forms, rationales, logs, descriptions |
| **Dense Tables & Labels** | `11px`–`12px` SemiBold | Tactical unit rows, decision timelines, PACE tags |
| **Telemetry / Coords / Time** | `12px`–`14px` `font-mono` (`tabular-nums`) | Grid coordinates `(x, y)`, Ticks `0042 / 0180`, SnR %, Latency ms |
| **Micro Badges (Minimum)** | `10px` Bold (`letter-spacing: 0.06em`) | Role pills, Domain chips (`9px` eliminated across essential data) |

---

## 3. Spacing, Radii & Elevation Rules

- **Base Grid:** `4px` (`4`, `8`, `12`, `16`, `20`, `24px`).
- **Workspace Padding & Gaps:** `8px` panel gutters cleanly framing map, operations column, and bottom workspace.
- **Border Radius:** `--radius-sm: 4px` (buttons/badges/inputs), `--radius: 6px` (panels/cards), `--radius-lg: 10px` (modals).
- **Surface Restraint:** Replace harsh CRT scanlines, pulsing neon borders, and blinking text with crisp `1px solid var(--border)` hairline framing and subtle `0 4px 20px rgba(0, 0, 0, 0.45)` shadows.

---

## 4. Component Architecture & Patterns

### Top Command Header (`.cmd-header`)
- Two-band restrained layout (`cmd-header-top` utility strip + `cmd-nav` sub-navigation rail, keeping complete user display names and 7 role-filtered navigation items completely unclipped at `1280px`–`1920px`, collapsing cleanly into a mobile/tablet navigation drawer on `<= 1024px`).
- **Top Utility Strip (`.cmd-header-top`):** Left: Compact DSSC shield mark, `PS 26248 · Decision Trainer` identity, active scenario/room badge, live exercise status pill; Center: Simulation telemetry (`LIVE DATALINK` / `DISCONNECTED`, Tick counter `0012/0180`, compact progress bar, role-gated Play/Pause/Step/Complete controls); Right: Admin Ops trigger (`ADMIN`), non-truncated **User Identity Pill** (full display name + station callsign), **Settings** popover (`EN/हिंदी`, ARIA verbosity, Motion toggle, Audio mute), Logout, and Mobile Drawer trigger.
- **Desktop Sub-Navigation Rail (`.cmd-nav`):** `Dashboard`, `Training Hub`, `Briefing`, `Scenarios`, `Lobby`, `Replay`, `AAR Debrief` gated cleanly by role permissions.

### Collapsible White Cell Director Bar (`.director-dock`)
- **Collapsed Default (`40px` crisp bar):** Director Mode badge, Execution Status (`RUNNING`/`PAUSED`), Speed Pill (`1x`), Quick Pause/Resume, Quick Inject selector + trigger, AAR/Assessment shortcuts, and `Expand` toggle button.
- **Expanded Panel:** Clean 4-column grid: (1) Tick Rate (`0.5x` / `1x` / `2x` / `5x`), (2) Adversarial Injects (`Barrage EW Jam`, `Cyber Spoof`, `Sever Fiber`, `Haboob Storm`), (3) Exercise Execution (`Execute`, `Pause/Resume`, `Step`, `Complete Exercise`), (4) Faculty Tools (`Adaptive Engine`, `Assessment`, `Instructor Review`, `AAR Dossier`).

### Tactical Map Workspace (`.tactical-map-stage`)
- Receives `>= 60–75%` of vertical main canvas height by default (`CANVAS` / `SPLIT` / `TABLE` modes + **Fullscreen Toggle**).
- Interactive drag-pan (`mousedown`/`mousemove`), wheel & button zoom, Reset View, floating compact layer toggles (`Terrain`, `Comm Links`, `Routes`, `Friendly`, `Hostile`, `Labels`), uncluttered coordinates axis labels, anti-overlap offset labels, selected unit highlight reticle + anchored **Selected Unit Details Drawer** respecting role perception fences cleanly.

### Right-Side Operational Panel (`460px` on desktop, tabbed)
- **Role-Filtered Operational Tabs:**
  1. `Communications`: Network Health KPI bar (RF/SATCOM availability, avg latency, loss, degraded links) -> PACE P/A/C/E Matrix -> Active Channels -> Traffic summary & real log (Sent/Received/Pending/Dropped) -> Radio Composer preserving text on error.
  2. `Orders`: Quick Decision & Rationale Form + Live Orders History summary (`Committed`, `Confidence`, `Target`, `Tick`).
  3. `Diagnosis`: Outage root-cause triage, corroborating evidence, remediation, verified feedback.
  4. `Sit. Awareness` (`SA Probes`): Live pending SAGAT probes + completed probe scores/history.
  5. `Intelligence`: Operational picture summary, belief accuracy / divergence meter, active stale/spoof track counters.

### Structured Bottom Information Workspace (`.bottom-dock`, collapsible `220px` default)
- Tabs: `Live Unit Table` (search input, Friendly/Hostile/Stale filter pills, column sorting, pagination/windowing), `Event Timeline` (real persisted ticks/events), `Alerts` (grouped `Critical`, `Warning`, `Informational`), `Decision History`, `Communication History`.

---

## 5. Responsive Breakpoints & Accessibility

- **Desktop Wide (`>= 1440px`):** Map left (`1fr`), Side Ops Panel right (`460px`), Collapsible Bottom Dock (`220px`).
- **Compact Desktop / Laptop (`1025px–1439px`):** Map `1fr`, Side Ops Panel `400px`, single-row compact nav pills cleanly spaced.
- **Tablet (`641px–1024px`):** Side Ops stacks below Map cleanly; Director bar wraps cleanly into 2 columns; Bottom Dock scrolls horizontally (`overflow-x: auto`).
- **Mobile (`<= 640px`):** Hamburger navigation drawer, Map-first stack, Operations panel collapsible tabs/accordion below, `44px` touch targets, `0` horizontal page overflow.
- **Accessibility Baseline:** Explicit `<label>` associations, `2px solid var(--cyan-bright)` `:focus-visible` ring, semantic landmarks (`header`, `nav`, `main`, `aside`), `aria-live` polite/assertive announcers, keyboard modal `Escape` dismissal, `prefers-reduced-motion` support, and bilingual `en` / `hi` translation parity.
