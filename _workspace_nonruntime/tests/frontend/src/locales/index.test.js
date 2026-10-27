import { describe, expect, it } from 'vitest'

import { languages, loadLocale, rtlLanguages } from './index'
import en from './en.json'
import ar from './ar.json'
import ur from './ur.json'
import am from './am.json'
import id from './id.json'
import si from './si.json'
import ne from './ne.json'
import hi from './hi.json'
import fil from './fil.json'
import bn from './bn.json'

// Locales checked for key parity with en (every non-en locale).
const checkedLocales = { ar, ur, am, id, si, ne, hi, fil, bn }

// useLanguage.js derives `dir` purely from rtlLanguages, while
// applyDocumentAttributes() sets document.documentElement.dir from each
// language's own `dir` field in `languages`. These two sources of truth must
// agree, or the app and the <html dir> attribute would disagree about which
// languages are RTL.
describe('rtlLanguages / languages dir consistency', () => {
  it('flags exactly the languages whose metadata says dir: rtl', () => {
    const metadataRtl = languages.filter((l) => l.dir === 'rtl').map((l) => l.code).sort()
    expect([...rtlLanguages].sort()).toEqual(metadataRtl)
  })

  it('currently covers Arabic and Urdu', () => {
    expect(new Set(rtlLanguages)).toEqual(new Set(['ar', 'ur']))
  })

  it('every language entry has ltr or rtl (no typos/missing values)', () => {
    languages.forEach((l) => {
      expect(['ltr', 'rtl']).toContain(l.dir)
    })
  })
})

describe('translation completeness', () => {
  const enKeys = Object.keys(en)

  it.each(Object.keys(checkedLocales))('%s has no keys missing relative to en', (locale) => {
    const missing = enKeys.filter((key) => !(key in checkedLocales[locale]))
    expect(missing).toEqual([])
  })

  // Each translation must use exactly en's {{placeholders}}, or interpolation shows raw braces.
  const placeholders = (value) => (String(value).match(/\{\{\s*[\w.]+\s*\}\}/g) || [])
    .map((token) => token.replace(/[{}\s]/g, ''))
    .sort()

  it.each(Object.keys(checkedLocales))('%s uses the same placeholders as en', (locale) => {
    const mismatched = enKeys
      .filter((key) => key in checkedLocales[locale])
      .filter((key) => placeholders(en[key]).join('|') !== placeholders(checkedLocales[locale][key]).join('|'))
    expect(mismatched).toEqual([])
  })
})

describe('loadLocale', () => {
  it('resolves every listed language to its dictionary', async () => {
    await expect(loadLocale('en')).resolves.toBe(en)
    await expect(loadLocale('ar')).resolves.toEqual(ar)
    for (const { code } of languages) {
      const dict = await loadLocale(code)
      expect(Object.keys(dict).length).toBeGreaterThan(0)
    }
  })

  it('caches the dictionary per language', async () => {
    expect(await loadLocale('ur')).toBe(await loadLocale('ur'))
  })

  it('rejects an unknown language', async () => {
    await expect(loadLocale('xx')).rejects.toThrow('Unknown locale: xx')
  })
})
