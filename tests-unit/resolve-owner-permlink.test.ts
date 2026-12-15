import { describe, expect, it } from 'vitest'
import { resolve_owner_permlink } from '../src/lib/resolve-owner-permlink'

const owner = 'owner'

describe('resolve_owner_permlink', () => {
  it('resolves a bare permlink', () => {
    expect(resolve_owner_permlink('moj-post', owner)).toBe('moj-post')
  })

  it('resolves an @owner/permlink path', () => {
    expect(resolve_owner_permlink('@owner/moj-post', owner)).toBe('moj-post')
  })

  it('matches the URL author case-insensitively', () => {
    expect(resolve_owner_permlink('@Owner/moj-post', owner)).toBe('moj-post')
  })

  it('rejects a foreign author', () => {
    expect(resolve_owner_permlink('@inny/post', owner)).toBeNull()
  })

  it('rejects static file requests', () => {
    expect(resolve_owner_permlink('favicon.ico', owner)).toBeNull()
    expect(resolve_owner_permlink('robots.txt', owner)).toBeNull()
    expect(resolve_owner_permlink('@owner/x.png', owner)).toBeNull()
  })

  it('rejects empty and deeper paths', () => {
    expect(resolve_owner_permlink('', owner)).toBeNull()
    expect(resolve_owner_permlink('@owner/', owner)).toBeNull()
    expect(resolve_owner_permlink('@owner/a/b', owner)).toBeNull()
  })
})
