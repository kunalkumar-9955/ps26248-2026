# PS 26248: Final Demonstration Script (Repeatable Walkthrough)

**Application:** PS 26248 — Immersive Multi-Domain Decision-Making Trainer (`v1.15.0`)  
**Estimated Walkthrough Duration:** `20–25 minutes`  

> [!IMPORTANT]
> **Demo Data Separation Rule:** Perform demonstrations strictly on a dedicated demo database path (`DATABASE_PATH=./data/demo_trainer.db`) or tag demonstration rooms clearly as **`[DEMO]`** (e.g., `[DEMO] Cohort Alpha — Amber Corridor`) so demonstration evaluations never mix with live trainee assessment transcripts!

---

## Repeatable 18-Step Demonstration Workflow

### 1. System Startup & Health Verification
1. Configure isolated demo env: copy `.env.example` to `.env`, set `DATABASE_PATH=./data/demo_trainer.db`, `AI_ENABLED=false`, and a demo facility password.
2. Run `node scripts/db-init.mjs` (verify `schemaVersion: 8`, `seededUsers: 8`).
3. Start server cleanly (`start-server.bat`, `./start-server.sh`, or `node dist/index.js`) and confirm `node scripts/health-check.mjs` returns `OPERATIONAL` & `version: "1.15.0"`.

### 2. Instructor Login
4. Open browser Window A (`http://<server-ip>:3001`), authenticate as `director` (`INSTRUCTOR` role). Switch briefly between **EN / हिंदी** (`#btn-lang-toggle`) to demonstrate persisted bilingual UI & localized pack support cleanly, then keep preferred language.

### 3. Scenario Selection & Validation Inspection
5. Open **Scenarios** (`ScenarioLibraryModal`), inspect built-in scenarios or clone one cleanly as `[DEMO] Amber Corridor Showcase`, inspect the **Validation** tab (`0` blocking errors), run **Sandbox Playtest**, and click **Publish Immutable Version** (`v1`). Also inspect **Training Hub** (`#btn-training-hub`) -> **Packs** / **Curriculum Builder** to show versioned curriculum binding.

### 4. Training Room Creation
6. Open **Lobby** -> **Create Room**, name the room **`[DEMO] Joint Comms Exercise 01`**, select the published scenario + optional published Curriculum v1, limit `6` seats, click **Create Room**, and note the 6-character **Join Code** (e.g., `AMBER-4`).

### 5. Multiple Trainee Logins (Isolated Browser Windows / Profiles)
7. Open browser Window B (private/incognito session 1) and authenticate as `hq_cmd`.
8. Open browser Window C (private/incognito session 2) and authenticate as `land_cmd`.

### 6. Role Assignment
9. In Window B (`hq_cmd`), join `[DEMO] Joint Comms Exercise 01` via **Join Code** and confirm **`HQ_COMMANDER` (`TRIDENT-MAIN`)**.
10. In Window C (`land_cmd`), join the same room and confirm **`LAND_COMMANDER` (`BRAVO-LEAD`)** (optionally also assign a `cyber_ew` tab as `CYBER_EW_SPECIALIST`). Wait for Directing Staff to launch session.

### 7. Exercise Initialization
11. In Window A (`director`), launch simulation from Lobby -> confirm all windows show **`● DATALINK LIVE`** and **White Cell Director** sees ground-truth radar (`GROUND TRUTH TELEMETRY`). Click **Execute (`Play`)** in Header.

### 8. Communication Degradation
12. In Window A (**White Cell Controls**), trigger an `EW_JAMMING` / `CYBER_ATTACK` inject targeting the primary land datalink. Observe primary link SNR drop and `✕ DOWN / JAMMED` indicator activate cleanly.

### 9. Independent Operational Pictures (Belief-State Isolation)
13. Place Window A (`director` ground truth), Window B (`hq_cmd`), and Window C (`land_cmd`) side-by-side: show how ground truth displays true hostile EW coordinates cleanly to Directing Staff while trainee stations receive only locally detected/stale/contradictory belief tracks + `[!]` SA Divergence banners.

### 10. Message Delivery & PACE Failover
14. In Window C (`land_cmd`), send a radio message over **`PRIMARY`** (demonstrate packet delay/corruption/drop under EW jamming), then switch station PACE selector to **`ALTERNATE`** and resend critical traffic cleanly to `TRIDENT-MAIN` (`HQ_COMMANDER`).

### 11. Decisions & Rationale Capture
15. In Window C (`land_cmd`) **Decisions** tab, select `FREQUENCY_HOPPING`, rate **Confidence (`78%`)** and **Assessed Info Quality (`55%`)**, enter structured tactical rationale citing primary link degradation, and commit order cleanly. Open **Diagnosis** tab cleanly and submit verified cause + remediation evidence.

### 12. Situation-Awareness (SAGAT) Probes
16. In Window A (`director`), trigger a manual SA probe (or let scheduled tick inject trigger `ProbeModal`), answer cleanly in Window C (`land_cmd`), and confirm completion counts in White Cell view.

### 13. Instructor Monitoring & Adaptive Control
17. In Window A (**Training Hub -> `ADAPTIVE`** or **White Cell -> Adaptive Engine**), demonstrate deterministic rule-based difficulty evaluation (`AI_ENABLED=false`), approve a recommended difficulty adjustment or inject, and author a timestamped White Cell observation annotation.

### 14. Exercise Completion
18. In Window A, click **Complete Exercise (`#btn-complete-exercise`)** to freeze final tick state cleanly and compute immutable AAR scores/provenance (`aar_provenance`).

### 15. Historical Replay Across Perspectives
19. Use **Replay Timeline Bar** at the bottom in Window A (`OVERLORD-CTRL`) to scrub backward across ticks switching cleanly between Ground Truth and `BRAVO-LEAD`'s historical belief picture; verify in Window C (`land_cmd`) that trainee replay dropdown shows strictly `BRAVO-LEAD` (`403` blocked cross-perspective).

### 16. AAR Analysis (10 Indicators & 4-Quadrant Process-vs-Outcome)
20. Open **AAR Debrief (`#btn-aar-debrief`)** in Window A: review **Overview**, **Individual (10 Metrics with explicit `UNAVAILABLE` disclosures where applicable)**, **Process vs Outcome** quadrant justification, **Comms**, **SA Probes**, **Adaptive**, and confidential **Annotations**.

### 17. Report Export (CSV, JSON & Print Dossier)
21. On **AAR -> Export** tab, download **CSV** (`CURRICULUM VERSION` + provenance rows), **JSON** (`exportDigestSha256` 64-hex hash), and preview **Printable Dossier (`/print`)** cleanly.

### 18. Audit History & Integrity Verification Review
22. Log into an **`ADMIN`** session (`admin`), open **Admin Ops (`#btn-admin-ops`) -> Governance** (`AdminGovernancePanel`): confirm `CHAIN INTACT`, click **Verify Hash Chain**, filter events by `sessionId` showing `[DEMO]` exercise creation, injects, AAR export audit trail, and verified separation (confirmation that non-instructor `admin` receives `403` when attempting trainee AAR export!).
23. *(Post-demo cleanup)*: Delete temporary `./data/demo_trainer.db*` cleanly before switching back to production training DB.
