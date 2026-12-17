import { EN_TRANSLATIONS } from './en.js';
import { HI_TRANSLATIONS } from './hi.js';
import type { SupportedLocale, TranslationDictionary } from './types.js';

export * from './types.js';
export { EN_TRANSLATIONS, HI_TRANSLATIONS };

const DICTIONARIES: Record<SupportedLocale, TranslationDictionary> = {
  en: EN_TRANSLATIONS,
  hi: HI_TRANSLATIONS,
};

function readNestedKey(obj: unknown, path: string): string | undefined {
  const parts = path.split('.');
  let curr: any = obj;
  for (const part of parts) {
    if (!curr || typeof curr !== 'object') return undefined;
    curr = curr[part];
  }
  return typeof curr === 'string' ? curr : undefined;
}

export interface TranslatedLookupResult {
  text: string;
  usedFallback: boolean;
  localeResolved: SupportedLocale;
}

/**
 * Resolve a translation key for a given locale cleanly.
 * Never invents missing strings; falls back deterministically to English (`en`) cleanly flagging fallback metadata.
 */
export function resolveUiTranslation(
  locale: SupportedLocale,
  key: string,
  vars?: Record<string, string | number>
): TranslatedLookupResult {
  const primaryDict = DICTIONARIES[locale] || EN_TRANSLATIONS;
  let template = readNestedKey(primaryDict, key);
  let usedFallback = false;
  let localeResolved: SupportedLocale = locale;

  if (!template && locale !== 'en') {
    template = readNestedKey(EN_TRANSLATIONS, key);
    if (template) {
      usedFallback = true;
      localeResolved = 'en';
    }
  }

  if (!template) {
    return {
      text: key,
      usedFallback: locale !== 'en',
      localeResolved: 'en',
    };
  }

  let formatted = template;
  if (vars) {
    for (const [k, v] of Object.entries(vars)) {
      formatted = formatted.replaceAll(`{{${k}}}`, String(v));
    }
  }

  return {
    text: formatted,
    usedFallback,
    localeResolved,
  };
}

export function formatLocaleDateTime(isoOrDate: string | number | Date | null | undefined, locale: SupportedLocale): string {
  if (!isoOrDate) return '—';
  const d = isoOrDate instanceof Date ? isoOrDate : new Date(isoOrDate);
  if (Number.isNaN(d.getTime())) return String(isoOrDate);
  try {
    return new Intl.DateTimeFormat(locale === 'hi' ? 'hi-IN' : 'en-IN', {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(d);
  } catch {
    return d.toLocaleString();
  }
}

export function formatLocaleNumber(value: number | null | undefined, locale: SupportedLocale, maxDigits = 1): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  try {
    return new Intl.NumberFormat(locale === 'hi' ? 'hi-IN-u-nu-latn' : 'en-IN', {
      maximumFractionDigits: maxDigits,
    }).format(value);
  } catch {
    return String(value);
  }
}
