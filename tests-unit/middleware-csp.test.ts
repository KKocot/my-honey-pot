import { describe, expect, it, vi } from 'vitest'

vi.mock('astro:middleware', () => ({
  defineMiddleware: <T>(handler: T) => handler,
}))

const { onRequest } = await import('../src/middleware')

type Handler = (
  context: { locals: { nonce?: string } },
  next: () => Promise<Response>,
) => Promise<Response>

const handler = onRequest as unknown as Handler

async function run(response: Response) {
  const context: { locals: { nonce?: string } } = { locals: {} }
  const result = await handler(context, async () => response)
  return { context, result }
}

function html_response(): Response {
  return new Response('<!doctype html><html><body><p>hi</p></body></html>', {
    status: 200,
    headers: { 'content-type': 'text/html; charset=utf-8' },
  })
}

function nonce_from(csp: string | null): string | undefined {
  return csp?.match(/'nonce-([^']+)'/)?.[1]
}

describe('middleware CSP header', () => {
  it('sets Content-Security-Policy with a script nonce on text/html responses', async () => {
    const { context, result } = await run(html_response())

    const csp = result.headers.get('content-security-policy')
    expect(csp).toContain("'nonce-")
    expect(csp).toMatch(/script-src [^;]*'nonce-[^']+'/)
    expect(csp).toContain("object-src 'none'")
    expect(csp).toContain("frame-ancestors 'none'")
    expect(nonce_from(csp)).toBe(context.locals.nonce)
    expect(result.headers.get('x-content-type-options')).toBe('nosniff')
  })

  it('uses a different nonce for each request', async () => {
    const first = await run(html_response())
    const second = await run(html_response())

    const first_nonce = nonce_from(first.result.headers.get('content-security-policy'))
    const second_nonce = nonce_from(second.result.headers.get('content-security-policy'))
    expect(first_nonce).toBeTruthy()
    expect(second_nonce).toBeTruthy()
    expect(first_nonce).not.toBe(second_nonce)
  })

  it('passes non-HTML responses through untouched, without a CSP header', async () => {
    const json = new Response('{"ok":true}', {
      status: 201,
      headers: { 'content-type': 'application/json' },
    })

    const { context, result } = await run(json)

    expect(result).toBe(json)
    expect(result.headers.get('content-security-policy')).toBeNull()
    expect(await result.text()).toBe('{"ok":true}')
    expect(context.locals.nonce).toBeTruthy()
  })
})
