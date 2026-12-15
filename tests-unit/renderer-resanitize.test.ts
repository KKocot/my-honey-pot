import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderPostBody } from '../src/lib/renderer'
import {
  DefaultRenderer,
  HiveLinkRewritePlugin,
  ImagePlaceholderPlugin,
  TablePlugin,
  type RendererPlugin,
} from '../src/lib/renderer/index'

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

function with_class(html: string, cls: string): Tag[] {
  return tags(html).filter((t) => (t.attrs.class ?? '').split(/\s+/).includes(cls))
}

const YT_ID = 'dQw4w9WgXcQ'
const YT_URL = `https://www.youtube.com/watch?v=${YT_ID}`
const BLOG_URL = 'https://blog.example'

const INJECTED = [
  '<script>window.pwned_script = 1</script>',
  '<img src="https://images.hive.blog/x.png" onerror="window.pwned_onerror = 1">',
  '<a href="javascript:window.pwned_href = 1">click</a>',
  '<iframe src="https://evil.example/frame"></iframe>',
].join('')

const injecting_plugin: RendererPlugin = {
  name: 'injecting-plugin',
  postProcess: (text: string) => text + INJECTED,
}

function make_renderer(plugins: RendererPlugin[]): DefaultRenderer {
  return new DefaultRenderer({
    baseUrl: `${BLOG_URL}/`,
    breaks: true,
    skipSanitization: false,
    allowInsecureScriptTags: false,
    addNofollowToLinks: true,
    addTargetBlankToLinks: true,
    cssClassForInternalLinks: '',
    cssClassForExternalLinks: 'link-external',
    doNotShowImages: false,
    ipfsPrefix: 'https://ipfs.io/ipfs/',
    assetsWidth: 640,
    assetsHeight: 480,
    plugins,
    imageProxyFn: (url: string) => url,
    usertagUrlFn: (account: string) => `${BLOG_URL}/@${account}`,
    hashtagUrlFn: (hashtag: string) => `${BLOG_URL}/trending/${hashtag}`,
    communityUrlFn: (community: string) => `${BLOG_URL}/${community}`,
    isLinkSafeFn: (url: string) => url.startsWith('/') && !url.startsWith('//'),
    addExternalCssClassToMatchingLinksFn: (url: string) => !(url.startsWith('/') && !url.startsWith('//')),
  })
}

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('output re-sanitization: hostile postProcess plugin output', () => {
  const renderer = make_renderer([
    new TablePlugin(),
    new HiveLinkRewritePlugin(),
    new ImagePlaceholderPlugin(),
    injecting_plugin,
  ])

  it('strips script, on* handlers, javascript: URLs and non-whitelisted iframes', () => {
    const html = renderer.render(`Watch this:\n\n${YT_URL}\n\nnice`)

    expect(html).not.toMatch(/<script/i)
    expect(html).not.toContain('pwned_script')
    expect(html).not.toMatch(/onerror/i)
    expect(html).not.toContain('pwned_onerror')
    expect(html).not.toMatch(/javascript:/i)
    expect(html).not.toContain('pwned_href')
    expect(html).not.toContain('evil.example')
  })

  it('drops the rejected iframe entirely and keeps the legitimate YouTube embed', () => {
    const html = renderer.render(`Watch this:\n\n${YT_URL}\n\nnice`)

    const frames = iframes(html)
    expect(frames).toHaveLength(1)
    expect(frames[0].attrs.src).toBe(`https://www.youtube.com/embed/${YT_ID}`)
    expect(frames[0].attrs.sandbox).toBeTruthy()
    expect(with_class(html, 'videoWrapper')).toHaveLength(1)
  })

  it('keeps the injected link text and image without the dangerous attributes', () => {
    const html = renderer.render('plain text')

    const injected_link = links(html).find((a) => !a.attrs.href)
    expect(injected_link).toBeDefined()
    expect(html).toContain('>click</a>')
    const injected_img = tags(html).find((t) => t.name === 'img' && t.attrs.src === 'https://images.hive.blog/x.png')
    expect(injected_img).toBeDefined()
    expect(Object.keys(injected_img?.attrs ?? {})).not.toContain('onerror')
  })
})

