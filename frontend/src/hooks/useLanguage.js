import { createContext, createElement, useContext, useState, useCallback, useEffect, useMemo, useRef } from 'react';
import Loader from '../components/common/Loader/Loader';
import { en, languages, loadLocale, rtlLanguages } from '../locales';

const LanguageContext = createContext(null);

// Google Fonts weights per Noto family (Nastaliq only ships 400/700).
const NOTO_WEIGHTS = { 'Noto Nastaliq Urdu': '400;700' };

function isKnownLanguage(code) {
  return languages.some((l) => l.code === code);
}

/** Inject the stylesheet for one language's Noto family, once per family. */
function ensureLanguageFont(fontFamily) {
  const family = fontFamily?.replace(/'/g, '');
  if (!family) return;
  const id = `font-${family.toLowerCase().replace(/\s+/g, '-')}`;
  if (document.getElementById(id)) return;
  const link = document.createElement('link');
  link.id = id;
  link.rel = 'stylesheet';
  link.href = `https://fonts.googleapis.com/css2?family=${family.replace(/ /g, '+')}:wght@${
    NOTO_WEIGHTS[family] || '400;500;600;700'
  }&display=swap`;
  document.head.appendChild(link);
}

function applyDocumentAttributes(code) {
  const meta = languages.find((l) => l.code === code);
  if (meta) {
    document.documentElement.dir = meta.dir;
    document.documentElement.lang = code;
    document.documentElement.style.setProperty(
      '--font-family-lang',
      meta.fontFamily || "'Inter', system-ui, sans-serif"
    );
    ensureLanguageFont(meta.fontFamily);
  }
}

function getInitialLang() {
  try {
    const stored = localStorage.getItem('syra_lang');
    if (stored && isKnownLanguage(stored)) return stored;
  } catch {
    // Ignore storage errors
  }
  return 'en';
}

/**
 * Language provider — wrap the app once at the top level.
 *
 * Usage:
 *   <LanguageProvider><App /></LanguageProvider>
 */
export function LanguageProvider({ children }) {
  const [lang, setLang] = useState(() => {
    const initial = getInitialLang();
    // A non-English language waits for its chunk (Loader below) so the first
    // paint is never English LTR; English applies right away.
    if (initial === 'en') applyDocumentAttributes(initial);
    return initial;
  });
  const [dicts, setDicts] = useState({ en });
  // Latest requested language, so a slow chunk cannot override a newer choice.
  const requestedLangRef = useRef(lang);

  useEffect(() => {
    const initial = requestedLangRef.current;
    if (initial === 'en') return;
    loadLocale(initial)
      .then((dict) => {
        if (requestedLangRef.current !== initial) return;
        setDicts((prev) => ({ ...prev, [initial]: dict }));
        applyDocumentAttributes(initial);
      })
      .catch(() => {
        // Chunk failed to load: fall back to English rather than a stuck Loader.
        if (requestedLangRef.current !== initial) return;
        requestedLangRef.current = 'en';
        setLang('en');
        applyDocumentAttributes('en');
      });
  }, []);

  const t = useCallback(
    (key, vars) => {
      let str = dicts[lang]?.[key] ?? en[key] ?? key;
      if (vars && typeof vars === 'object') {
        Object.entries(vars).forEach(([k, v]) => {
          str = str.replace(new RegExp(`\\{\\{${k}\\}\\}`, 'g'), String(v ?? ''));
        });
      }
      return str;
    },
    [lang, dicts]
  );

  // Loads the dictionary first, then switches; resolves once applied.
  const setLanguage = useCallback((code) => {
    if (!isKnownLanguage(code)) return Promise.resolve();
    requestedLangRef.current = code;
    return loadLocale(code)
      .then((dict) => {
        if (requestedLangRef.current !== code) return;
        setDicts((prev) => (prev[code] ? prev : { ...prev, [code]: dict }));
        setLang(code);
        try {
          localStorage.setItem('syra_lang', code);
        } catch {
          // Ignore
        }
        applyDocumentAttributes(code);
      })
      .catch(() => {
        // Chunk failed to load: keep the current language.
      });
  }, []);

  const dir = useMemo(() => (rtlLanguages.includes(lang) ? 'rtl' : 'ltr'), [lang]);

  const fontFamily = useMemo(() => {
    const meta = languages.find((l) => l.code === lang);
    return meta?.fontFamily || null;
  }, [lang]);

  const value = useMemo(
    () => ({ lang, t, setLanguage, dir, fontFamily, languages }),
    [lang, t, setLanguage, dir, fontFamily]
  );

  return createElement(
    LanguageContext.Provider,
    { value },
    dicts[lang] ? children : createElement(Loader, { fullPage: true })
  );
}

/**
 * Language hook — consumes the shared LanguageContext.
 *
 * Usage:
 *   const { lang, t, setLanguage, dir, fontFamily, languages } = useLanguage();
 *   <h1>{t('welcome')}</h1>
 */
export default function useLanguage() {
  const ctx = useContext(LanguageContext);
  if (!ctx) {
    throw new Error('useLanguage must be used within a <LanguageProvider>');
  }
  return ctx;
}
