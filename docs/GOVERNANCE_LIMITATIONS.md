# PS 26248: Governance, Privacy & Compliance Known Limitations

**Project:** Immersive Multi-Domain Decision-Making Trainer for Degraded Communication Environments  
**Phase:** 13 — Data Governance, Auditability, Privacy & Compliance

---

## 1. Technical Threat-Model & Operational Limitations

1. **No Absolute Immutability Against Physical/OS-Root Database Compromise:**
   - Because `audit_logs` resides inside a single local SQLite WAL file (`node:sqlite`), application-layer APIs block `PUT/PATCH/DELETE` cleanly (`403`) and SHA-256 hash chaining (`prev_hash` + `seq_num` + `record_hash`) detects middle deletions, field alterations, and reordering. However, a host root/OS administrator with raw filesystem write privileges could replace the entire `.db` file or drop trailing rows unless operators periodically export signed audit bundles (`GET /api/admin/audit/export`) and store `headSeqNum` + `headHash` + `exportDigestSha256` on external immutable institutional media.
2. **Local Printable HTML PDF Conversion vs Native PDF Server Renderer:**
   - In keeping with zero-external-dependency air-gapped Node constraints, PDF output (`GET /api/aar/:sessionId/print`) renders an offline standards-compliant `@media print` HTML dossier invoking browser `Print to PDF` rather than embedding headless Chromium or external commercial PDF binary engines.
3. **Interactive Chromium/Edge Live UI Walk-Through Blocked on Build Host:**
   - Chrome DevTools MCP could not attach (`ENOENT: DevToolsActivePort` missing at `C:\Users\kunal\AppData\Local\Google\Chrome\User Data\DevToolsActivePort`) during Phase 13 browser QA checks against `http://127.0.0.1:3016`. React SSR UI component tests (`apps/web/tests/phase13_governance_ui.test.tsx`) and static Vite bundle builds passed cleanly; live mouse/keyboard multi-tab verification in desktop Chrome awaits enabling Chrome remote debugging or direct lab evaluation.
4. **No Claim of External Statutory Compliance or Accreditation:**
   - **Zero institutional certification, defense accreditation, or statutory legal compliance (e.g., MoD/GDPR/ISO-27001/NIST-800-53 ATO) is claimed.** Actual field certification requires independent institutional review.

---

## 2. Institutional Authority Sign-Offs Required Prior to Live Deployment

- Official institutional classification caveats and security handling banners (`PUBLIC`, `INTERNAL`, `RESTRICTED`, `INSTRUCTOR_ONLY`, `SYSTEM_SENSITIVE`).
- Statutory retention durations (`retention_policies` days) and formal Court-of-Inquiry / legal-hold governance procedures (`retention_holds`).
- Institutional privacy review verifying officer identity attributes (`username`, `rank`, `displayName`) satisfy DSSC / MoD administrative policies.
- Approval of LAN TLS termination architecture, OS host hardening, and off-system audit digest archival cadence (`backup_manager.ts` + external media).
