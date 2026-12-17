# PS 26248: Human Factors & Usability Engineering Report (Phase 10)

**Project:** Immersive Multi-Domain Decision-Making Trainer for Degraded Communication Environments  
**Date:** 2026-12-08

---

## 1. Pre-Phase 10 Usability Defects Resolved

Audit of existing components uncovered high-friction error loss and destructive-action hazards, all resolved in Phase 10:

| Area | Original Defect | Phase 10 Remediation |
| :--- | :--- | :--- |
| **Comms Draft Preservation** (`CommsTerminal.tsx`) | Message input was cleared unconditionally even when transmission failed or connection dropped, causing operator effort loss under time pressure. | Draft clears strictly after confirmed server ACK; failed submissions keep input text intact and emit an accessible `role="alert"` error banner + assertive screen-reader alert. |
| **Silent Error Swallowing** (`DiagnosisPanel.tsx`, `ProbeModal.tsx`, `AARModal.tsx`) | `catch (err)` blocks only logged to developer `console.error`, leaving trainees/instructors with no feedback on failed submissions or failed CSV/HTML exports. | Added explicit visible `role="alert"` error alerts with retry guidance while preserving form answers/drafts. |
| **Unconfirmed Destructive Delete** (`AdminOpsModal.tsx`) | Clicking Delete on a SQLite backup file immediately executed `DELETE /api/admin/backups/:filename` without confirmation. | Added inline irreversible-deletion confirmation card (`confirmDeleteFilename`) displaying exact target filename and explicit Cancel / Confirm buttons. |
| **Native Blocking Browser Popups** (`ScenarioEditorModal.tsx`) | Unsaved close triggered `window.confirm()`, and validation failures triggered `window.alert()`, blocking screen-reader ergonomics and keyboard control. | Replaced with inline accessible confirmation banner (`confirmDiscardOpen`) and structured `saveMessage` alert banners. |
| **Unsaved Curriculum Edits** (`CurriculumBuilderTab.tsx`) | Selecting another curriculum silently overwrote unsaved draft edits. | Tracks `isDirty` flag and intercepts item switching or modal closing with explicit Keep Editing / Discard confirmation (`pendingSwitchId`). |
| **Network & Auth Session Loss** (`App.tsx`, `SimulationContext.tsx`) | Dropped WebSocket connections or expired JWT tokens (`401`) failed silently mid-exercise. | Added sticky recoverable banners: `offlineBanner` (with manual **Reconnect Now** button leaving unsaved drafts intact) and `sessionExpiredBanner` (with **Sign In** action). |

---

## 2. Responsive & Multi-Viewport Engineering (`apps/web/src/index.css`)

- **Large Workstation (`1920x1080`) & Compact Laptop (`1366x768`, `1280x720`):** `.topbar` wraps cleanly below `1380px` (`height: auto; flex-wrap: wrap; row-gap: 6px`), avoiding clipped controls, while side panels adjust width cleanly (`390px`).
- **Tablet Portrait/Landscape (`<= 1024px`):** Workspace switches from fixed side-by-side to vertical stack (`.app-workspace { flex-direction: column }`, `html { overflow-y: auto }`), `.responsive-split` stacks into `1fr`, keeping map, comms, and decision consoles comfortably scrollable without horizontal page clipping.
- **Mobile Portrait (`<= 640px`):** `.modal-box` scales to `98vw` / `95vh`, topbar tickers and control groups wrap cleanly.
- **Text Zoom & Reduced Motion:** CSS uses flexible wrapping containers (`flex-wrap: wrap`, `minmax()` grid tracks) and honors both OS `prefers-reduced-motion: reduce` and the user-selectable header toggle (`Auto` / `Reduced` / `Full`), pausing radar canvas sweep motion when reduced.

---

## 3. Observed Limitations & Verification Scope

- Error handling, draft preservation paths, dialog structure, live table synchronization, CSS breakpoints, and contrast mathematics were verified across `@ps26248/web` Vitest tests (`5/5`) and Vite production builds (`tsc && vite build`).
- Interactive mouse/keyboard pixel verification across live Chrome viewports (`1920x1080` down to `390x844`) was **blocked** on the development host because `C:\Users\kunal\AppData\Local\Google\Chrome\User Data\DevToolsActivePort` is absent (`chrome://inspect/#remote-debugging` disabled). Live browser visual inspection remains pending workstation enablement or manual operator QA.
