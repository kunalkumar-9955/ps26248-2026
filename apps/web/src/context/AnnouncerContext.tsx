import React, { createContext, useContext, useState, useRef, useCallback } from 'react';
import { useLocale } from './LocaleContext.js';
import type { AnnouncementVerbosity } from '../i18n/types.js';

export type AnnouncementPriority = 'polite' | 'assertive';
export type AnnouncementCategory = 'SIM' | 'COMMS' | 'ALERT' | 'ERROR';

export interface LiveAnnouncement {
  id: number;
  message: string;
  priority: AnnouncementPriority;
  category: AnnouncementCategory;
}

export interface AnnouncerContextValue {
  announce: (message: string, priority?: AnnouncementPriority, category?: AnnouncementCategory) => boolean;
  politeMessage: string;
  assertiveMessage: string;
  recentHistory: LiveAnnouncement[];
}

const AnnouncerContext = createContext<AnnouncerContextValue | null>(null);

export function shouldEmitAnnouncement(
  verbosity: AnnouncementVerbosity,
  priority: AnnouncementPriority,
  category: AnnouncementCategory
): boolean {
  if (category === 'ERROR' || priority === 'assertive') {
    // Critical errors and urgent safety/SAGAT/link-failure alerts are never silently suppressed
    return true;
  }
  if (verbosity === 'MINIMAL') {
    return category === 'ALERT';
  }
  if (verbosity === 'IMPORTANT_ONLY') {
    return category === 'ALERT' || category === 'COMMS';
  }
  return true;
}

export const AnnouncerProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { verbosity } = useLocale();
  const [politeMessage, setPoliteMessage] = useState('');
  const [assertiveMessage, setAssertiveMessage] = useState('');
  const [recentHistory, setRecentHistory] = useState<LiveAnnouncement[]>([]);

  const seqRef = useRef(0);
  const dedupeCacheRef = useRef<Map<string, number>>(new Map());

  const announce = useCallback(
    (message: string, priority: AnnouncementPriority = 'polite', category: AnnouncementCategory = 'SIM'): boolean => {
      const clean = message.trim();
      if (!clean) return false;
      if (!shouldEmitAnnouncement(verbosity, priority, category)) return false;

      const now = Date.now();
      const cacheKey = `${priority}:${clean}`;
      const lastEmitted = dedupeCacheRef.current.get(cacheKey);
      if (lastEmitted && now - lastEmitted < 4000) {
        return false; // Prevent spamming identical live announcements repeatedly
      }

      dedupeCacheRef.current.set(cacheKey, now);
      if (dedupeCacheRef.current.size > 40) {
        // Bound cache cleanly
        const oldestKey = dedupeCacheRef.current.keys().next().value;
        if (oldestKey) dedupeCacheRef.current.delete(oldestKey);
      }

      seqRef.current += 1;
      const entry: LiveAnnouncement = { id: seqRef.current, message: clean, priority, category };
      setRecentHistory((prev) => [entry, ...prev].slice(0, 15));

      // Toggle trailing zero-width space on repeated re-set if needed, preserving exact readable text cleanly
      if (priority === 'assertive') {
        setAssertiveMessage('');
        setTimeout(() => setAssertiveMessage(clean), 20);
      } else {
        setPoliteMessage('');
        setTimeout(() => setPoliteMessage(clean), 20);
      }
      return true;
    },
    [verbosity]
  );

  return (
    <AnnouncerContext.Provider value={{ announce, politeMessage, assertiveMessage, recentHistory }}>
      {children}
      {/* Screen-reader live regions outside focusable interactive panels */}
      <div
        role="status"
        aria-live="polite"
        aria-atomic="true"
        className="sr-only"
        data-testid="sr-live-polite"
      >
        {politeMessage}
      </div>
      <div
        role="alert"
        aria-live="assertive"
        aria-atomic="true"
        className="sr-only"
        data-testid="sr-live-assertive"
      >
        {assertiveMessage}
      </div>
    </AnnouncerContext.Provider>
  );
};

export const useAnnouncer = (): AnnouncerContextValue => {
  const ctx = useContext(AnnouncerContext);
  if (!ctx) {
    return {
      announce: () => false,
      politeMessage: '',
      assertiveMessage: '',
      recentHistory: [],
    };
  }
  return ctx;
};
