# PS 26248: Instructor Curriculum Builder & Immutable Versioning

**UI Components:** `apps/web/src/components/TrainingHubModal.tsx`, `apps/web/src/components/CurriculumBuilderTab.tsx`  
**Server Logic & Routes:** `apps/sim-server/src/training_manager.ts`, `apps/sim-server/src/routes/training.ts`

---

## 1. Curriculum Authoring Capabilities

Instructors (`INSTRUCTOR` / `ADMIN` / `WHITE_CELL_DIRECTOR` holding `MANAGE_CURRICULUM`) can manage structured training programs end-to-end inside SQLite:

1. **Create Program (`POST /api/training/curriculums`):** Define title, description, domain, difficulty preset (`BASELINE` | `CONTESTED` | `DENIED`), expected duration (minutes), intended participant roles, prerequisites, pre-exercise instructions, post-assessment questions, and ordered exercise references.
2. **Order & Edit Exercises (`PUT /api/training/curriculums/:id`):** Add registered exercises (built-in scenario packs or custom scenario exercises), reorder them (`↑` / `↓` updating `orderIndex`), set per-module pass thresholds (`requiredPassPct`), or remove entries.
3. **Publish Immutable Snapshots (`POST /api/training/curriculums/:id/publish`):**
   - Validates that the curriculum is not archived, contains `>= 1` exercise, and every referenced scenario passes `scenarioManager.validateScenario()`.
   - Stores a frozen JSON snapshot in `curriculum_versions` (`UNIQUE(curriculum_id, version)`).
4. **Duplicate, Archive, Restore, Search & Filter:**
   - Duplicate (`POST /api/training/curriculums/:id/duplicate`) clones a program into a fresh `DRAFT` `v1` without disturbing the original's published snapshots.
   - Archive (`POST .../archive`) marks programs inactive and blocks publishing until Restored (`POST .../restore`).
   - Search & filter supports keyword queries, status (`ALL`, `DRAFT`, `PUBLISHED`, `ARCHIVED`), domain, and difficulty.

---

## 2. Immutability & Versioning Rules

- **Direct Snapshot Mutation Blocked:** `PUT /api/training/curriculums/:id/versions/:version` unconditionally rejects callers with HTTP `403` (`Published curriculum version snapshots are strictly immutable`).
- **Copy-on-Edit Draft Versioning:** Modifying a previously published curriculum via `PUT /api/training/curriculums/:id` leaves all snapshots in `curriculum_versions` untouched, bumps `current_version` (`publishedVersion + 1`), and transitions working `status` back to `DRAFT`.
- **Trainee Isolation:** `GET /api/training/curriculums` and `GET /api/training/curriculums/:id` automatically withhold pure drafts and archived programs from trainees/observers; when a curriculum has an active published version while staff is preparing a `v2+` draft, non-staff users receive the immutable latest published snapshot (`isImmutableSnapshot: true`).

---

## 3. Built-In Seeded Programs

Two published `v1` starter curriculums are seeded idempotently via `createBuiltInDefaultCurriculums()`:
1. `curr-dssc-foundations` — **DSSC Course Module I: Contested C2 & Verification Foundations** (`PACK-01` -> `PACK-02` -> `PACK-03`, `CONTESTED`).
2. `curr-dssc-capstone` — **DSSC Joint Staff Exercise Series (Full 6-Pack Track)** (`PACK-01` .. `PACK-06`, `DENIED`).
