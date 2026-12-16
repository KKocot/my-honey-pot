// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Krzysztof Kocot

import { safe_url, stripMarkdownFull } from '../shared/formatters'

export interface PostSeoSource {
  title?: string
  body?: string
  author: string
  created?: string
  json_metadata?: unknown
}

export interface BlogPostingJsonLd {
  '@context': 'https://schema.org'
  '@type': 'BlogPosting'
  headline: string
  description?: string
  datePublished?: string
  author: { '@type': 'Person'; name: string }
  image?: string
}

export interface PostSeo {
  description: string | undefined
  ogImage: string | undefined
  ogType: 'article'
  publishedTime: string | undefined
  jsonLd: BlogPostingJsonLd
}

const DESCRIPTION_MAX_LENGTH = 160
const TIMEZONE_SUFFIX = /(Z|[+-]\d{2}:?\d{2})$/i

function read_metadata(raw: unknown): Record<string, unknown> | null {
  try {
    const parsed: unknown = typeof raw === 'string' ? JSON.parse(raw) : raw
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null
  } catch {
    return null
  }
}

export function build_post_description(body: string | undefined): string | undefined {
  const text = stripMarkdownFull(body ?? '')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (!text) return undefined
  if (text.length <= DESCRIPTION_MAX_LENGTH) return text
  const cut = text.slice(0, DESCRIPTION_MAX_LENGTH - 1)
  const word_end = cut.lastIndexOf(' ')
  return `${(word_end > DESCRIPTION_MAX_LENGTH / 2 ? cut.slice(0, word_end) : cut).trimEnd()}…`
}

/** First json_metadata image as a safe absolute URL; an invalid one drops only this field. */
export function build_post_og_image(json_metadata: unknown): string | undefined {
  const image = read_metadata(json_metadata)?.image
  const first: unknown = Array.isArray(image) ? image[0] : undefined
  return safe_url(first) || undefined
}

// Hive returns `created` as UTC without a zone suffix; Date would otherwise parse it as local time
export function to_utc_iso(created: string | undefined): string | undefined {
  if (typeof created !== 'string' || !created.trim()) return undefined
  const value = created.trim()
  const date = new Date(TIMEZONE_SUFFIX.test(value) ? value : `${value}Z`)
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString()
}

export function build_post_seo(post: PostSeoSource): PostSeo {
  const description = build_post_description(post.body)
  const ogImage = build_post_og_image(post.json_metadata)
  const publishedTime = to_utc_iso(post.created)

  const jsonLd: BlogPostingJsonLd = {
    '@context': 'https://schema.org',
    '@type': 'BlogPosting',
    headline: post.title?.trim() || 'Post',
    author: { '@type': 'Person', name: post.author },
  }
  if (description) jsonLd.description = description
  if (publishedTime) jsonLd.datePublished = publishedTime
  if (ogImage) jsonLd.image = ogImage

  return { description, ogImage, ogType: 'article', publishedTime, jsonLd }
}

/** JSON for an inline <script type="application/ld+json">; '<', '>', '&' escaped so data cannot close the element. */
export function serialize_json_ld(data: object): string {
  return JSON.stringify(data)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u{2028}/gu, '\\u2028')
    .replace(/\u{2029}/gu, '\\u2029')
}
