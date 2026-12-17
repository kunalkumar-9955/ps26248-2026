# PS 26248: Localization & Multilingual Content Architecture (Phase 10)

**Project:** Immersive Multi-Domain Decision-Making Trainer for Degraded Communication Environments  
**Supported Locales:** English (`en`) · Hindi / हिन्दी (`hi`)  
**Date:** 2026-12-08

---

## 1. Architectural Principles

1. **Zero Hardcoded Single-Language Lock-In:** UI strings reside in strongly typed resource dictionaries (`apps/web/src/i18n/types.ts`, `en.ts`, `hi.ts`), consumed cleanly via `LocaleContext` (`useLocale().t(key)`).
2. **Canonical Invariance Across Languages:** Scenario IDs, `PACK-01`..`PACK-06` codes, role enums (`HQ_COMMANDER`, `LAND_COMMANDER`, etc.), PACE tiers (`PRIMARY`, `ALTERNATE`, `CONTINGENCY`, `EMERGENCY`), objective rubric formulas/operators/thresholds, PRNG seeds, and AAR scoring remain strictly language-independent. Switching languages never alters simulation state or score outcomes (`tests/phase10_localization.test.ts`).
3. **Database-Persisted Content & Preferences:** SQLite Schema Migration v5 stores user language preferences (`users.preferred_lang`) and multilingual training overlays (`training_exercises.translations_json`, `curriculums.translations_json`).
4. **Honest Fallback Transparency:** Missing translations fall back cleanly to authentic English source text accompanied by structured `translationMeta`:
   - `requestedLang`: `'en' | 'hi'`
   - `resolvedLocale`: `'en' | 'hi'`
   - `fallbackUsed`: `boolean`
   - `fallbackLocale`: `'en'`
   - `missingFields`: `string[]` (e.g. `["description", "preExerciseInstructions"]`)
   UI surfaces display an explicit `[EN Base]` / `[EN आधार]` badge whenever `fallbackUsed === true`, never inventing placeholder strings.

---

## 2. Database & API Layer (`@ps26248/schema`, `@ps26248/engine`, `@ps26248/sim-server`)

- **Schemas (`packages/schema/src/training.ts`):**
  - `SupportedLanguageSchema = z.enum(['en', 'hi'])`
  - `LocalizedObjectiveContentSchema`, `LocalizedRoleBriefingSchema`, `LocalizedExerciseTranslationSchema`, `LocalizedCurriculumTranslationSchema`, `TranslationMetaSchema`
- **Built-In Multilingual Packs (`packages/engine/src/training_packs_i18n.ts`):**
  - Complete Devanagari Hindi translations (`PACK_HINDI_TRANSLATIONS`, `applyHindiPackRoleBriefings`, `DEFAULT_CURRICULUM_HI_TRANSLATIONS`) for all 6 packs (`PACK-01`..`PACK-06`), all role briefings, and both default curriculums (`curr-dssc-foundations`, `curr-dssc-capstone`).
- **SQLite Migration v5 (`apps/sim-server/src/db.ts`):**
  - Added `users.preferred_lang TEXT NOT NULL DEFAULT 'en'`
  - Added `training_exercises.translations_json TEXT NOT NULL DEFAULT '{}'`
  - Added `curriculums.translations_json TEXT NOT NULL DEFAULT '{}'`
  - Auto-seeds/updates built-in pack and default curriculum Hindi overlays idempotently.
- **API Endpoints:**
  - `PUT /api/auth/preferences` (authenticated) — validates `language` in `['en', 'hi']`, persists in SQLite `users.preferred_lang`, and returns updated profile.
  - `GET /api/training/exercises`, `GET /api/training/exercises/:id`, `GET /api/training/curriculums`, `GET /api/training/curriculums/:id`, `GET /api/training/briefing/:targetId`, `GET /api/training/assessment/:sessionId` — accept `?lang=en|hi` (defaulting to authenticated `user.preferredLang`), apply `applyExerciseLocalization()` / `applyCurriculumLocalization()`, enforce staff redaction identically across languages, and preserve immutable `curriculum_versions` translation snapshots across edits.

---

## 3. Frontend Localization & Formatting (`apps/web/src/i18n/`, `LocaleContext.tsx`)

- **State & Sync:** Changing language updates `<html lang="en|hi">`, persists immediately in `localStorage` (`ps26248_lang`) so login screens stay localized, and calls `PUT /api/auth/preferences` whenever an authenticated token is present.
- **Locale-Aware Formatting (`formatLocaleDateTime`, `formatLocaleNumber`):** Formats dates, times, and numbers via `Intl.DateTimeFormat` and `Intl.NumberFormat` (`en-IN` / `hi-IN`) cleanly with safe fallbacks for missing values.
- **Bilingual Instructor Authoring (`CurriculumBuilderTab.tsx`):** Instructors can supply optional Hindi (`translations.hi`) fields alongside English base content directly when creating or editing draft curriculums.

---

## 4. Extending to Additional Languages

To add a third language (e.g., `ta` or `mr`):
1. Extend `SupportedLanguageSchema` in `packages/schema/src/training.ts` and `SupportedLocale` in `apps/web/src/i18n/types.ts`.
2. Duplicate `apps/web/src/i18n/en.ts` into `<lang>.ts` and register it in `apps/web/src/i18n/index.ts`.
3. Add `<lang>` entries to `PACK_HINDI_TRANSLATIONS` (or general `PACK_TRANSLATIONS`) and allow `<lang>` in `PUT /api/auth/preferences` and `?lang=` resolution.
4. Add dictionary-parity assertions in `apps/web/tests/phase10_a11y_i18n.test.tsx`.
