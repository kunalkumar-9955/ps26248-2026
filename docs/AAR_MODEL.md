# DSSC After Action Review (AAR) Analytical Model & Metric Specification

**Document Identifier:** DSSC-AAR-SPEC-2026-V7  
**Classification:** RESTRICTED // DSSC EXERCISE EVALUATION  
**Standard:** PS 26248 Analytical Framework  
**Author:** Defence Services Staff College / Joint Warfare Cell  

---

## 1. Executive Summary & Purpose

The **PS 26248 AAR Analytics Engine** delivers an evidence-based, deterministic debriefing platform for multi-domain tactical exercises operating under degraded communication conditions. 

Its core mandate is to explain:
1. **What occurred** in ground-truth reality vs. what was communicated.
2. **What each participant received** across degraded, jammed, and severed radio/data links.
3. **What each participant believed** at the exact instant of command action.
4. **Which decisions were taken**, including rationale tags and recorded confidence.
5. **How process quality separates from mission outcome** (preventing hindsight outcome bias).
6. **Where training interventions and doctrine adjustments are required**.

> [!IMPORTANT]
> **Zero Fabrication Policy:** Every metric, trajectory, and evaluation quadrant is derived strictly from immutable SQLite event logs, message receipts, freeze-probe responses, and decision records. When data is absent (e.g. no decisions submitted or telemetry missing), the system explicitly displays `UNAVAILABLE` rather than extrapolating or synthesizing artificial metrics.

---

## 2. Core Mathematical Models & Metric Formulas

### 2.1 Decision Latency ($L_{\text{dec}}$)
Measures the response delay between the receipt of actionable situational telemetry (or alert trigger) and the timestamp of committed order/decision.

$$\bar{L}_{\text{dec}} = \frac{1}{N} \sum_{i=1}^N \Delta t_i \quad \text{where } \Delta t_i = t_{\text{decision}, i} - t_{\text{stimulus}, i}$$

- **Score Normalization:**
  $$S_{\text{latency}} = \max\left(0, \min\left(1, 1 - \frac{\bar{L}_{\text{dec}} - L_{\text{target}}}{L_{\text{max}} - L_{\text{target}}}\right)\right)$$
  - Default parameters: $L_{\text{target}} = 5.0\text{s}$, $L_{\text{max}} = 65.0\text{s}$.
- **Missing Data Handling:** If $N = 0$, $S_{\text{latency}} = \text{UNAVAILABLE}$ (fallback neutral for composite scoring: $0.75$).

### 2.2 Information Age at Decision Time ($A_{\text{info}}$)
Quantifies the staleness of telemetry relied upon by the decision-maker at the moment of execution.

$$\bar{A}_{\text{info}} = \frac{1}{N} \sum_{i=1}^N A_i$$

- **Staleness Decay Confidence Function (DetectionEngine):**
  $$S_{\text{freshness}} = \exp\left(-\lambda \cdot \bar{A}_{\text{info}}\right) \quad \text{where } \lambda = \frac{\ln(2)}{T_{\text{half-life}}}$$
  - For tactical VHF/tactical tracks: $T_{\text{half-life}} = 30.0\text{s}$.
- **Data Availability:** Recorded in `decisions.parameters_json` (`informationAgeSecs`). If unrecorded, marked `UNAVAILABLE`.

### 2.3 Confidence vs. Correctness (Calibration Gap $G_{\text{cal}}$)
Quantifies participant metacognitive calibration under cognitive friction. Prevents dangerous overconfidence in degraded domains.

$$G_{\text{cal}} = \frac{1}{N} \sum_{i=1}^N \left| C_i - O_i \right|$$

Where:
- $C_i \in [0, 1]$ is self-reported subjective confidence.
- $O_i \in \{0, 1\}$ is empirical correctness (e.g., diagnosis accuracy, probe ground truth, target designation validity).
- **Calibration Interpretation:**
  - $C_i \gg O_i$: **Hazardous Overconfidence** (High risk in EW/spoofing environments).
  - $C_i \ll O_i$: **Excessive Hesitation / Underconfidence**.
  - $|C_i - O_i| \le 0.15$: **Well-Calibrated Tactical Assessment**.

### 2.4 Situation-Awareness Probe Accuracy (SAGAT Heuristic)
Administered during freeze-frame probes across three Endsley levels:
- **Level 1 (Perception):** Position, identification, and current status of friendly/enemy units.
- **Level 2 (Comprehension):** Comm status, threat envelopes, degradation impact.
- **Level 3 (Projection):** Anticipated enemy maneuver, future comm loss, fuel/munition exhaustion.

$$\text{SA}_{\text{Level } k} = \frac{\sum_{j \in Q_k} \text{Score}_j}{|Q_k|}$$

$$\text{SA}_{\text{Composite}} = \sum_{k=1}^3 w_k \cdot \text{SA}_{\text{Level } k} \quad (w_1=0.40, w_2=0.35, w_3=0.25)$$

> [!NOTE]
> Labeled strictly as **Instructor-Adjustable Training Heuristics**. These provide empirical formative feedback for staff college exercises and do not claim clinical psychometric validation.

### 2.5 Outage Diagnosis Accuracy ($D_{\text{acc}}$)
Evaluates trainee ability to isolate communication failure root causes (e.g., Electronic Attack / Jamming vs. Terrain Masking vs. Physical Node Destruction vs. Cyber Spoofing).

$$D_{\text{acc}} = \frac{N_{\text{correct diagnoses}}}{N_{\text{completed diagnoses}}}$$

