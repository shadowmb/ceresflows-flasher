import React, { createContext, useContext, useEffect, useState } from 'react';
import { api } from './services/api';
import type { LocaleMeta } from './types';

interface I18nContextValue {
  lang: string;
  locales: LocaleMeta[];
  setLang: (code: string) => void;
  t: (key: string, vars?: Record<string, string | number>) => string;
}

const I18nContext = createContext<I18nContextValue>({
  lang: 'en',
  locales: [],
  setLang: () => {},
  t: (k) => k,
});

function lookup(dict: Record<string, unknown>, path: string): string | undefined {
  const parts = path.split('.');
  let cur: unknown = dict;
  for (const p of parts) {
    if (cur && typeof cur === 'object' && p in (cur as Record<string, unknown>)) {
      cur = (cur as Record<string, unknown>)[p];
    } else {
      return undefined;
    }
  }
  return typeof cur === 'string' ? cur : undefined;
}

export const I18nProvider: React.FC<{ defaultLang?: string; children: React.ReactNode }> = ({
  defaultLang = 'bg',
  children,
}) => {
  const [locales, setLocales] = useState<LocaleMeta[]>([
    { code: 'en', name: 'English', native_name: 'English' },
    { code: 'bg', name: 'Bulgarian', native_name: 'Български' },
  ]);
  const [lang, setLangState] = useState<string>(() => localStorage.getItem('cf_flasher_lang') || defaultLang);
  const [dict, setDict] = useState<Record<string, unknown>>({});
  const [fallbackDict, setFallbackDict] = useState<Record<string, unknown>>({});

  useEffect(() => {
    api.listLocales().then((list) => {
      if (list && list.length > 0) setLocales(list);
    }).catch(() => {});
    api.getLocale('en').then(setFallbackDict).catch(() => {});
  }, []);

  useEffect(() => {
    api.getLocale(lang).then(setDict).catch(() => {
      api.getLocale('en').then(setDict).catch(() => {});
    });
  }, [lang]);

  const setLang = (code: string) => {
    setLangState(code);
    localStorage.setItem('cf_flasher_lang', code);
  };

  const t = (key: string, vars?: Record<string, string | number>): string => {
    let val = lookup(dict, key) ?? lookup(fallbackDict, key) ?? key;
    if (vars) {
      for (const [k, v] of Object.entries(vars)) {
        val = val.replaceAll(`{{${k}}}`, String(v));
      }
    }
    return val;
  };

  return <I18nContext.Provider value={{ lang, locales, setLang, t }}>{children}</I18nContext.Provider>;
};

export const useI18n = () => useContext(I18nContext);