describe('output re-sanitization: regressions on legitimate output', () => {
  it('renders a YouTube URL as exactly one iframe inside a videoWrapper', () => {
    const html = renderPostBody(`Watch this:\n\n${YT_URL}\n\nnice`)

    const frames = iframes(html)
    expect(frames).toHaveLength(1)
    expect(frames[0].attrs.src).toContain(YT_ID)
    expect(new URL(frames[0].attrs.src).hostname).toBe('www.youtube.com')
    expect(with_class(html, 'videoWrapper')).toHaveLength(1)
  })

  it('keeps rel, target and link-external class on an external link', () => {
    const html = renderPostBody('[docs](https://example.com/page)')

    const external = links(html).filter((a) => a.attrs.href === 'https://example.com/page')
    expect(external).toHaveLength(1)
    expect(external[0].attrs.rel ?? '').toContain('noopener')
    expect(external[0].attrs.rel ?? '').toContain('nofollow')
    expect(external[0].attrs.target).toBe('_blank')
    expect((external[0].attrs.class ?? '').split(/\s+/)).toContain('link-external')
  })

  it.each([
    ['https://peakd.com//evil.com/x'],
    ['https://peakd.com/\\evil.com/x'],
  ])('does not rewrite %s into a protocol-relative link', (url) => {
    const html = renderPostBody(`[go](${url})`)

    const anchors = links(html).filter((a) => a.attrs.href !== undefined)
    expect(anchors).toHaveLength(1)
    expect(anchors[0].attrs.href.startsWith('//')).toBe(false)
    expect(anchors[0].attrs.href.startsWith('/\\')).toBe(false)
    expect(anchors[0].attrs.rel ?? '').toContain('noopener')
    expect(anchors[0].attrs.target).toBe('_blank')
    expect((anchors[0].attrs.class ?? '').split(/\s+/)).toContain('link-external')
  })

  it.each([
    ['https://peakd.com//evil.com/x'],
    ['https://peakd.com/\\evil.com/x'],
    ['https://peakd.com/&#47;evil.com/x'],
    ['https://peakd.com/%2Fevil.com/x'],
    ['https://peakd.com/%5Cevil.com/x'],
  ])('HiveLinkRewritePlugin leaves %s external with its rel/target/class', (url) => {
    const input = `<a href="${url}" rel="nofollow noopener" target="_blank" class="link-external">go</a>`

    expect(new HiveLinkRewritePlugin().postProcess(input)).toBe(input)
  })

  it('still rewrites a regular peakd post link to a relative internal path', () => {
    const html = renderPostBody('[post](https://peakd.com/@user/post)')

    const anchors = links(html).filter((a) => a.attrs.href !== undefined)
    expect(anchors).toHaveLength(1)
    expect(anchors[0].attrs.href).toBe('/@user/post')
    expect(anchors[0].attrs.target).toBeUndefined()
    expect((anchors[0].attrs.class ?? '').split(/\s+/)).not.toContain('link-external')
  })

  it('keeps the TablePlugin scroll wrapper style', () => {
    const html = renderPostBody('| a | b |\n| --- | --- |\n| 1 | 2 |')

    const wrapper = tags(html).find((t) => t.name === 'div' && (t.attrs.style ?? '').includes('overflow-x'))
    expect(wrapper).toBeDefined()
    expect(wrapper?.attrs.style.replace(/\s+/g, '')).toContain('overflow-x:auto')
    expect(html).toMatch(/<table/i)
  })

  it('keeps the ImagePlaceholderPlugin wrapper classes around images', () => {
    const html = renderPostBody('![x](https://images.hive.blog/x.png)')

    expect(with_class(html, 'img-placeholder-wrapper')).toHaveLength(1)
    expect(with_class(html, 'img-placeholder-skeleton')).toHaveLength(1)
    expect(tags(html).filter((t) => t.name === 'img')).toHaveLength(1)
  })
})
