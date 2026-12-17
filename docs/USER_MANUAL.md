# PS 26248: User Manual (Trainees & Observers)

**Application:** PS 26248 — Immersive Multi-Domain Decision-Making Trainer for Degraded Communication Environments  
**Release Version:** `1.15.0`  
**Audience:** Military Officers, Trainee Station Operators, and Evaluator Observers (`TRAINEE` / `OBSERVER`)

---

## 1. Account Login & Authentication Gate

1. Open the hosted training portal (`http://<server-ip>:3001` or LAN HTTPS URL provided by Directing Staff).
2. On first access, the **Authentication Gate** modal (`LoginModal`) prompts for your **Officer Username** and **Security Passcode**.
3. Switch interface language at any time using **EN / हिंदी** on the login header or top navigation bar. Your preference saves cleanly to your officer profile (`users.preferred_lang`) via `PATCH /api/auth/me/language` so it follows across devices and restarts.
4. Click **AUTHENTICATE & ENTER OPERATIONS** (`#btn-authenticate`). Roles and permissions are strictly enforced server-side — trainees cannot elevate privileges from browser controls.
5. Click the **Logout** icon (`#btn-logout`) cleanly when stepping away to revoke your active bearer token.

---

## 2. Dashboard Navigation & Accessibility Controls

The top bar (`Header`) provides:
- **Datalink Status & Tick Progress Bar:** Displays `● DATALINK LIVE` / `✕ DATALINK OFFLINE` and current simulation ticks (`0000 / 600`).
- **Accessibility Controls:**
  - **Skip Link:** Press `Tab` from page load to reveal the `#main-workspace` skip-to-content link.
  - **Language Toggle (`#btn-lang-toggle`):** Switches live UI labels, formatted numbers, and localized training packs between English (`en`) and Hindi (`hi`).
  - **Screen-Reader Announcement Verbosity (`#select-a11y-verbosity`):** Choose `ALL`, `IMPORTANT_ONLY` (default), or `MINIMAL` for ARIA live announcements.
  - **Motion Preference (`#btn-motion-toggle`):** Cycle between `Auto (OS)` (`prefers-reduced-motion`), `Reduced Motion`, and `Full Motion`.
- **Utility Buttons:**
  - **Training Hub (`#btn-training-hub`):** View training scenario packs and personal attempt history.
  - **Briefing (`#btn-role-briefing`):** Inspect commander's intent, doctrinal context, and role instructions.
  - **Scenario Library:** Browse authorized training scenarios (read-only for trainees).
  - **Room Lobby:** Join an exercise room and verify station assignments.
  - **Audio Alert Mute:** Toggle tactical sound cues.
  - **AAR Debrief (`#btn-aar-debrief`):** Review authorized After-Action Review debrief data.

---

## 3. Joining a Training Session & Roles

1. Open the **Multiplayer Room Lobby** (`Lobby` header button).
2. Under the **Join Room** tab, enter the 6-character **Tactical Join Code** assigned by Directing Staff and pick your available trainee station role:
   - `HQ_COMMANDER` (`TRIDENT-MAIN`) — Operational synchronization & commander's intent
   - `LAND_COMMANDER` (`BRAVO-LEAD`) — Ground maneuver & strike coordination
   - `AIR_CONTROLLER` (`EAGLE-EYE`) — CAS / ISR airspace coordination
   - `MARITIME_OFFICER` (`TRITON-ACT`) — Fleet & littoral coordination
   - `CYBER_EW_SPECIALIST` (`SPECTRE-EW`) — EW spectrum monitoring & outage diagnosis
   - *(Instructors use `WHITE_CELL_DIRECTOR` / `OVERLORD-CTRL`; observers remain read-only on `OBSERVER-DS`)*
3. Wait for Directing Staff to start the session. During active simulation, each station operates independently — one operator's UI drop or lag never blocks teammates.

---

## 4. Using the Tactical Map & Belief-State Awareness

