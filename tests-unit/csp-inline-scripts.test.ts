import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import islandScript from '@astrojs/runtime/_internal/server/astro-island.prebuilt.js'
import islandScriptDev from '@astrojs/runtime/_internal/server/astro-island.prebuilt-dev.js'
import idleDirective from '@astrojs/runtime/_internal/client/idle.prebuilt.js'
import loadDirective from '@astrojs/runtime/_internal/client/load.prebuilt.js'
import mediaDirective from '@astrojs/runtime/_internal/client/media.prebuilt.js'
import onlyDirective from '@astrojs/runtime/_internal/client/only.prebuilt.js'
import visibleDirective from '@astrojs/runtime/_internal/client/visible.prebuilt.js'
import { getDefaultClientDirectives } from '@astrojs/runtime/_internal/core/client-directive/default.js'
import { generateCspDigest } from '@astrojs/runtime/_internal/core/encryption.js'
import { getPrescripts } from '@astrojs/runtime/_internal/server/scripts.js'
import { generateHydrationScript } from 'solid-js/web'

vi.mock('astro:middleware', () => ({
  defineMiddleware: <T>(handler: T) => handler,
}))

const { onRequest } = await import('../src/middleware')

type Handler = (
  context: { locals: { nonce?: string } },
  next: () => Promise<Response>,
) => Promise<Response>

const handler = onRequest as unknown as Handler

const RUNTIME_INTERNAL = '@astrojs/runtime/_internal/'
const ALLOWLIST_SPECIFIERS = [
  '@astrojs/runtime/_internal/server/astro-island.prebuilt.js',
  '@astrojs/runtime/_internal/server/astro-island.prebuilt-dev.js',
  '@astrojs/runtime/_internal/client/idle.prebuilt.js',
  '@astrojs/runtime/_internal/client/load.prebuilt.js',
  '@astrojs/runtime/_internal/client/media.prebuilt.js',
  '@astrojs/runtime/_internal/client/only.prebuilt.js',
  '@astrojs/runtime/_internal/client/visible.prebuilt.js',
]

const SOLID_HYDRATION_SCRIPT =
  /<script[^>]*>([\s\S]*?)<\/script>/.exec(generateHydrationScript())?.[1] ?? ''

const ALLOWLIST: Record<string, string> = {
  islandScript,
  islandScriptDev,
  idleDirective,
  loadDirective,
  mediaDirective,
  onlyDirective,
  visibleDirective,
  SOLID_HYDRATION_SCRIPT,
}

function sha256(body: string): string {
  return `sha256-${createHash('sha256').update(body).digest('base64')}`
}

const ALLOWLIST_HASHES = new Set(Object.values(ALLOWLIST).map((body) => sha256(body.trim())))

function nonce_from(csp: string | null): string | undefined {
  return csp?.match(/'nonce-([^']+)'/)?.[1]
}

function astro_rendered_scripts(): string {
  const directives = getDefaultClientDirectives()
  const result = { clientDirectives: directives } as unknown as Parameters<typeof getPrescripts>[0]
  return [...directives.keys()].map((name) => getPrescripts(result, 'both', name)).join('')
}

describe('CSP inline script allowlist sources', () => {
  it('middleware imports exactly the runtime modules this test checks', () => {
    const source = readFileSync(new URL('../src/middleware.ts', import.meta.url), 'utf8')
    const imported = [...source.matchAll(/from\s+["']([^"']+)["']/g)]
      .map((match) => match[1])
      .filter((specifier) => specifier.startsWith(RUNTIME_INTERNAL))

    expect(imported.sort()).toEqual([...ALLOWLIST_SPECIFIERS].sort())
  })

  it.each(ALLOWLIST_SPECIFIERS)('import path %s resolves to an existing file', (specifier) => {
    const require = createRequire(import.meta.url)
    expect(existsSync(require.resolve(specifier))).toBe(true)
  })

  it.each(Object.entries(ALLOWLIST))('allowlist entry %s is a non-empty string', (_name, body) => {
    expect(typeof body).toBe('string')
    expect(body.trim()).not.toBe('')
  })

  it('covers every client directive Astro registers by default', async () => {
    const directives = getDefaultClientDirectives()
    expect(directives.size).toBeGreaterThan(0)

    for (const [name, body] of directives) {
      const astro_hash = await generateCspDigest(body.trim(), 'SHA-256')
      expect(ALLOWLIST_HASHES.has(astro_hash), `directive "${name}"`).toBe(true)
    }
  })

  it('matches the island scripts Astro hashes for its own CSP', async () => {
    for (const body of [islandScript, islandScriptDev]) {
      const astro_hash = await generateCspDigest(body.trim(), 'SHA-256')
      expect(ALLOWLIST_HASHES.has(astro_hash)).toBe(true)
    }
  })
})

describe('CSP nonce on scripts emitted by Astro and Solid', () => {
  beforeAll(() => {
    vi.stubEnv('DEV', false)
  })

  afterAll(() => {
    vi.unstubAllEnvs()
  })

  it('nonces only allowlisted scripts with the nonce from the CSP header', async () => {
    const rogue = '<script>alert(1)</script>'
    const page = `<!doctype html><html><head>${generateHydrationScript()}</head><body>${astro_rendered_scripts()}${rogue}</body></html>`
    const response = new Response(page, {
      status: 200,
      headers: { 'content-type': 'text/html; charset=utf-8' },
    })

    const context: { locals: { nonce?: string } } = { locals: {} }
    const result = await handler(context, async () => response)
    const nonce = nonce_from(result.headers.get('content-security-policy'))
    expect(nonce).toBeTruthy()
    expect(nonce).toBe(context.locals.nonce)

    const html = await result.text()
    const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)]
    const trusted = scripts.filter(([, , body]) => body.trim() !== 'alert(1)')
    expect(trusted.length).toBeGreaterThan(getDefaultClientDirectives().size)

    for (const [, attrs, body] of trusted) {
      expect(attrs).toContain(`nonce="${nonce}"`)
      expect(ALLOWLIST_HASHES.has(sha256(body.trim()))).toBe(true)
    }
    expect(html).toContain(rogue)
  })
})
