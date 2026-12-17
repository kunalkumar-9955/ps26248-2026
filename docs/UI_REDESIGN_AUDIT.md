# PS 26248: Complete UI/UX Redesign Pre-Implementation Audit

**Project:** Immersive Multi-Domain Decision-Making Trainer for Degraded Communication Environments  
**Institution:** Ministry of Defence / Defence Services Staff College (DSSC), Wellington  
**Audit Date:** 2026-12-09  
**Reference Build Inspected:** `apps/web/` (`Vite 5` + `React 18` + `lucide-react` + `apps/web/src/index.css`) paired with `apps/sim-server/` (`Fastify v4` + `@fastify/websocket` `ws` + `node:sqlite`)

---

## 1. Existing Frontend Architecture & Components

### State & Providers
- `apps/web/src/context/LocaleContext.tsx`: Manages `en` / `hi` translation state (`ps26248_lang`), announcement verbosity (`ALL` / `IMPORTANT_ONLY` / `MINIMAL`), reduced-motion preference (`auto` / `reduced` / `full`), localized number/date formatting, and syncs `PATCH /api/auth/me/language`.
- `apps/web/src/context/AnnouncerContext.tsx`: Renders accessible polite/assertive ARIA live regions (`sr-live-polite`, `sr-live-assertive`).
- `apps/web/src/context/SimulationContext.tsx`: Owns bearer token auth, room membership, live WebSocket `/ws/session` lifecycle (`AUTH` -> `AUTH_SUCCESS`, `BELIEF_TICK`, `GROUND_TRUTH_TICK`, `SESSION_META`, `ROOM_PRESENCE_UPDATE`, `EXERCISE_STATUS`, `PING`/`PONG`, exponential backoff reconnect + `REQUEST_SYNC`), replay state, scenario list, active probes, and AAR state.

### Components Inventory (`19` Components in `apps/web/src/components/`)
1. **Primary Workspace:** `Header.tsx`, `WhiteCellControls.tsx`, `TacticalMap.tsx`, `CommsTerminal.tsx`, `DecisionConsole.tsx`, `DiagnosisPanel.tsx`, `ReplayTimelineBar.tsx`
2. **Dialogs / Workflows:** `LoginModal.tsx`, `RoomLobbyModal.tsx`, `BriefingModal.tsx`, `TrainingHubModal.tsx`, `CurriculumBuilderTab.tsx`, `AdaptiveEngineTab.tsx`, `ScenarioLibraryModal.tsx`, `ScenarioEditorModal.tsx`, `ProbeModal.tsx`, `AARModal.tsx`, `AdminOpsModal.tsx`, `AdminGovernancePanel.tsx`

*(Note: Routing is modal/panel state-driven inside `App.tsx` + `SimulationContext` with a `MainLayout` workspace rather than multi-page URL router, supporting seamless real-time WebSocket continuity.)*

---

## 2. Existing User Roles & Permissions Matrix (Backend + Frontend)

| Role (`PlayerRole` / `systemRole`) | Authorized Operational View | Server-Enforced Restrictions |
| :--- | :--- | :--- |
| **`WHITE_CELL_DIRECTOR`** (`INSTRUCTOR`) | Ground Truth radar, all comm nodes/links, simulation timeline events, speed/play/pause/step/complete controls, immediate adversarial injects, Adaptive Engine, Assessment, Scenario & Curriculum publishing, all Replay perspectives, full AAR + annotations | Full facilitation scope |
| **`HQ_COMMANDER`** (`TRAINEE`) | Own belief picture, Joint HQ comms traffic & PACE links, operational directives, diagnosis, SAGAT probes, self-perspective Replay & self-scoped AAR | Denied Ground Truth, denied peer trainee perspectives/AARs (`403`), denied Director injects/playback |
| **`LAND_COMMANDER`** (`TRAINEE`) | Own ground-domain belief picture, ground comm traffic/PACE links, land maneuver/ECCM directives, diagnosis, SAGAT probes | Denied Ground Truth & peer perspectives (`403`) |
| **`AIR_CONTROLLER`** (`TRAINEE`) | Own air/CAS belief picture, air comms & radar degradation state, CAP/joint-fires orders, diagnosis, SAGAT probes | Denied Ground Truth & peer perspectives (`403`) |
| **`MARITIME_OFFICER`** / **`CYBER_EW_SPECIALIST`** (`TRAINEE`) | Station-specific naval or EW/cyber perception, network interference diagnostics, PACE routing & orders | Denied Ground Truth & peer perspectives (`403`) |
| **`OBSERVER`** (`OBSERVER`) | Read-only monitoring, timeline summaries, non-individual session metrics | Denied tactical order/msg/diagnosis/probe writes (`403`), denied private trainee radio traffic & individual grades |
| **`ADMIN`** (`ADMIN`) | System telemetry (`AdminOpsModal`), user lifecycle, SQLite WAL backups/restores, audit hash ledger, retention holds | Denied classroom tactical decisions/diagnoses/probes & private AARs unless explicitly enrolled as instructor (`P13`/`P14-DEF-01`) |

---

## 3. Visual, Layout, Responsive & UX Problems Audited

1. **Overloaded Top Header (`Header.tsx` & `.topbar`):**
   - Cramps `16+` disparate controls (brand badges, scenario title, room code, datalink indicator, tick progress, play/pause/step/complete, EN/HI switcher, screen-reader verbosity select, motion toggle, user display name, callsign pill, Training Hub, Briefing, Scenarios, Lobby, Sound mute, AAR Debrief, Logout) into a single flex row.
   - `currentUser.displayName` is clamped to `maxWidth: 200`, frequently clipping officer rank & surname.
   - Tiny `9px`–`10px` badges and excessive `text-shadow` / border glows crowd readability.
