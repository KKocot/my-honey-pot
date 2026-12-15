import { describe, expect, it } from 'vitest'
import { SpotifyEmbedder } from '../src/lib/renderer/embedder/SpotifyEmbedder'

const SIZE = { width: 640, height: 480 }

function iframe_attr(html: string, name: string): string | undefined {
  const tag = html.match(/<iframe\b[^>]*>/i)?.[0]
  if (!tag) return undefined
  return tag.match(new RegExp(`\\s${name}="([^"]*)"`, 'i'))?.[1]
}

describe('SpotifyEmbedder.processEmbed', () => {
  const embedder = new SpotifyEmbedder()

  it.each([
    ['track', 'embed/track/4iV5W9uYEdYUVa79Axb7Rh'],
    ['podcast episode', 'embed-podcast/episode/37i9dQZF1DXcBWIGoYBM5M'],
  ])('sandboxes the %s iframe like the other embedders', (_case, id) => {
    const html = embedder.processEmbed(id, SIZE)
    const tokens = (iframe_attr(html, 'sandbox') ?? '').split(/\s+/).filter(Boolean)

    expect(iframe_attr(html, 'src')).toBe(`https://open.spotify.com/${id}`)
    expect(tokens.sort()).toEqual(['allow-popups', 'allow-presentation', 'allow-same-origin', 'allow-scripts'])
    expect(tokens).not.toContain('allow-top-navigation')
  })

  it('grants encrypted-media without camera, microphone or geolocation', () => {
    const html = embedder.processEmbed('embed/track/4iV5W9uYEdYUVa79Axb7Rh', SIZE)
    const features = (iframe_attr(html, 'allow') ?? '').split(';').map((f) => f.trim())

    expect(features).toContain('encrypted-media')
    for (const forbidden of ['camera', 'microphone', 'geolocation']) {
      expect(features).not.toContain(forbidden)
    }
  })
})
