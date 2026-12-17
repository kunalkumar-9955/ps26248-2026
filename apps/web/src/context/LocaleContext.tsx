import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import {
  resolveUiTranslation,
  formatLocaleDateTime,
  formatLocaleNumber,
  type AnnouncementVerbosity,
  type MotionPreference,
  type SupportedLocale,
} from '../i18n/index.js';

const LANG_KEY = 'ps26248_lang';
const VERBOSITY_KEY = 'ps26248_a11y_verbosity';
const MOTION_KEY = 'ps26248_a11y_motion';

function readSafeStorage(key: string): string | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage.getItem(key);
    }
  } catch {}
  return null;
}

function writeSafeStorage(key: string, val: string): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(key, val);
    }
  } catch {}
}

export interface LocaleContextValue {
  locale: SupportedLocale;
  setLocale: (next: SupportedLocale, syncAuthFetch?: (url: string, init?: RequestInit) => Promise<Response>) => Promise<void>;
  hydratePreferredLocale: (pref?: string | null) => void;
  verbosity: AnnouncementVerbosity;
  setVerbosity: (next: AnnouncementVerbosity) => void;
  motionPref: MotionPreference;
  setMotionPref: (next: MotionPreference) => void;
  prefersReducedMotion: boolean;
  t: (key: string, vars?: Record<string, string | number>) => string;
  formatDate: (d: string | number | Date | null | undefined) => string;
  formatNum: (n: number | null | undefined, digits?: number) => string;
}

const LocaleContext = createContext<LocaleContextValue | null>(null);

export const LocaleProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [locale, setLocaleState] = useState<SupportedLocale>(() => {
    return readSafeStorage(LANG_KEY) === 'hi' ? 'hi' : 'en';
  });

  const [verbosity, setVerbosityState] = useState<AnnouncementVerbosity>(() => {
    const saved = readSafeStorage(VERBOSITY_KEY);
    if (saved === 'MINIMAL' || saved === 'IMPORTANT_ONLY' || saved === 'ALL') return saved;
    return 'IMPORTANT_ONLY';
  });

  const [motionPref, setMotionPrefState] = useState<MotionPreference>(() => {
    const saved = readSafeStorage(MOTION_KEY);
    if (saved === 'reduced' || saved === 'full' || saved === 'auto') return saved;
    return 'auto';
  });

  const [osReducedMotion, setOsReducedMotion] = useState<boolean>(() => {
    try {
      return typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
    } catch {
      return false;
    }
  });

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const handler = (e: MediaQueryListEvent) => setOsReducedMotion(e.matches);
    mq.addEventListener?.('change', handler);
    return () => mq.removeEventListener?.('change', handler);
  }, []);

  const prefersReducedMotion =
    motionPref === 'reduced' ? true : motionPref === 'full' ? false : osReducedMotion;

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.lang = locale;
      document.documentElement.dataset.reducedMotion = String(prefersReducedMotion);
    }
  }, [locale, prefersReducedMotion]);

  const setLocale = useCallback(
    async (next: SupportedLocale, syncAuthFetch?: (url: string, init?: RequestInit) => Promise<Response>) => {
      setLocaleState(next);
      writeSafeStorage(LANG_KEY, next);
      if (typeof document !== 'undefined') {
        document.documentElement.lang = next;
      }
      if (syncAuthFetch) {
        try {
          await syncAuthFetch('/api/auth/preferences', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ language: next }),
          });
        } catch {
          // Non-blocking: localStorage still preserves language choice cleanly even if momentarily offline
        }
      }
    },
    []
  );

  const hydratePreferredLocale = useCallback((pref?: string | null) => {
    const savedLocal = readSafeStorage(LANG_KEY);
    if (savedLocal === 'en' || savedLocal === 'hi') {
      setLocaleState(savedLocal);
      return;
    }
    if (pref === 'hi' || pref === 'en') {
      setLocaleState(pref);
      writeSafeStorage(LANG_KEY, pref);
    }
  }, []);

  const setVerbosity = useCallback((next: AnnouncementVerbosity) => {
    setVerbosityState(next);
    writeSafeStorage(VERBOSITY_KEY, next);
  }, []);

  const setMotionPref = useCallback((next: MotionPreference) => {
    setMotionPrefState(next);
    writeSafeStorage(MOTION_KEY, next);
  }, []);

  const t = useCallback(
    (key: string, vars?: Record<string, string | number>) => {
      return resolveUiTranslation(locale, key, vars).text;
    },
    [locale]
  );

  const formatDate = useCallback(
    (d: string | number | Date | null | undefined) => formatLocaleDateTime(d, locale),
    [locale]
  );

  const formatNum = useCallback(
    (n: number | null | undefined, digits = 1) => formatLocaleNumber(n, locale, digits),
    [locale]
  );

  return (
    <LocaleContext.Provider
      value={{
        locale,
        setLocale,
        hydratePreferredLocale,
        verbosity,
        setVerbosity,
        motionPref,
        setMotionPref,
        prefersReducedMotion,
        t,
        formatDate,
        formatNum,
      }}
    >
      {children}
    </LocaleContext.Provider>
  );
};

export const useLocale = (): LocaleContextValue => {
  const ctx = useContext(LocaleContext);
  if (!ctx) {
    // Graceful SSR / isolated unit fallback when rendered standalone
    return {
      locale: 'en',
      setLocale: async () => {},
      hydratePreferredLocale: () => {},
      verbosity: 'IMPORTANT_ONLY',
      setVerbosity: () => {},
      motionPref: 'auto',
      setMotionPref: () => {},
      prefersReducedMotion: false,
      t: (key, vars) => resolveUiTranslation('en', key, vars).text,
      formatDate: (d) => formatLocaleDateTime(d, 'en'),
      formatNum: (n, digits) => formatLocaleNumber(n, 'en', digits),
    };
  }
  return ctx;
};