2. **Oversized, Non-Collapsible White Cell Panel (`WhiteCellControls.tsx` & `.whitecell-bar`):**
   - Steals `~110px` of permanent vertical viewport above the tactical map when active.
   - Uses magenta/rose `"GOD MODE"` visual styling instead of disciplined C2 command-center styling.
   - Lacks compact collapse/expand state to reclaim vertical tactical map real estate during live observation.
3. **Under-Sized Tactical Map (`TacticalMap.tsx` & `.map-split-layout`):**
   - `grid-template-rows: minmax(220px, 1fr) minmax(190px, 42%)` forces the canvas to share vertical space equally with an embedded table by default, crushing map visibility.
   - Canvas defines `pan` state yet omits mouse-drag panning handlers, fails to draw ground-truth / belief **comm links** or terrain sector grid overlay, lacks force/layer visibility filters (Friendly / Hostile / Comm Links / Terrain / Labels), lacks full-screen mode, and draws labels right beside markers with occasional overlap.
4. **Cramped Right-Side Operations Column (`.app-side-col` & `CommsTerminal` / `DecisionConsole` / `DiagnosisPanel`):**
   - Fixed `width: 440px` houses only `3` tabs (`Comms Net`, `Orders`, `Diagnosis`) with zero **Situation Awareness (SAGAT)** tab, zero **Intelligence / Divergence Summary** tab, and zero structured list of committed active/pending orders (only a raw form).
   - `CommsTerminal` blends link health into tiny `10px` tiles, lacks PACE status strip (`P / A / C / E`), lacks delivery traffic breakdown (Sent / Received / Pending / Dropped counts), and applies continuous `.msg-text--jammed` `flicker` animation which harms readability and accessibility.
5. **Unstructured Bottom Data Area:**
   - Currently buried inside `TacticalMap.tsx` as a plain unsearchable table with no tabs for **Live Unit Table** (sort/filter/search), **Event Timeline**, **Alerts (Critical / Warning / Informational)**, **Decision History**, or **Communication History**.
6. **Inconsistent Dashboard Presentation Across Roles:**
   - Currently White Cell Director sees `WhiteCellControls`, while `HQ_COMMANDER`, `LAND_COMMANDER`, `AIR_CONTROLLER`, and `OBSERVER` see near-identical layouts without role-tailored operational headers, read-only Observer workspace guards, or domain-focused panel emphasis.
7. **Excessive Neon / Tiny Text / Modal Polish:**
   - `index.css` mixes `9px` micro-text, `.crt-overlay`, neon `box-shadow` halos, and inconsistent modal form layouts (`ScenarioLibraryModal`, `ScenarioEditorModal`, `TrainingHubModal`, `RoomLobbyModal`, `AARModal`).
   - `.panel::before/::after` corner ticks collide slightly with panel headers cleanly when rounded/elevated.
8. **Transport Accuracy Note:**
   - System uses `@fastify/websocket` (`ws`), NOT `Socket.IO`; audit confirms exact preservation of all `/ws/session` JSON frame contracts (`AUTH`, `PING`, `REQUEST_SYNC`, `BELIEF_TICK`, `GROUND_TRUTH_TICK`, `SESSION_META`, `EXERCISE_STATUS`).

---

## 4. Reuse vs Redesign Classification

- **Reusable Core Logic (Keep Intact):** All React Contexts (`SimulationContext`, `LocaleContext`, `AnnouncerContext`), `i18n/{en,hi}.ts`, `utils/audio.ts`, `types.ts`, all `/api/**` fetch payloads, and all WS frame handlers.
- **Targeted Architectural Additions:**
  - `src/components/BottomWorkspace.tsx`: New collapsible/tabbed bottom intelligence & telemetry dock (`Live Unit Table` with search/filter/sort + `Event Timeline` + `Alerts` + `Decision History` + `Communication History`) syncing real REST + WS state.
  - `src/components/SituationAwarenessPanel.tsx` & `src/components/IntelligenceSummaryPanel.tsx`: New right-side operational tabs backed cleanly by `/api/probes/:id` and live belief/ground-truth divergence & intelligence freshness telemetry.
  - `src/components/ui/`: Reusable restrained military UI primitives (MetricCard, StatusBadge, SectionHeader, EmptyState) unified via `docs/DESIGN.md` design tokens.
- **Full Redesign Scope:** `index.css`, `Header.tsx`, `WhiteCellControls.tsx`, `TacticalMap.tsx`, `CommsTerminal.tsx`, `DecisionConsole.tsx`, `DiagnosisPanel.tsx`, `ReplayTimelineBar.tsx`, `App.tsx` (role-specific dashboards & mobile drawer), and visual/spacing unification across `AARModal`, `ScenarioLibraryModal`, `ScenarioEditorModal`, `TrainingHubModal`, `CurriculumBuilderTab`, `RoomLobbyModal`, `AdminOpsModal`, `BriefingModal`, `ProbeModal`, `LoginModal`.

---

## 5. External Tooling Check (Phase 2 Requirement)
- Checked Antigravity Marketplace (`search_marketplace`) and local workspace/node dependencies for **UI/UX Pro Max** and **21st.dev**: neither external plugin/library is installed or available offline. Implementation strictly uses our self-contained Vanilla CSS Custom Property design system + bundled `lucide-react` icons with zero external CDN runtime dependencies.