- The left workspace panel (`TacticalMap`) renders **only your own station's believed operational picture** — server-side belief filtering ensures trainees never receive uncorrupted Directing Staff ground truth.
- Non-color symbols distinguish unit status clearly for colorblind and screen-reader users alongside spatial cues:
  - `■ BLUE` (Friendly assets), `◆ RED` (Hostile tracks), `⚠ STALE` (Ageing or contradictory track reports), and explicit `✓ UP` / `✕ DOWN / JAMMED` link indicators.
- An **Accessible Track Table** mirrors map coordinates `(x, y)` cleanly for keyboard and screen-reader navigation.
- Watch for the **SA Divergence Warning Banner** (`[!]`) above the map whenever your local belief confidence diverges significantly (`> 40%`) from fresh multi-source reporting.

---

## 5. Communication & PACE Failover (`Comms Net` Tab)

1. Switch to **Comms Net** (`CommsTerminal`) on the right workspace pane.
2. Select target **Recipient Role**, select your **PACE Tier** (`PRIMARY`, `ALTERNATE`, `CONTINGENCY`, `EMERGENCY`), compose concise traffic, and transmit.
3. Under EW jamming, burst packet loss, or Cyber compromise:
   - Links degrade (`DEGRADED` / `DOWN / JAMMED`), introduce delay/garbling, or drop traffic.
   - Monitor link SNR/reliability telemetry (`✓ UP` vs `✕ DOWN / JAMMED`) and proactively shift your node to **ALTERNATE** / **CONTINGENCY** / **EMERGENCY** PACE channels cleanly.
   - Maintain **EMCON discipline** when ordered (`ACTIVE`, `REDUCED`, `SILENT`).

---

## 6. Operational Decisions & Rationale (`Decisions` Tab)

1. Open the **Decisions** tab (`DecisionConsole`).
2. Select your **Operational Directive Type** and target unit (if applicable).
3. Record honest **Decision Confidence** and **Assessed Information Quality** slider values (`aria-valuetext` announces percentages cleanly).
4. Enter structured **Tactical Rationale & Corroborating Evidence** (explaining why you acted or mitigated stale/conflicting reports), then commit. Duplicate submissions caused by brief reconnect retries are automatically deduplicated via `clientEventId`.

---

## 7. Situation Diagnosis & SAGAT Probes

- **Communications & Anomaly Diagnosis (`Diagnosis` Tab / `DiagnosisPanel`):** When links fail, spoof phantom tracks, or exhibit asymmetric packet drops, log suspected root causes (`#diag-cause`: e.g., EW jamming, Cyber spoofing, terrain masking, hardware fault), empirical evidence (`#diag-evidence`), and remediation steps (`#diag-remediation`).
- **Situation Awareness (SAGAT) Probes (`ProbeModal`):** When triggered during the exercise, answer concise perception/comprehension/projection questions cleanly before the probe timer closes. If a momentary HTTP network error occurs, your entered probe answers remain preserved cleanly so you can retry immediately (`P14-DEF-05`).

---

## 8. Replay, Training History & AAR Review

- **Replay Timeline Bar (`ReplayTimelineBar`):** After an exercise enters Replay/Completed mode, trainees can seek across saved simulation ticks (`Step` / scrub slider) strictly from their **own role perspective**. Cross-role trainee perspectives are disabled cleanly in both the dropdown and API (`403`).
- **After Action Review (`AARModal`):** Open **AAR Debrief** (`#btn-aar-debrief`) to review your own Individual Performance Metrics (including explicit `UNAVAILABLE` states whenever zero records exist for a metric), Process-vs-Outcome Quadrant classification, Decision Timeline, and allowed CSV/JSON/Print dossier exports. Peer trainees' private dossiers and White Cell annotations marked instructor-only remain restricted.
- **Training Hub (`History` Tab):** Inspect your longitudinal attempt scores and post-exercise reflections across previous exercises.
