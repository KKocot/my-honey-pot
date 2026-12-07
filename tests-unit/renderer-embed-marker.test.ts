import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderPostBody } from '../src/lib/renderer'

const TAG_RE = /<([a-z][^\s/>]*)((?:\s*[^\s"'=<>/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+))?)*)\s*\/?>/gi
const ATTR_RE = /([^\s"'=<>/]+)(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+))?/g

interface Tag {
  name: string
  attrs: Record<string, string>
}

function tags(html: string): Tag[] {
  const out: Tag[] = []
  for (const m of html.matchAll(TAG_RE)) {
    const attrs: Record<string, string> = {}
    for (const a of m[2].matchAll(ATTR_RE)) {
      const eq = a[0].indexOf('=')
      const name = (eq === -1 ? a[0] : a[0].slice(0, eq)).trim().toLowerCase()
      attrs[name] = eq === -1 ? '' : a[0].slice(eq + 1).trim().replace(/^["']|["']$/g, '')
    }
    out.push({ name: m[1].toLowerCase(), attrs })
  }
  return out
}

function iframes(html: string): Tag[] {
  return tags(html).filter((t) => t.name === 'iframe')
}

function links(html: string): Tag[] {
  return tags(html).filter((t) => t.name === 'a')
}

function video_wrappers(html: string): number {
  return tags(html).filter((t) => (t.attrs.class ?? '').split(/\s+/).includes('videoWrapper')).length
}

const YT_ID = 'dQw4w9WgXcQ'
const YT_URL = `https://www.youtube.com/watch?v=${YT_ID}`
const FIXED_BYTE = 0xab
const TOKEN = FIXED_BYTE.toString(16).repeat(12)
const MARKER_PREFIX = '~~~ embed'

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('embed marker: honest content (K1)', () => {
  beforeEach(() => {
    const fill_fixed = (array: Uint8Array): Uint8Array => array.fill(FIXED_BYTE)
    vi.spyOn(globalThis.crypto, 'getRandomValues').mockImplementation(
      fill_fixed as unknown as typeof globalThis.crypto.getRandomValues
    )
  })

  it('embeds a standalone YouTube URL as exactly one iframe without leaking the token', () => {
    const html = renderPostBody(`Watch this:\n\n${YT_URL}\n\nnice`)
    expect(iframes(html)).toHaveLength(1)
    expect(iframes(html)[0].attrs.src).toContain(YT_ID)
    expect(html).not.toContain(TOKEN)
    expect(html).not.toContain(MARKER_PREFIX)
  })

  it.each([
    ['URL inside a URL query', `see https://evil.tld/?u=https://youtu.be/${YT_ID} now`],
    ['URL in parentheses', `(${YT_URL})`],
    ['URL after #', `#${YT_URL}`],
    ['URL after @', `@${YT_URL}`],
    ['URL inside <details>', `<details><summary>s</summary>${YT_URL}</details>`],
    ['URL inside <center>', `<center>${YT_URL}</center>`],
  ])('never leaks the token or a raw marker for %s', (_case, body) => {
    const html = renderPostBody(body)
    expect(html).not.toContain(TOKEN)
    expect(html).not.toContain(MARKER_PREFIX)
  })

  it('keeps rel and class on an external link wrapping a nested YouTube URL', () => {
    const html = renderPostBody(`see https://evil.tld/?u=https://youtu.be/${YT_ID} now`)
    const evil = links(html).filter((a) => (a.attrs.href ?? '').startsWith('https://evil.tld/'))
    expect(evil.length).toBeGreaterThan(0)
    for (const a of evil) {
      expect(a.attrs.rel ?? '').toContain('noopener')
      expect(a.attrs.class ?? '').toContain('link-external')
    }
  })
})

describe('embed marker: crypto unavailable (K1)', () => {
  const original_crypto = globalThis.crypto

  it('renders the link without embeds and without throwing', () => {
    vi.stubGlobal('crypto', undefined)
    expect(globalThis.crypto).toBeUndefined()

    let html = ''
    expect(() => {
      html = renderPostBody(`Watch this:\n\n${YT_URL}\n\nnice`)
    }).not.toThrow()

    expect(links(html).some((a) => (a.attrs.href ?? '').includes(YT_ID))).toBe(true)
    expect(iframes(html)).toEqual([])
    expect(video_wrappers(html)).toBe(0)
    expect(html).not.toContain(MARKER_PREFIX)
  })

  it('restores globalThis.crypto after the stub', () => {
    expect(globalThis.crypto).toBe(original_crypto)
    expect(typeof globalThis.crypto.getRandomValues).toBe('function')
  })
})

describe('embed marker: attacker vectors without the token (K2)', () => {
  const WRONG_TOKEN = '0'.repeat(24)
  const markers: [string, string][] = [
    ['legacy format', `~~~ embed:${YT_ID} youtube ~~~`],
    ['guessed format, wrong token (colon)', `~~~ embed:${WRONG_TOKEN}:${YT_ID} youtube ~~~`],
    ['guessed format, wrong token (space)', `~~~ embed:${WRONG_TOKEN} ${YT_ID} youtube ~~~`],
    ['guessed format, wrong token (suffix)', `~~~ embed:${YT_ID} youtube ${WRONG_TOKEN} ~~~`],
    ['guessed format, wrong token (prefix)', `~~~ ${WRONG_TOKEN} embed:${YT_ID} youtube ~~~`],
  ]

  const url_encode_all = (s: string): string =>
    Array.from(s)
      .map((c) => '%' + c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0'))
      .join('')

  const contexts: [string, (marker: string) => string][] = [
    ['plain text', (m) => m],
    ['img alt', (m) => `<img src="https://images.hive.blog/x.png" alt="${m}">`],
    ['link title', (m) => `<a href="https://example.com/" title="${m}">x</a>`],
    ['link href', (m) => `<a href="${m}">x</a>`],
    ['img src', (m) => `<img src="${m}">`],
    ['markdown link href', (m) => `[x](${encodeURI(m)})`],
    ['HTML comment', (m) => `before <!-- ${m} --> after`],
    ['URL-encoded text', (m) => encodeURIComponent(m)],
    ['fully URL-encoded href', (m) => `<a href="https://example.com/?q=${url_encode_all(m)}">x</a>`],
    ['decimal entity', (m) => m.replace(/^~/, '&#126;')],
    ['hex entities', (m) => m.replace(/^~~~/, '&#x7e;&#x7E;&#x7e;')],
    ['named-ish entity mix', (m) => m.replace(/:/, '&colon;')],
    ['split by tags', (m) => m.replace(/^~~~ /, '~~<b></b>~ ').replace(' embed', ' em<i></i>bed')],
    ['glued after sanitize', (m) => m.replace(/^~~~ /, '~~~ <x></x>')],
    ['glued after sanitize (script)', (m) => m.replace(/^~~~ /, '~~~ <script>x</script>')],
    ['inside <details>', (m) => `<details><summary>s</summary>${m}</details>`],
    ['inside <center>', (m) => `<center>${m}</center>`],
  ]

  const cases = contexts.flatMap(([ctx, wrap]) =>
    markers.map(([kind, marker]) => [`${ctx} / ${kind}`, wrap(marker)] as const)
  )

  it.each(cases)('produces no iframe and no videoWrapper for %s', (_case, body) => {
    const html = renderPostBody(body)
    expect(iframes(html)).toEqual([])
    expect(video_wrappers(html)).toBe(0)
  })

  it.each([
    ['gist id carrying a youtube marker', `<script src="https://gist.github.com/u/${YT_ID} youtube ~~~ x.js"></script>`],
    ['gist id carrying a full marker', `<script src="https://gist.github.com/u/x ~~~ embed: ${YT_ID} youtube ~~~.js"></script>`],
  ])('produces no iframe and no videoWrapper for %s', (_case, body) => {
    const html = renderPostBody(body)
    expect(iframes(html)).toEqual([])
    expect(video_wrappers(html)).toBe(0)
  })
})
