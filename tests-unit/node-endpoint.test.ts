import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  get_current_endpoint,
  read_stored_endpoint,
  write_stored_endpoint,
} from '../src/lib/node-endpoint'
import { HIVE_API_ENDPOINT, HIVE_API_ENDPOINTS } from '../src/lib/config'

const { configureEndpoints } = vi.hoisted(() => ({ configureEndpoints: vi.fn() }))

vi.mock('@hiveio/workerbee/blog-logic', () => ({ configureEndpoints }))

const CUSTOM_ENDPOINT = 'https://custom-node.example.com'

function stub_storage(value: string | null): void {
  vi.stubGlobal('window', {
    localStorage: { getItem: (key: string) => (key === 'hive-node-endpoint' ? value : null) },
  })
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('read_stored_endpoint', () => {
  it('returns a stored https endpoint', () => {
    stub_storage(JSON.stringify('https://api.example.com'))
    expect(read_stored_endpoint()).toBe('https://api.example.com')
  })

  it('rejects a stored http endpoint', () => {
    stub_storage(JSON.stringify('http://api.example.com'))
    expect(read_stored_endpoint()).toBeNull()
  })

  it('returns null without window', () => {
    expect(read_stored_endpoint()).toBeNull()
  })

  it('returns null when localStorage is unavailable', () => {
    vi.stubGlobal('window', {})
    expect(read_stored_endpoint()).toBeNull()
  })

  it('returns null when localStorage access throws', () => {
    vi.stubGlobal('window', {
      localStorage: {
        getItem: () => {
          throw new Error('SecurityError')
        },
      },
    })
    expect(read_stored_endpoint()).toBeNull()
  })

  it.each(['not json', '{"url":', JSON.stringify('not a url'), JSON.stringify(42)])(
    'returns null for malformed stored value %j',
    (stored) => {
      stub_storage(stored)
      expect(read_stored_endpoint()).toBeNull()
    },
  )
})

describe('write_stored_endpoint', () => {
  function stub_writable_storage(): Map<string, string> {
    const store = new Map<string, string>()
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => store.set(key, value),
      },
    })
    return store
  }

  it('round-trips an https endpoint in the JSON format read_stored_endpoint expects', () => {
    const store = stub_writable_storage()

    expect(write_stored_endpoint(CUSTOM_ENDPOINT)).toBe(true)

    expect(store.get('hive-node-endpoint')).toBe(JSON.stringify(CUSTOM_ENDPOINT))
    expect(read_stored_endpoint()).toBe(CUSTOM_ENDPOINT)
    expect(get_current_endpoint()).toBe(CUSTOM_ENDPOINT)
  })

  it.each(['http://api.example.com', 'javascript:alert(1)', 'not a url', ''])(
    'refuses to store non-https value %j',
    (url) => {
      const store = stub_writable_storage()

      expect(write_stored_endpoint(url)).toBe(false)
      expect(store.size).toBe(0)
    },
  )

  it('returns false without window', () => {
    expect(write_stored_endpoint(CUSTOM_ENDPOINT)).toBe(false)
  })

  it('returns false when localStorage is unavailable', () => {
    vi.stubGlobal('window', {})
    expect(write_stored_endpoint(CUSTOM_ENDPOINT)).toBe(false)
  })

  it('returns false when localStorage access throws', () => {
    vi.stubGlobal('window', {
      localStorage: {
        setItem: () => {
          throw new Error('QuotaExceededError')
        },
      },
    })
    expect(write_stored_endpoint(CUSTOM_ENDPOINT)).toBe(false)
  })
})

describe('get_current_endpoint', () => {
  it('returns the default endpoint without window', () => {
    expect(get_current_endpoint()).toBe(HIVE_API_ENDPOINT)
  })

  it.each([
    JSON.stringify('http://api.example.com'),
    JSON.stringify('javascript:alert(1)'),
    JSON.stringify('JAVASCRIPT:alert(1)'),
    JSON.stringify('data:text/plain,x'),
    JSON.stringify('ws://api.example.com'),
    JSON.stringify(''),
    JSON.stringify(42),
    JSON.stringify({ url: 'https://api.example.com' }),
    'https://api.example.com',
    'not json',
    null,
  ])('falls back to the default for stored %j', (stored) => {
    stub_storage(stored)
    expect(get_current_endpoint()).toBe(HIVE_API_ENDPOINT)
  })

  it('uses a stored https endpoint', () => {
    stub_storage(JSON.stringify('https://api.example.com'))
    expect(get_current_endpoint()).toBe('https://api.example.com')
  })
})

describe('workerbee endpoint configuration', () => {
  beforeEach(() => {
    vi.resetModules()
    configureEndpoints.mockReset()
  })

  async function load_module() {
    return import('../src/lib/node-endpoint')
  }

  it('configures the default endpoints when nothing is stored', async () => {
    const { ensure_workerbee_endpoints } = await load_module()

    await ensure_workerbee_endpoints()

    expect(configureEndpoints).toHaveBeenCalledTimes(1)
    expect(configureEndpoints).toHaveBeenCalledWith(HIVE_API_ENDPOINTS)
  })

  it('puts a stored https endpoint first and keeps the defaults as fallback', async () => {
    stub_storage(JSON.stringify(CUSTOM_ENDPOINT))
    const { ensure_workerbee_endpoints } = await load_module()

    await ensure_workerbee_endpoints()

    expect(configureEndpoints).toHaveBeenCalledWith([CUSTOM_ENDPOINT, ...HIVE_API_ENDPOINTS])
  })

  it('does not reconfigure on a second call', async () => {
    const { ensure_workerbee_endpoints } = await load_module()

    await ensure_workerbee_endpoints()
    await ensure_workerbee_endpoints()

    expect(configureEndpoints).toHaveBeenCalledTimes(1)
  })

  it('retries the configuration after a failed load', async () => {
    configureEndpoints.mockImplementationOnce(() => {
      throw new Error('Failed to fetch dynamically imported module')
    })
    const { ensure_workerbee_endpoints } = await load_module()

    await expect(ensure_workerbee_endpoints()).rejects.toThrow('Failed to fetch')
    await ensure_workerbee_endpoints()

    expect(configureEndpoints).toHaveBeenCalledTimes(2)
    expect(configureEndpoints).toHaveBeenLastCalledWith(HIVE_API_ENDPOINTS)
  })

  it('select_workerbee_endpoint overrides the configured endpoints', async () => {
    const { ensure_workerbee_endpoints, select_workerbee_endpoint } = await load_module()
    const selected = HIVE_API_ENDPOINTS[HIVE_API_ENDPOINTS.length - 1] ?? CUSTOM_ENDPOINT

    await ensure_workerbee_endpoints()
    await select_workerbee_endpoint(selected)
    await ensure_workerbee_endpoints()

    expect(configureEndpoints).toHaveBeenCalledTimes(2)
    expect(configureEndpoints).toHaveBeenLastCalledWith([
      selected,
      ...HIVE_API_ENDPOINTS.filter((endpoint) => endpoint !== selected),
    ])
  })
})
