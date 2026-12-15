// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Krzysztof Kocot

import { HIVE_API_ENDPOINT, HIVE_API_ENDPOINTS } from "./config";

const NODE_STORAGE_KEY = 'hive-node-endpoint';

function is_https_url(value: string): boolean {
  return URL.canParse(value) && new URL(value).protocol === 'https:';
}

/** Persist the user-selected https node; false when rejected (non-https) or storage is unavailable. */
export function write_stored_endpoint(url: string): boolean {
  if (typeof window !== 'object' || !is_https_url(url)) return false;
  try {
    if (!window.localStorage) return false;
    window.localStorage.setItem(NODE_STORAGE_KEY, JSON.stringify(url));
    return true;
  } catch {
    return false;
  }
}

/** User-selected https node from localStorage, or null when absent/invalid. */
export function read_stored_endpoint(): string | null {
  if (typeof window !== 'object') return null;
  // localStorage access throws in Safari private mode / blocked storage; malformed values also land here
  try {
    const stored = window.localStorage?.getItem(NODE_STORAGE_KEY);
    if (!stored) return null;
    const parsed: unknown = JSON.parse(stored);
    if (typeof parsed === 'string' && new URL(parsed).protocol === 'https:') {
      return parsed;
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Get current API endpoint from localStorage (user-selected node) or config fallback.
 * Used by broadcast-chain, signer-relay, and hbauth-service.
 */
export function get_current_endpoint(): string {
  return read_stored_endpoint() ?? HIVE_API_ENDPOINT;
}

let workerbee_endpoints: Promise<void> | null = null;

async function configure_workerbee(selected: string | null): Promise<void> {
  // Lazy: keeps workerbee out of bundles that only need get_current_endpoint
  const { configureEndpoints } = await import('@hiveio/workerbee/blog-logic');
  configureEndpoints(
    selected
      ? [selected, ...HIVE_API_ENDPOINTS.filter((endpoint) => endpoint !== selected)]
      : HIVE_API_ENDPOINTS,
  );
}

function track(configuring: Promise<void>): Promise<void> {
  // A failed chunk load must not stick: the next caller retries the configuration
  const tracked: Promise<void> = configuring.catch((error: unknown) => {
    if (workerbee_endpoints === tracked) workerbee_endpoints = null;
    throw error;
  });
  workerbee_endpoints = tracked;
  return tracked;
}

/** Configure workerbee once: stored user node first, then defaults (server: defaults only). */
export function ensure_workerbee_endpoints(): Promise<void> {
  return workerbee_endpoints ?? track(configure_workerbee(read_stored_endpoint()));
}

/** Point workerbee at a newly selected node; the remaining defaults stay as fallback. */
export function select_workerbee_endpoint(url: string): Promise<void> {
  return track(configure_workerbee(url));
}