- **Diagnostic Overhead Metric:**
  $$\text{Cost}_{\text{diag}} = \sum \Delta t_{\text{tests}} + \sum \text{Risk}_{\text{introduced}}$$
  Reflects the delay and vulnerability induced while troubleshooting lost comms nets.

### 2.6 PACE Protocol Adherence ($P_{\text{adhere}}$)
Assesses timely and disciplined failover across Primary, Alternate, Contingency, and Emergency channels.

$$P_{\text{adhere}} = \min\left(1.0, \frac{N_{\text{valid PACE transitions}}}{N_{\text{required transitions}}}\right)$$

### 2.7 Shared Situation Awareness (Team SA Divergence $\Delta_{\text{SSA}}$)
Quantifies the divergence in spatial and tactical belief states between team roles (e.g., HQ Commander vs. Land Strike Commander vs. Maritime Officer).

$$\Delta_{\text{SSA}}(t) = \frac{1}{|E|} \sum_{e \in E} \left\| \mathbf{x}_{e}^{\text{HQ}}(t) - \mathbf{x}_{e}^{\text{Land}}(t) \right\|$$

Where $\mathbf{x}_{e}^{R}(t)$ is Role $R$'s estimated position vector for track $e$.
Total cumulative divergence area over exercise duration $T$:

$$\text{Area}_{\text{div}} = \int_0^T \Delta_{\text{SSA}}(t) \, dt \approx \sum_{t=0}^T \Delta_{\text{SSA}}(t) \cdot \Delta t$$

---

## 3. Process Versus Outcome: 4-Quadrant Framework

The central pedagogical doctrine of PS 26248 is the **strict decoupling of decision process quality from operational outcome**. In military command under degraded comms, a sound decision based on doctrine and disciplined verification may succumb to enemy luck or overwhelming force, while a reckless decision might succeed by sheer coincidence.

```
                         HIGH PROCESS QUALITY (Process Score >= 0.60)
                                      |
             QUADRANT II              |              QUADRANT I
         GOOD PROCESS / BAD OUTCOME   |      GOOD PROCESS / GOOD OUTCOME
         "Doctrinal Discipline in     |      "Mastery / Mission Success"
          Adverse Friction"           |      • Rigorous PACE execution
         • Sound source verification  |      • Validated diagnoses
         • Proper EMCON adherence     |      • Mission objectives achieved
         • Unfavorable external force |      • Low attrition / fratricide
                                      |
   -----------------------------------+-----------------------------------
                                      |
             QUADRANT IV              |             QUADRANT III
          BAD PROCESS / BAD OUTCOME   |      BAD PROCESS / GOOD OUTCOME
         "Systemic Breakdown"         |      "Dangerous Luck"
         • Stale data reliance        |      • Reckless kinetic orders
         • Unverified rumors taken    |      • Failure to verify targets
         • Failed diagnosis           |      • Succeeded due to favorable
         • Mission failure / losses   |        stochastic simulation roll
                                      |
                         LOW PROCESS QUALITY (Process Score < 0.60)
```

### Classification Rules & Thresholds:
1. **Quadrant I (`GOOD_PROCESS_GOOD_OUTCOME`):**  
   $\text{Process} \ge 0.60 \land \text{Outcome} \ge 0.60$
2. **Quadrant II (`GOOD_PROCESS_BAD_OUTCOME`):**  
   $\text{Process} \ge 0.60 \land \text{Outcome} < 0.60$
3. **Quadrant III (`BAD_PROCESS_GOOD_OUTCOME`):**  
   $\text{Process} < 0.60 \land \text{Outcome} \ge 0.60$
4. **Quadrant IV (`BAD_PROCESS_BAD_OUTCOME`):**  
   $\text{Process} < 0.60 \land \text{Outcome} < 0.60$
5. **Fallback State (`INSUFFICIENT_EVIDENCE`):**  
   Triggered if:
   - Zero decisions were recorded ($N_{\text{dec}} = 0$).
   - Exercise terminated prior to minimum evaluation ticks ($T < 10$).
   - Essential telemetry tables are empty.

---

## 4. Full Data Traceability Chain

Every data point rendered in the DSSC AAR debrief can be audited back to SQLite:

```mermaid
graph TD
  Session[Session & Scenario Version] --> Snapshot[Session Snapshots / State at Tick t]
  Session --> Events[Sim Events Log]
  Session --> Comms[Messages & Degradation Stages]
  
  Comms --> BelState[Participant Historical Belief State]
  Events --> Injects[Injects & Environmental Disruptions]
  
  BelState --> Dec[Participant Decision at Tick t]
  Comms --> Dec
  Dec --> Latency[Decision Latency & Info Age]
  
  Session --> Probes[SAGAT Freeze Probes & Responses]
  Session --> Diag[Comms Outage Diagnoses]
  
  Dec & Probes & Diag --> ProcScore[Process Scoring Engine]
  Snapshot & Events --> OutScore[Outcome Scoring Engine]
  
  ProcScore & OutScore --> AARReport[AAR Report Dossier v2.0]
  AARReport --> Annotations[Instructor Annotations & Overrides]
```

---

## 5. Security & Authorization Matrix for Analytics

| Resource / Section | Trainee | Directing Staff / Instructor | White Cell Director / Admin |
| :--- | :---: | :---: | :---: |
| Individual Report (Own) | Read | Read | Full |
| Individual Report (Other Trainee) | **Forbidden (403)** | Read | Full |
| Team SA & Divergence Analysis | Read (Summary) | Read (Full) | Full |
| Ground Truth at Decision Tick | **Hidden / Redacted** | Read | Full |
| Instructor Annotations | Read | Create / Edit / Delete | Full |
| Official PDF / CSV / JSON Export | Permitted (Filtered) | Full Export | Full Export |
