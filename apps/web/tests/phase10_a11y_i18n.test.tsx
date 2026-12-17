import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  EN_TRANSLATIONS,
  HI_TRANSLATIONS,
  resolveUiTranslation,
  formatLocaleDateTime,
  formatLocaleNumber,
} from '../src/i18n/index.js';
import { LocaleProvider } from '../src/context/LocaleContext.js';
import { AnnouncerProvider, shouldEmitAnnouncement } from '../src/context/AnnouncerContext.js';
import { SimulationContext, type SimulationContextValue } from '../src/context/SimulationContext.js';
import { Header } from '../src/components/Header.js';
import { TacticalMap } from '../src/components/TacticalMap.js';
import { CommsTerminal } from '../src/components/CommsTerminal.js';
import { DecisionConsole } from '../src/components/DecisionConsole.js';
import { DiagnosisPanel } from '../src/components/DiagnosisPanel.js';
import { LoginModal } from '../src/components/LoginModal.js';
import { WhiteCellControls } from '../src/components/WhiteCellControls.js';
import { ReplayTimelineBar } from '../src/components/ReplayTimelineBar.js';
import { ProbeModal } from '../src/components/ProbeModal.js';

const DEVANAGARI_RE = /[\u0900-\u097F]/;

function collectKeys(obj: Record<string, any>, prefix = ''): string[] {
  const keys: string[] = [];
  for (const [k, v] of Object.entries(obj)) {
    const full = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      keys.push(...collectKeys(v, full));
    } else {
      keys.push(full);
    }
  }
  return keys;
}

function getByPath(obj: Record<string, any>, keyPath: string): any {
  return keyPath.split('.').reduce((acc, part) => (acc && typeof acc === 'object' ? acc[part] : undefined), obj);
}

