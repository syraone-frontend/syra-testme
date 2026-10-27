import React from 'react'
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import en from '../locales/en.json'
import ar from '../locales/ar.json'
import ur from '../locales/ur.json'
// The generated test tree overlays src/hooks/useLanguage.js with a stub (see
// ./useLanguage.js), so the real provider is imported from frontend/src
// directly: .generated-tests/unit/src/hooks -> frontend/src/hooks.
import useLanguage, { LanguageProvider } from '../../../../src/hooks/useLanguage.js'

let api = null

function Probe() {
  api = useLanguage()
  return <p data-testid="probe">{api.t('cancel')}</p>
}

function renderProvider() {
  return render(
    <LanguageProvider>
      <Probe />
    </LanguageProvider>
  )
}

function notoLinks() {
  return [...document.head.querySelectorAll('link[rel="stylesheet"]')].filter((l) => l.href.includes('Noto'))
}

describe('LanguageProvider (lazy locales)', () => {
  beforeEach(() => {
    api = null
    localStorage.clear()
    document.head.querySelectorAll('link').forEach((l) => l.remove())
    document.documentElement.removeAttribute('dir')
    document.documentElement.setAttribute('lang', 'en')
  })

  afterEach(() => {
    cleanup()
  })

  it('shows the Loader for a stored non-English language, then renders it RTL', async () => {
    localStorage.setItem('syra_lang', 'ar')
    renderProvider()

    expect(screen.getByRole('status')).toBeTruthy()
    expect(screen.queryByTestId('probe')).toBeNull()
    expect(document.documentElement.dir).not.toBe('rtl')

    expect(await screen.findByText(ar.cancel)).toBeTruthy()
    expect(document.documentElement.dir).toBe('rtl')
    expect(document.documentElement.lang).toBe('ar')
    expect(notoLinks().map((l) => l.href).join(' ')).toContain('Noto+Sans+Arabic')
  })

  it('renders English immediately and requests no Noto font', () => {
    renderProvider()

    expect(screen.getByTestId('probe').textContent).toBe(en.cancel)
    expect(document.documentElement.dir).toBe('ltr')
    expect(notoLinks()).toHaveLength(0)
  })

  it('setLanguage switches only after the locale has loaded', async () => {
    renderProvider()

    let pending
    act(() => {
      pending = api.setLanguage('ur')
    })
    expect(screen.getByTestId('probe').textContent).toBe(en.cancel)
    expect(document.documentElement.lang).toBe('en')

    await act(async () => {
      await pending
    })
    expect(screen.getByTestId('probe').textContent).toBe(ur.cancel)
    expect(document.documentElement.dir).toBe('rtl')
    expect(document.documentElement.lang).toBe('ur')
    expect(localStorage.getItem('syra_lang')).toBe('ur')
  })

  it('injects each Noto family once', async () => {
    renderProvider()

    await act(async () => {
      await api.setLanguage('hi')
    })
    await act(async () => {
      await api.setLanguage('ne')
    })
    await act(async () => {
      await api.setLanguage('hi')
    })
    expect(notoLinks()).toHaveLength(1)
    expect(notoLinks()[0].href).toContain('Noto+Sans+Devanagari')
  })

  it('ignores unknown language codes', async () => {
    renderProvider()

    await act(async () => {
      await api.setLanguage('xx')
    })
    expect(api.lang).toBe('en')
  })
})
