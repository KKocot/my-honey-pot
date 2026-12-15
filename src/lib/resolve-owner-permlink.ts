// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Krzysztof Kocot

// Hive permlinks never contain a dot, so a trailing extension means a static file request
// (favicon.ico, robots.txt) that must not trigger a Hive fetch.
const FILE_EXTENSION = /\.[a-z0-9]{1,10}$/i

/** Owner post permlink from a catch-all slug ("permlink" or "@owner/permlink"), else null. */
export function resolve_owner_permlink(slug: string, owner: string): string | null {
  const parts = slug.split('/')
  const permlink = resolve_segments(parts, owner)
  if (!permlink || FILE_EXTENSION.test(permlink)) return null
  return permlink
}

function resolve_segments(parts: string[], owner: string): string | null {
  if (parts.length === 1) return parts[0] || null
  if (parts.length !== 2) return null
  const url_author = parts[0].replace(/^@/, '').toLowerCase()
  return url_author === owner && parts[1] ? parts[1] : null
}
