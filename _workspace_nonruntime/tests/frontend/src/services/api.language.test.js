import { afterEach, describe, expect, it } from 'vitest'

import api from './api'

function ok(config) {
  return Promise.resolve({ data: {}, status: 200, statusText: 'OK', headers: {}, config })
}

describe('api language header', () => {
  afterEach(() => {
    localStorage.removeItem('syra_lang')
  })

  it('sends the app language', async () => {
    localStorage.setItem('syra_lang', 'ar')
    let seen
    await api.get('lang-probe', { disableRequestDeduping: true, adapter: (config) => { seen = config; return ok(config) } })
    expect(seen.headers['Accept-Language']).toBe('ar')
  })

  it('omits the header when no language is stored', async () => {
    let seen
    await api.get('lang-probe-none', { disableRequestDeduping: true, adapter: (config) => { seen = config; return ok(config) } })
    expect(seen.headers['Accept-Language']).toBeUndefined()
  })
})

describe('api error flags', () => {
  it('flags network and timeout errors', async () => {
    const network = await api
      .get('flag-network', { disableRequestDeduping: true, adapter: () => Promise.reject(Object.assign(new Error('Network Error'), { code: 'ERR_NETWORK' })) })
      .catch((e) => e)
    expect(network.isNetworkError).toBe(true)
    expect(network.isTimeout).toBe(false)

    const timeout = await api
      .get('flag-timeout', { disableRequestDeduping: true, adapter: () => Promise.reject(Object.assign(new Error('timeout of 30000ms exceeded'), { code: 'ECONNABORTED' })) })
      .catch((e) => e)
    expect(timeout.isNetworkError).toBe(true)
    expect(timeout.isTimeout).toBe(true)
  })

  it('does not flag a canceled request as a network error', async () => {
    const canceled = await api
      .get('flag-canceled', { disableRequestDeduping: true, adapter: () => Promise.reject(Object.assign(new Error('canceled'), { code: 'ERR_CANCELED' })) })
      .catch((e) => e)
    expect(canceled.isCanceled).toBe(true)
    expect(canceled.isNetworkError).toBe(false)
  })

  it('does not flag responses as network errors and tags 429 retry seconds', async () => {
    const rejectWith = (status, headers) => (config) => Promise.reject(
      Object.assign(new Error('fail'), { config, response: { status, headers, data: { detail: 'x' }, config } }),
    )
    const limited = await api.get('flag-429', { disableRequestDeduping: true, adapter: rejectWith(429, { 'retry-after': '30' }) }).catch((e) => e)
    expect(limited.isNetworkError).toBe(false)
    expect(limited.isTimeout).toBe(false)
    expect(limited.retryAfterSeconds).toBe(30)

    const server = await api.get('flag-500', { disableRequestDeduping: true, adapter: rejectWith(500, {}) }).catch((e) => e)
    expect(server.retryAfterSeconds).toBeNull()
  })
})
