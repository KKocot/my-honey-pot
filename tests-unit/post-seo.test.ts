import { describe, expect, it } from 'vitest'
import { build_post_seo, serialize_json_ld, type PostSeoSource } from '../src/lib/post-seo'

function post(overrides: Partial<PostSeoSource> = {}): PostSeoSource {
  return {
    title: 'Hello Hive',
    body: '# Heading\n\nSome **bold** text with a [link](https://example.com) and ![img](https://x.com/a.png).',
    author: 'alice',
    created: '2026-03-01T22:30:00',
    json_metadata: JSON.stringify({ image: ['https://images.hive.blog/a.png'] }),
    ...overrides,
  }
}

describe('post SEO og:image', () => {
  it('uses the first json_metadata image as a normalized absolute URL', () => {
    const seo = build_post_seo(post())
    expect(seo.ogImage).toBe('https://images.hive.blog/a.png')
    expect(seo.jsonLd.image).toBe('https://images.hive.blog/a.png')
  })

  it.each(['javascript:alert(1)', 'http://[', 'not a url', '//evil.com/a.png', 42, null])(
    'drops only the image for invalid value %j and keeps the rest of the post',
    (image) => {
      const seo = build_post_seo(post({ json_metadata: JSON.stringify({ image: [image] }) }))
      expect(seo.ogImage).toBeUndefined()
      expect(seo.jsonLd).not.toHaveProperty('image')
      expect(seo.ogType).toBe('article')
      expect(seo.jsonLd.headline).toBe('Hello Hive')
      expect(seo.description).toBeTruthy()
    }
  )

  it.each([
    ['no image key', JSON.stringify({ tags: ['hive'] })],
    ['empty image list', JSON.stringify({ image: [] })],
    ['malformed metadata JSON', '{not json'],
    ['missing metadata', undefined],
  ])('omits og:image when there is %s', (_label, json_metadata) => {
    const seo = build_post_seo(post({ json_metadata }))
    expect(seo.ogImage).toBeUndefined()
    expect(seo.jsonLd).not.toHaveProperty('image')
    expect(seo.publishedTime).toBeDefined()
  })
})

describe('post SEO datePublished', () => {
  it('treats Hive timestamps without a zone as UTC', () => {
    const seo = build_post_seo(post({ created: '2026-03-01T22:30:00' }))
    expect(seo.publishedTime).toBe('2026-03-01T22:30:00.000Z')
    expect(seo.jsonLd.datePublished).toBe('2026-03-01T22:30:00.000Z')
  })

  it('converts an explicit offset to UTC', () => {
    expect(build_post_seo(post({ created: '2026-03-02T00:30:00+02:00' })).publishedTime).toBe('2026-03-01T22:30:00.000Z')
  })

  it('omits the date when created is invalid', () => {
    const seo = build_post_seo(post({ created: 'yesterday' }))
    expect(seo.publishedTime).toBeUndefined()
    expect(seo.jsonLd).not.toHaveProperty('datePublished')
  })
})

describe('post SEO description', () => {
  it('strips markdown and keeps text', () => {
    expect(build_post_seo(post()).description).toBe('Heading Some bold text with a and .')
  })

  it('caps long bodies at 160 characters', () => {
    const description = build_post_seo(post({ body: 'word '.repeat(100) })).description ?? ''
    expect(description.length).toBeLessThanOrEqual(160)
    expect(description.endsWith('…')).toBe(true)
  })

  it('is undefined for an image-only body so the layout default applies', () => {
    expect(build_post_seo(post({ body: '![x](https://x.com/a.png)' })).description).toBeUndefined()
  })
})

describe('JSON-LD serialization', () => {
  it('escapes "<" so a title cannot close the script element', () => {
    const seo = build_post_seo(post({ title: '</script><script>alert(1)</script>' }))
    const json = serialize_json_ld(seo.jsonLd)
    expect(json).not.toContain('<')
    expect(json).not.toContain('>')
    expect(json).toContain('\\u003c/script\\u003e')
    expect(JSON.parse(json).headline).toBe('</script><script>alert(1)</script>')
  })

  it('produces a BlogPosting with author and headline', () => {
    const parsed = JSON.parse(serialize_json_ld(build_post_seo(post()).jsonLd))
    expect(parsed).toMatchObject({
      '@context': 'https://schema.org',
      '@type': 'BlogPosting',
      headline: 'Hello Hive',
      author: { '@type': 'Person', name: 'alice' },
      datePublished: '2026-03-01T22:30:00.000Z',
    })
  })
})
