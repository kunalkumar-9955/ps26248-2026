import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createApp } from '../src/app.js';
import { reopenDatabase, closeDatabase } from '../src/db.js';
import { sessionManager } from '../src/session_manager.js';
import { authService } from '../src/auth/service.js';
import { loginRateLimiter } from '../src/auth/crypto.js';

const DEVANAGARI_RE = /[\u0900-\u097F]/;

describe('Phase 10: Multilingual Localization, Persisted Language Preferences, Fallback Metadata & Historical Versions', () => {
  let tempRoot: string;
  let dbPath: string;
  let app: any;

  let directorToken: string;
  let landToken: string;
  let hqToken: string;

  let customCurriculumId: string;
  let pack1Id: string;
  let pack1RoomId: string;
  let pack1SessionId: string;

  beforeAll(async () => {
    loginRateLimiter.clearAll();
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ps26248-phase10-'));
    dbPath = path.join(tempRoot, 'phase10_loc.db');
    reopenDatabase(dbPath);
    sessionManager.init();
    app = await createApp({ enableStatic: false });

    directorToken = authService.authenticateUser({ username: 'director', password: 'dssc2026' })!.token;
    landToken = authService.authenticateUser({ username: 'land_cmd', password: 'dssc2026' })!.token;
    hqToken = authService.authenticateUser({ username: 'hq_cmd', password: 'dssc2026' })!.token;
  });

  afterAll(async () => {
    sessionManager.stopAllTimers();
    await app.close();
    closeDatabase();
    try {
      fs.rmSync(tempRoot, { recursive: true, force: true });
    } catch {}
  });

  it('1. Persists officer language preference in SQLite, survives token/DB reopen, and rejects invalid preferences', async () => {
    // Unauthenticated request rejected
    const unauthRes = await app.inject({
      method: 'PUT',
      url: '/api/auth/preferences',
      payload: { language: 'hi' },
    });
    expect(unauthRes.statusCode).toBe(401);

    // Unsupported language rejected
    const badRes = await app.inject({
      method: 'PUT',
      url: '/api/auth/preferences',
      headers: { authorization: `Bearer ${landToken}` },
      payload: { language: 'fr' },
    });
    expect(badRes.statusCode).toBe(400);

    // Update land_cmd preference to 'hi'
    const okRes = await app.inject({
      method: 'PUT',
      url: '/api/auth/preferences',
      headers: { authorization: `Bearer ${landToken}` },
      payload: { language: 'hi' },
    });
    expect(okRes.statusCode).toBe(200);
    const okBody = JSON.parse(okRes.body);
    expect(okBody.preferredLang).toBe('hi');
    expect(okBody.user.preferredLang).toBe('hi');

    // GET /api/auth/me reflects persisted preference
    const meRes = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { authorization: `Bearer ${landToken}` },
    });
    expect(meRes.statusCode).toBe(200);
    expect(JSON.parse(meRes.body).user.preferredLang).toBe('hi');

    // Fresh login after server/DB reopen retains 'hi' from SQLite
    await app.close();
    sessionManager.stopAllTimers();
    closeDatabase();

    reopenDatabase(dbPath);
    sessionManager.init();
    app = await createApp({ enableStatic: false });

    const reLogin = authService.authenticateUser({ username: 'land_cmd', password: 'dssc2026' })!;
    landToken = reLogin.token;
    expect(reLogin.user.preferredLang).toBe('hi');

    // Refresh director & hq tokens against reopened session state
    directorToken = authService.authenticateUser({ username: 'director', password: 'dssc2026' })!.token;
    hqToken = authService.authenticateUser({ username: 'hq_cmd', password: 'dssc2026' })!.token;
  });

  it('2. Delivers localized Hindi content for all 6 packs & curriculums while keeping metrics/identifiers invariant', async () => {
    const enRes = await app.inject({
      method: 'GET',
      url: '/api/training/exercises?packsOnly=true&lang=en',
      headers: { authorization: `Bearer ${directorToken}` },
    });
    expect(enRes.statusCode).toBe(200);
    const enPacks = JSON.parse(enRes.body).exercises;
    expect(enPacks.length).toBe(6);

    // Request with omitted ?lang using land_cmd whose preferred_lang === 'hi'
    const hiDefaultRes = await app.inject({
      method: 'GET',
      url: '/api/training/exercises?packsOnly=true',
      headers: { authorization: `Bearer ${landToken}` },
    });
    expect(hiDefaultRes.statusCode).toBe(200);
    const hiPacks = JSON.parse(hiDefaultRes.body).exercises;
    expect(hiPacks.length).toBe(6);

    for (const hiPack of hiPacks) {
      const enPack = enPacks.find((e: any) => e.id === hiPack.id)!;
      expect(DEVANAGARI_RE.test(hiPack.title)).toBe(true);
      expect(DEVANAGARI_RE.test(hiPack.description)).toBe(true);
      expect(hiPack.translationMeta.requestedLang).toBe('hi');
      expect(hiPack.translationMeta.fallbackUsed).toBe(false);
      // Canonical identifiers & scoring logic MUST stay identical across languages
      expect(hiPack.packCode).toBe(enPack.packCode);
      expect(hiPack.scenarioId).toBe(enPack.scenarioId);
      expect(hiPack.difficultyPreset).toBe(enPack.difficultyPreset);
      expect(hiPack.learningObjectives.map((l: any) => ({
        id: l.id, metric: l.metric, operator: l.operator, threshold: l.threshold, weight: l.weight,
      }))).toEqual(enPack.learningObjectives.map((l: any) => ({
        id: l.id, metric: l.metric, operator: l.operator, threshold: l.threshold, weight: l.weight,
      })));
      // Trainee RBAC must remain enforced even when requested in Hindi
      expect(hiPack.instructorGuidance).toContain('RESTRICTED');
      expect(hiPack.timedInjectsSummary).toEqual([]);
    }

    pack1Id = enPacks.find((e: any) => e.packCode === 'PACK-01').scenarioId;

    // Default curriculums should also return full Hindi content cleanly
    const hiCurrRes = await app.inject({
      method: 'GET',
      url: '/api/training/curriculums?lang=hi',
      headers: { authorization: `Bearer ${directorToken}` },
    });
    expect(hiCurrRes.statusCode).toBe(200);
    const hiCurriculums = JSON.parse(hiCurrRes.body).curriculums;
    expect(hiCurriculums.length).toBeGreaterThanOrEqual(2);
    for (const curr of hiCurriculums.filter((c: any) => c.id.startsWith('curr-dssc-'))) {
      expect(DEVANAGARI_RE.test(curr.title)).toBe(true);
      expect(DEVANAGARI_RE.test(curr.description)).toBe(true);
      expect(curr.translationMeta.fallbackUsed).toBe(false);
    }
  });

  it('3. Exposes explicit English fallback & missingFields metadata on partial custom Hindi translations, and preserves immutable version snapshots', async () => {
    const p1Res = await app.inject({
      method: 'GET',
      url: '/api/training/exercises?packsOnly=true&lang=en',
      headers: { authorization: `Bearer ${directorToken}` },
    });
    const p1 = JSON.parse(p1Res.body).exercises.find((e: any) => e.packCode === 'PACK-01');

    // Create curriculum with ONLY Hindi title (no Hindi description or preExerciseInstructions)
    const createRes = await app.inject({
      method: 'POST',
      url: '/api/training/curriculums',
      headers: { authorization: `Bearer ${directorToken}` },
      payload: {
        title: 'Bilingual Test Course Version 1',
        description: 'Authentic English curriculum description for partial translation test.',
        domain: 'DEGRADED_COMMUNICATION',
        difficultyPreset: 'CONTESTED',
        expectedDurationMinutes: 45,
        intendedRoles: ['HQ_COMMANDER', 'LAND_COMMANDER'],
        prerequisites: ['English prerequisite item'],
        preExerciseInstructions: 'English pre-exercise brief checklist.',
        postAssessmentQuestions: ['English debrief question 1'],
        exercises: [{ orderIndex: 0, exerciseId: p1.id, scenarioId: p1.scenarioId, requiredPassPct: 65 }],
        translations: {
          hi: {
            title: 'द्विभाषी पाठ्यक्रम संस्करण एक',
          },
        },
      },
    });
    expect(createRes.statusCode).toBe(200);
    const created = JSON.parse(createRes.body).curriculum;
    customCurriculumId = created.id;

    // Fetch draft in Hindi: should return Hindi title, English fallback body, fallbackUsed=true & missingFields list
    const partialHiRes = await app.inject({
      method: 'GET',
      url: `/api/training/curriculums/${customCurriculumId}?lang=hi`,
      headers: { authorization: `Bearer ${directorToken}` },
    });
    expect(partialHiRes.statusCode).toBe(200);
    const partialHi = JSON.parse(partialHiRes.body).curriculum;
    expect(partialHi.title).toBe('द्विभाषी पाठ्यक्रम संस्करण एक');
    expect(partialHi.description).toBe('Authentic English curriculum description for partial translation test.');
    expect(partialHi.translationMeta.fallbackUsed).toBe(true);
    expect(partialHi.translationMeta.fallbackLocale).toBe('en');
    expect(partialHi.translationMeta.missingFields).toEqual(
      expect.arrayContaining(['description', 'preExerciseInstructions', 'prerequisites', 'postAssessmentQuestions'])
    );

    // Publish v1
    const pub1Res = await app.inject({
      method: 'POST',
      url: `/api/training/curriculums/${customCurriculumId}/publish`,
      headers: { authorization: `Bearer ${directorToken}` },
      payload: { changeNotes: 'Published v1 bilingual snapshot' },
    });
    expect(pub1Res.statusCode).toBe(200);
    expect(JSON.parse(pub1Res.body).publishedVersion).toBe(1);

    // Update draft to v2 with updated Hindi & English titles and publish v2
    const updateRes = await app.inject({
      method: 'PUT',
      url: `/api/training/curriculums/${customCurriculumId}`,
      headers: { authorization: `Bearer ${directorToken}` },
      payload: {
        title: 'Bilingual Test Course Version 2',
        translations: {
          hi: {
            title: 'द्विभाषी पाठ्यक्रम संस्करण दो',
            description: 'अब हिंदी विवरण उपलब्ध है।',
          },
        },
      },
    });
    expect(updateRes.statusCode).toBe(200);

    const pub2Res = await app.inject({
      method: 'POST',
      url: `/api/training/curriculums/${customCurriculumId}/publish`,
      headers: { authorization: `Bearer ${directorToken}` },
      payload: { changeNotes: 'Published v2 with Hindi description' },
    });
    expect(pub2Res.statusCode).toBe(200);
    expect(JSON.parse(pub2Res.body).publishedVersion).toBe(2);

    // Query historical v1 in Hindi -> MUST preserve v1 title and v1 fallback behavior!
    const v1HiRes = await app.inject({
      method: 'GET',
      url: `/api/training/curriculums/${customCurriculumId}?version=1&lang=hi`,
      headers: { authorization: `Bearer ${directorToken}` },
    });
    expect(v1HiRes.statusCode).toBe(200);
    const v1Hi = JSON.parse(v1HiRes.body).curriculum;
    expect(v1Hi.title).toBe('द्विभाषी पाठ्यक्रम संस्करण एक');
    expect(v1Hi.description).toBe('Authentic English curriculum description for partial translation test.');
    expect(v1Hi.translationMeta.fallbackUsed).toBe(true);

    // Query v2 in Hindi -> reflects v2 updated Hindi title & description
    const v2HiRes = await app.inject({
      method: 'GET',
      url: `/api/training/curriculums/${customCurriculumId}?version=2&lang=hi`,
      headers: { authorization: `Bearer ${directorToken}` },
    });
    expect(v2HiRes.statusCode).toBe(200);
    const v2Hi = JSON.parse(v2HiRes.body).curriculum;
    expect(v2Hi.title).toBe('द्विभाषी पाठ्यक्रम संस्करण दो');
    expect(v2Hi.description).toBe('अब हिंदी विवरण उपलब्ध है।');
  });

  it('4. Delivers role-scoped Hindi briefings & consistent numerical assessment scores across languages', async () => {
    // Create lobby room bound to PACK-01
    const roomRes = await app.inject({
      method: 'POST',
      url: '/api/rooms',
      headers: { authorization: `Bearer ${directorToken}` },
      payload: {
        name: 'Phase 10 Bilingual Eval Room',
        scenarioId: pack1Id,
        participantLimit: 4,
        exerciseId: 'ex-pack-01',
      },
    });
    expect(roomRes.statusCode).toBe(200);
    const room = JSON.parse(roomRes.body).room;
    pack1RoomId = room.id;

    await app.inject({
      method: 'POST',
      url: '/api/rooms/join',
      headers: { authorization: `Bearer ${hqToken}` },
      payload: { joinCode: room.joinCode },
    });
    await app.inject({
      method: 'POST',
      url: '/api/rooms/join',
      headers: { authorization: `Bearer ${landToken}` },
      payload: { joinCode: room.joinCode },
    });

    // Role-scoped briefing in Hindi for land_cmd (default user preference 'hi')
    const hiBriefRes = await app.inject({
      method: 'GET',
      url: `/api/training/briefing/ex-pack-01?roomId=${pack1RoomId}`,
      headers: { authorization: `Bearer ${landToken}` },
    });
    expect(hiBriefRes.statusCode).toBe(200);
    const hiBrief = JSON.parse(hiBriefRes.body).briefing;
    expect(hiBrief.assignedRole).toBe('LAND_COMMANDER');
    expect(hiBrief.instructorGuidance).toBeUndefined();
    expect(hiBrief.allRoleBriefings).toBeUndefined();
    expect(DEVANAGARI_RE.test(hiBrief.briefing.authorizedSituation)).toBe(true);
    expect(DEVANAGARI_RE.test(hiBrief.briefing.commsProcedures)).toBe(true);

    // Explicit ?lang=en override works cleanly
    const enBriefRes = await app.inject({
      method: 'GET',
      url: `/api/training/briefing/ex-pack-01?roomId=${pack1RoomId}&lang=en`,
      headers: { authorization: `Bearer ${landToken}` },
    });
    expect(enBriefRes.statusCode).toBe(200);
    const enBrief = JSON.parse(enBriefRes.body).briefing;
    expect(enBrief.briefing.commsProcedures).toContain('Primary:');

    // Ready up & launch room session to test localized assessment
    await app.inject({
      method: 'POST',
      url: `/api/rooms/${pack1RoomId}/ready`,
      headers: { authorization: `Bearer ${hqToken}` },
      payload: { isReady: true },
    });
    await app.inject({
      method: 'POST',
      url: `/api/rooms/${pack1RoomId}/ready`,
      headers: { authorization: `Bearer ${landToken}` },
      payload: { isReady: true },
    });
    const launchRes = await app.inject({
      method: 'POST',
      url: `/api/rooms/${pack1RoomId}/start`,
      headers: { authorization: `Bearer ${directorToken}` },
    });
    expect(launchRes.statusCode).toBe(200);
    pack1SessionId = JSON.parse(launchRes.body).sessionId;

    // Step simulation & submit an action + comms then complete
    const s = sessionManager.getSession(pack1SessionId)!;
    expect(s).toBeDefined();
    for (let i = 0; i < 6; i++) sessionManager.stepSession(pack1SessionId);

    const completeRes = await app.inject({
      method: 'POST',
      url: `/api/sessions/${pack1SessionId}/complete`,
      headers: { authorization: `Bearer ${directorToken}` },
    });
    expect(completeRes.statusCode).toBe(200);

    const assessEnRes = await app.inject({
      method: 'GET',
      url: `/api/training/assessment/${pack1SessionId}?lang=en`,
      headers: { authorization: `Bearer ${directorToken}` },
    });
    const assessHiRes = await app.inject({
      method: 'GET',
      url: `/api/training/assessment/${pack1SessionId}?lang=hi`,
      headers: { authorization: `Bearer ${directorToken}` },
    });
    expect(assessEnRes.statusCode).toBe(200);
    expect(assessHiRes.statusCode).toBe(200);

    const assessEn = JSON.parse(assessEnRes.body).assessment;
    const assessHi = JSON.parse(assessHiRes.body).assessment;

    expect(assessEn.attempts.length).toBeGreaterThanOrEqual(1);
    expect(assessHi.attempts.length).toBe(assessEn.attempts.length);
    const attEn = assessEn.attempts[0];
    const attHi = assessHi.attempts[0];

    // Language must NEVER alter objective quantitative evaluation or outcome scores
    expect(attHi.overallScore).toBe(attEn.overallScore);
    expect(attHi.status).toBe(attEn.status);
    expect(assessHi.aarSummary?.scores?.overallScore).toBe(assessEn.aarSummary?.scores?.overallScore);
    expect(attHi.objectiveEvaluations.length).toBe(attEn.objectiveEvaluations.length);
    expect(DEVANAGARI_RE.test(assessHi.reflectionQuestions[0])).toBe(true);
    expect(DEVANAGARI_RE.test(assessHi.debriefingQuestions[0])).toBe(true);
    expect(DEVANAGARI_RE.test(attHi.objectiveEvaluations[0].objectiveTitle)).toBe(true);
    expect(DEVANAGARI_RE.test(attHi.objectiveEvaluations[0].feedbackText)).toBe(true);

    // Reset land_cmd preference cleanly back to 'en' to verify bidirectional reset
    const resetRes = await app.inject({
      method: 'PUT',
      url: '/api/auth/preferences',
      headers: { authorization: `Bearer ${landToken}` },
      payload: { language: 'en' },
    });
    expect(resetRes.statusCode).toBe(200);
    expect(JSON.parse(resetRes.body).preferredLang).toBe('en');
  });
});