function relativeLuminance(hex: string): number {
  const clean = hex.replace('#', '');
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  const toLinear = (c: number) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

function contrastRatio(fgHex: string, bgHex: string): number {
  const l1 = relativeLuminance(fgHex);
  const l2 = relativeLuminance(bgHex);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function createMockSimulation(overrides: Partial<SimulationContextValue> = {}): SimulationContextValue {
  const noop = () => {};
  const noopAsync = async () => ({});

  return {
    activeSessionId: 'ses-test-01',
    currentRole: 'HQ_COMMANDER',
    currentUser: {
      id: 'usr-hq',
      username: 'hq_cmd',
      displayName: 'Maj Gen A. Verma',
      rank: 'Maj Gen',
      defaultRole: 'HQ_COMMANDER',
      systemRole: 'USER',
      preferredLang: 'en',
    },
    authToken: 'test-token',
    tacticalState: {
      sessionId: 'ses-test-01',
      scenarioTitle: 'PACK-01 Grey Signal',
      tick: 24,
      maxTicks: 180,
      status: 'RUNNING',
      role: 'HQ_COMMANDER',
      divergence: 0.14,
      beliefTracks: [
        {
          id: 'trk-red-1',
          entityIdGuess: 'p1-red-1',
          displayName: 'Hostile Recon Armored Column',
          identityEstimate: 'HOSTILE ARMOR',
          type: 'PLATOON',
          side: 'RED',
          positionEstimate: { x: 28, y: 14 },
          believedStatus: 'ENGAGED',
          confidence: 0.42,
          lastUpdatedTick: 12,
          latencyTicks: 12,
          isStale: true,
          sourceReliability: 'UNCONFIRMED',
        } as any,
        {
          id: 'trk-blue-1',
          entityIdGuess: 'p1-hq',
          displayName: 'Trident Main HQ',
          identityEstimate: 'BLUE HQ',
          type: 'HQ',
          side: 'BLUE',
          positionEstimate: { x: 6, y: 17 },
          believedStatus: 'OPERATIONAL',
          confidence: 0.96,
          lastUpdatedTick: 24,
          latencyTicks: 0,
          isStale: false,
          sourceReliability: 'CONFIRMED',
        } as any,
      ],
      commLinks: [
        {
          id: 'link-vhf-1',
          fromNodeId: 'n-hq',
          toNodeId: 'n-land',
          medium: 'RF_VHF',
          paceTier: 'PRIMARY',
          status: 'DOWN',
          bandwidthKbps: 16,
          degradation: { latencyTicks: 14, lossRate: 0.85, garbleRate: 0.7 },
        } as any,
        {
          id: 'link-hf-alt',
          fromNodeId: 'n-hq',
          toNodeId: 'n-land',
          medium: 'HF_RELAY',
          paceTier: 'ALTERNATE',
          status: 'UP',
          bandwidthKbps: 24,
          degradation: { latencyTicks: 2, lossRate: 0.05, garbleRate: 0.05 },
        } as any,
      ],
      unreadMessages: [],
    },
    isConnected: true,
    activeProbes: [],
    aarReport: null,
    isAAROpen: false,
    soundMuted: true,
    toggleSound: noop,
    setRole: noop,
    setSessionId: noop,
    startSimulation: noop,
    pauseSimulation: noop,
    stepSimulation: noop,
    completeSimulation: noopAsync,
    setTickRate: noop,
    sendMessage: noopAsync,
    submitDecision: noopAsync,
    submitDiagnosis: noopAsync,
    respondToProbe: noopAsync,
    triggerInject: noopAsync,
    openAAR: noop,
    closeAAR: noop,
    refreshSessions: noopAsync,
    availableSessions: [],
    activeRoom: null,
    availableRooms: [],
    isLobbyModalOpen: false,
    openLobbyModal: noop,
    closeLobbyModal: noop,
    refreshRooms: async () => {},
    createRoom: async () => ({} as any),
    joinRoomByCode: async () => ({} as any),
    leaveCurrentRoom: async () => {},
    setMemberReady: async () => {},
    assignMemberRole: async () => {},
    startRoomExercise: async () => {},
    pauseRoomExercise: async () => {},
    loginWithCredentials: async () => {},
    logout: async () => {},
    isLoginModalOpen: true,
    openLoginModal: noop,
    closeLoginModal: noop,
    isAdminOpsOpen: false,
    openAdminOps: noop,
    closeAdminOps: noop,
    preselectedScenarioId: null,
    preselectedTrainingCtx: null,
    launchScenarioInLobby: noop,
    clearPreselectedScenario: noop,
    isReplayMode: false,
    replayTick: 0,
    replayMaxTicks: 180,
    replayIsPlaying: false,
    replaySpeed: 1,
    replayRole: 'HQ_COMMANDER',
    replayMetadata: null,
    replayState: null,
    enterReplay: async () => {},
    exitReplay: noop,
    seekReplay: async () => {},
    toggleReplayPlay: noop,
    setReplaySpeed: noop,
    setReplayRole: noop,
    jumpToMarker: noop,
    isScenarioLibraryOpen: false,
    openScenarioLibrary: noop,
    closeScenarioLibrary: noop,
    isScenarioEditorOpen: false,
    editingScenarioId: null,
    openScenarioEditor: noop,
    closeScenarioEditor: noop,
    availableScenarios: [],
    refreshScenarios: async () => {},
    isTrainingHubOpen: false,
    trainingHubTab: 'PACKS',
    openTrainingHub: noop,
    closeTrainingHub: noop,
    briefingTarget: null,
    openBriefing: noop,
    closeBriefing: noop,
    selectedMapTargetId: null,
    setSelectedMapTargetId: noop,
    connectionError: null,
    sessionExpired: false,
    dismissSessionExpired: noop,
    retryWebSocket: noop,
    authFetch: async () => new Response('{}', { status: 200 }),
    ...overrides,
  };
}

function renderWithProviders(
  node: React.ReactNode,
  simOverrides: Partial<SimulationContextValue> = {}
): string {
  const sim = createMockSimulation(simOverrides);
  return renderToStaticMarkup(
    <LocaleProvider>
      <AnnouncerProvider>
        <SimulationContext.Provider value={sim}>{node}</SimulationContext.Provider>
      </AnnouncerProvider>
    </LocaleProvider>
  );
}

describe('Phase 10: Web Accessibility, Localization, Live Regions, Tactical Accessibility & CSS Compliance', () => {
  const origWindow = (globalThis as any).window;
  let mockStorage: Map<string, string>;

  beforeEach(() => {
    mockStorage = new Map<string, string>();
    (globalThis as any).window = {
      localStorage: {
        getItem: (k: string) => mockStorage.get(k) ?? null,
        setItem: (k: string, v: string) => mockStorage.set(k, v),
        removeItem: (k: string) => mockStorage.delete(k),
      },
      matchMedia: () => ({
        matches: false,
        addEventListener: () => {},
        removeEventListener: () => {},
      }),
    };
  });

  afterEach(() => {
    (globalThis as any).window = origWindow;
  });

  it('1. Verifies 100% key parity between English & Hindi UI dictionaries, authentic Devanagari translations, and explicit missing-key fallback', () => {
    const enKeys = collectKeys(EN_TRANSLATIONS);
    const hiKeys = collectKeys(HI_TRANSLATIONS);

    expect(enKeys.length).toBeGreaterThanOrEqual(150);
    expect(hiKeys).toEqual(enKeys);

    // Every Hindi value is non-empty; prose strings use authentic Devanagari
    for (const key of enKeys) {
      const val = getByPath(HI_TRANSLATIONS, key);
      expect(typeof val).toBe('string');
      expect(val.trim().length).toBeGreaterThan(0);
    }

    expect(DEVANAGARI_RE.test(HI_TRANSLATIONS.header.trainingHub)).toBe(true);
    expect(DEVANAGARI_RE.test(HI_TRANSLATIONS.common.offlineBanner)).toBe(true);
    expect(DEVANAGARI_RE.test(HI_TRANSLATIONS.whitecell.completeBtn)).toBe(true);

    // Valid translation lookup -> usedFallback: false
    const okHi = resolveUiTranslation('hi', 'header.briefing');
    expect(okHi.usedFallback).toBe(false);
    expect(okHi.localeResolved).toBe('hi');
    expect(DEVANAGARI_RE.test(okHi.text)).toBe(true);

    // Nonexistent key -> explicit fallback flag without inventing text
    const missing = resolveUiTranslation('hi', 'nonexistent.missing.translation.key');
    expect(missing.usedFallback).toBe(true);
    expect(missing.text).toBe('nonexistent.missing.translation.key');

    // Locale date & number formatting cleanly supports both locales and handles null safely
    expect(formatLocaleDateTime('2026-12-08T01:00:00Z', 'en').length).toBeGreaterThan(4);
    expect(formatLocaleDateTime('2026-12-08T01:00:00Z', 'hi').length).toBeGreaterThan(4);
    expect(formatLocaleDateTime(null, 'hi')).toBe('—');
    expect(formatLocaleNumber(85.5, 'en')).toContain('85.5');
    expect(formatLocaleNumber(85.5, 'hi').length).toBeGreaterThan(0);
    expect(formatLocaleNumber(undefined, 'en')).toBe('—');
  });

  it('2. Enforces real-time ARIA live announcement verbosity tiers without suppressing critical errors or alerts', () => {
    // ALL permits all events
    expect(shouldEmitAnnouncement('ALL', 'polite', 'SIM')).toBe(true);
    expect(shouldEmitAnnouncement('ALL', 'polite', 'COMMS')).toBe(true);

    // IMPORTANT_ONLY suppresses chatty SIM updates while keeping COMMS/ALERT/ERROR
    expect(shouldEmitAnnouncement('IMPORTANT_ONLY', 'polite', 'SIM')).toBe(false);
    expect(shouldEmitAnnouncement('IMPORTANT_ONLY', 'polite', 'COMMS')).toBe(true);
    expect(shouldEmitAnnouncement('IMPORTANT_ONLY', 'polite', 'ALERT')).toBe(true);
    expect(shouldEmitAnnouncement('IMPORTANT_ONLY', 'polite', 'ERROR')).toBe(true);

    // MINIMAL allows ALERT + ERROR + any assertive announcement
    expect(shouldEmitAnnouncement('MINIMAL', 'polite', 'SIM')).toBe(false);
    expect(shouldEmitAnnouncement('MINIMAL', 'polite', 'COMMS')).toBe(false);
    expect(shouldEmitAnnouncement('MINIMAL', 'polite', 'ALERT')).toBe(true);
    expect(shouldEmitAnnouncement('MINIMAL', 'polite', 'ERROR')).toBe(true);
    expect(shouldEmitAnnouncement('MINIMAL', 'assertive', 'SIM')).toBe(true);
  });

  it('3. Renders accessible DOM semantics, live TacticalMap Entity & PACE Link tables with non-color indicators, and Hindi UI switch', () => {
    // Render TacticalMap in English -> synchronized live Entity Track Table + Comm Links table
    const mapHtml = renderWithProviders(<TacticalMap />);
    expect(mapHtml).toContain('a11y-table');
    expect(mapHtml).toContain('Hostile Recon Armored Column');
    expect(mapHtml).toContain('Trident Main HQ');
    // Non-color text/shape markers (not color-only!)
    expect(mapHtml).toContain('◆ RED');
    expect(mapHtml).toContain('■ BLUE');
    expect(mapHtml).toContain('⚠ STALE');
    expect(mapHtml).toContain('(28, 14)');
    expect(mapHtml).toContain('DOWN / JAMMED');
    expect(mapHtml).toContain('✓ UP');

    // Render LoginModal -> WCAG dialog semantics + explicit label associations
    const loginHtml = renderWithProviders(<LoginModal />, { isLoginModalOpen: true });
    expect(loginHtml).toContain('role="dialog"');
    expect(loginHtml).toContain('aria-modal="true"');
    expect(loginHtml).toContain('for="login-username"');
    expect(loginHtml).toContain('for="login-password"');

    // Render CommsTerminal -> accessible PACE link statuses & explicit labels
    const commsHtml = renderWithProviders(<CommsTerminal />);
    expect(commsHtml).toContain('role="log"');
    expect(commsHtml).toContain('for="comms-to-role"');
    expect(commsHtml).toContain('for="comms-pace-tier"');
    expect(commsHtml).toContain('for="comms-msg-input"');
    expect(commsHtml).toContain('✕ DOWN / JAMMED');
    expect(commsHtml).toContain('HF_RELAY');

    // Render DecisionConsole -> accessible sliders & labels
    const decHtml = renderWithProviders(<DecisionConsole />);
    expect(decHtml).toContain('aria-valuetext');
    expect(decHtml).toContain('for=');

    // Render DiagnosisPanel -> accessible diagnostic fields
    const diagHtml = renderWithProviders(<DiagnosisPanel />);
    expect(diagHtml).toContain('for=');

    // Switch localStorage preference to 'hi' and verify Header + WhiteCellControls render Devanagari Hindi
    mockStorage.set('ps26248_lang', 'hi');
    const headerHi = renderWithProviders(<Header />);
    expect(headerHi).toContain(HI_TRANSLATIONS.header.trainingHub);
    expect(headerHi).toContain(HI_TRANSLATIONS.header.lobby);
    expect(headerHi).toContain(HI_TRANSLATIONS.a11y.verbosityLabel);

    const wcHi = renderWithProviders(<WhiteCellControls />, { currentRole: 'WHITE_CELL_DIRECTOR' });
    expect(wcHi).toContain(HI_TRANSLATIONS.whitecell.title);
    expect(wcHi).toContain(HI_TRANSLATIONS.whitecell.completeBtn);
    expect(wcHi).toContain(HI_TRANSLATIONS.whitecell.aarDossierBtn);
  });

  it('4. Verifies WCAG 2.2 AA contrast tokens (>=4.5:1), focus styles, reduced-motion, responsive breakpoints, and zero external CDNs', () => {
    const cssPath = path.resolve(process.cwd(), 'src/index.css');
    const htmlPath = path.resolve(process.cwd(), 'index.html');
    const css = fs.readFileSync(cssPath, 'utf8');
    const html = fs.readFileSync(htmlPath, 'utf8');

    // Air-gap rule: zero external fonts/CDNs in HTML or CSS
    expect(html).not.toMatch(/https?:\/\//i);
    expect(css).not.toMatch(/https?:\/\/fonts\./i);
    expect(css).not.toMatch(/@import\s+url\s*\(\s*['"]?https?:\/\//i);

    // Parse palette hex variables & assert WCAG 2.2 AA contrast >= 4.5:1 against panel/surface backgrounds
    const getToken = (name: string) => {
      const m = css.match(new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`));
      expect(m, `Missing token ${name}`).not.toBeNull();
      return m![1];
    };

    const bgPanel = getToken('--bg-panel');
    const bgSurface = getToken('--bg-surface');
    const textBright = getToken('--text-bright');
    const textPrimary = getToken('--text-primary');
    const textMuted = getToken('--text-muted');
    const textDim = getToken('--text-dim');

    expect(contrastRatio(textBright, bgSurface)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(textPrimary, bgSurface)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(textMuted, bgPanel)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(textMuted, bgSurface)).toBeGreaterThanOrEqual(4.5);
    // Notice: verifies muted & dim contrast explicitly on panel/secondary HUD backgrounds
    expect(contrastRatio(textDim, bgPanel)).toBeGreaterThanOrEqual(4.5);

    // Essential WCAG / Responsive / Reduced Motion / Focus rules present
    expect(css).toContain(':focus-visible');
    expect(css).toContain('.skip-link');
    expect(css).toContain('.sr-only');
    expect(css).toContain('@media (prefers-reduced-motion: reduce)');
    expect(css).toContain("html[data-reduced-motion='true']");
    expect(css).toContain('@media (max-width: 1024px)');
    expect(css).toContain('@media (max-width: 640px)');
    expect(css).toContain('.a11y-table');
    expect(css).toContain('.map-split-layout');
  });

  it('5. Dynamically updates TacticalMap accessible table on live simulation state changes and verifies ProbeModal & ReplayTimelineBar ARIA semantics', () => {
    // Tick 24 initial belief -> stale at (28, 14), RF_VHF DOWN
    const baseState = createMockSimulation().tacticalState!;
    const htmlTick24 = renderWithProviders(<TacticalMap />, { tacticalState: baseState });
    expect(htmlTick24).toContain('(28, 14)');
    expect(htmlTick24).toContain('⚠ STALE');
    expect(htmlTick24).toContain('✕ DOWN / JAMMED');

    // Simulated tick 40 update: entity moved to (31, 12), fresh confirmation, RF_VHF recovered UP
    const updatedState = {
      ...baseState,
      tick: 40,
      beliefTracks: baseState.beliefTracks.map((t: any) =>
        t.id === 'trk-red-1'
          ? { ...t, positionEstimate: { x: 31, y: 12 }, isStale: false, confidence: 0.78 }
          : t
      ),
      commLinks: baseState.commLinks.map((l: any) =>
        l.id === 'link-vhf-1' ? { ...l, status: 'UP' } : l
      ),
    };
    const htmlTick40 = renderWithProviders(<TacticalMap />, { tacticalState: updatedState });
    expect(htmlTick40).toContain('(31, 12)');
    expect(htmlTick40).toContain('78%');
    expect(htmlTick40).not.toContain('⚠ STALE');
    expect(htmlTick40).not.toContain('✕ DOWN / JAMMED');

    // ProbeModal ARIA dialog semantics & Hindi locale support
    mockStorage.set('ps26248_lang', 'hi');
    const probeHtml = renderWithProviders(<ProbeModal />, {
      activeProbes: [
        {
          id: 'prb-1',
          level: 2,
          question: 'Identify primary RF communication disruption cause.',
          triggerTick: 24,
        },
      ],
    });
    expect(probeHtml).toContain('role="dialog"');
    expect(probeHtml).toContain('aria-modal="true"');
    expect(probeHtml).toContain('for=');
    expect(probeHtml).toContain(HI_TRANSLATIONS.probe.submitBtn);

    // ReplayTimelineBar ARIA slider & Hindi label
    const replayHtml = renderWithProviders(<ReplayTimelineBar />, {
      isReplayMode: true,
      replayTick: 42,
      replayMaxTicks: 180,
      replayRole: 'LAND_COMMANDER',
      replayMetadata: { metricsSummary: { totalOrders: 3, totalInjects: 2, totalProbes: 1 } },
    });
    expect(replayHtml).toContain('type="range"');
    expect(replayHtml).toContain(HI_TRANSLATIONS.replay.sliderAriaLabel);
    expect(replayHtml).toContain(HI_TRANSLATIONS.replay.badge);
  });
});
