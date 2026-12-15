// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Krzysztof Kocot

import {
  OnlineClient,
  OfflineClient,
  type AuthStatus,
  type ClientOptions,
  type KeyAuthorityType,
} from '@hiveio/hb-auth';
import { HIVE_CHAIN_ID, HIVE_API_ENDPOINT } from './config';
import { SESSION_TIMEOUT_MS } from '../components/auth/auth-store';

// ============================================================================
// Configuration
// ============================================================================

/** hb-auth `sessionTimeout` is in seconds (beekeeper unlockTimeout), not milliseconds */
export const HBAUTH_SESSION_TIMEOUT_S = SESSION_TIMEOUT_MS / 1000;

// ============================================================================
// Worker URL Resolution
// ============================================================================

/**
 * Served by src/pages/auth/worker.js.ts with its own CSP; must stay next to
 * public/auth/assets because the worker resolves its WASM relative to its own URL.
 */
function getWorkerUrl(): string {
  return '/auth/worker.js';
}

// ============================================================================
// Client Options
// ============================================================================

/** Same key NodeSwitcher.tsx persists the user-selected node under */
const NODE_STORAGE_KEY = 'hive-node-endpoint';

function isHttpsUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  try {
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
}

/** localStorage access throws in sandboxed iframes / blocked storage, so every step is guarded */
function readStoredNodeEndpoint(): string | undefined {
  if (typeof window !== 'object') return undefined;
  try {
    const raw = window.localStorage?.getItem(NODE_STORAGE_KEY);
    if (!raw) return undefined;
    const parsed: unknown = JSON.parse(raw);
    return isHttpsUrl(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

function getDefaultClientOptions(): ClientOptions {
  return {
    sessionTimeout: HBAUTH_SESSION_TIMEOUT_S,
    chainId: HIVE_CHAIN_ID,
    node: readStoredNodeEndpoint() ?? HIVE_API_ENDPOINT,
    workerUrl: getWorkerUrl(),
  };
}

// ============================================================================
// Singleton Instances
// ============================================================================

let onlineClientPromise: Promise<OnlineClient> | undefined = undefined;
let onlineClient: OnlineClient | undefined = undefined;
let offlineClientPromise: Promise<OfflineClient> | undefined = undefined;

// Reset on HMR in dev mode
if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    onlineClientPromise = undefined;
    onlineClient = undefined;
    offlineClientPromise = undefined;
  });
}

// ============================================================================
// Online Client (for browser with network access)
// ============================================================================

/**
 * Create and initialize an OnlineClient
 * This is intentionally non-async to prevent race conditions
 */
function setOnlineClient(options: Partial<ClientOptions> = {}): Promise<OnlineClient> {
  const clientOptions = {
    ...getDefaultClientOptions(),
    ...options,
  };

  const sanitized_options = {
    ...clientOptions,
    node: clientOptions.node ? '[REDACTED]' : undefined
  };
  console.info('Creating instance of HB-Auth OnlineClient with options:', sanitized_options);

  onlineClientPromise = new OnlineClient(clientOptions).initialize();

  return onlineClientPromise.then((client) => {
    onlineClient = client;
    return client;
  });
}

/**
 * Initialize the OnlineClient singleton
 * Use this to eagerly initialize the client on app startup
 */
export function initOnlineClient(): Promise<OnlineClient> {
  if (onlineClientPromise) {
    return onlineClientPromise;
  }

  return setOnlineClient();
}

/**
 * Get the OnlineClient singleton, creating it if necessary
 * This is the main entry point for authentication operations
 */
export function getOnlineClient(): Promise<OnlineClient> {
  if (onlineClientPromise) {
    return onlineClientPromise;
  }

  return setOnlineClient();
}

/**
 * hb-auth keeps its own wax 1.28 chain (protected `hiveChain`); the app runs wax 2, so only
 * this structural shape is trusted and only a string crosses the boundary.
 */
interface HbAuthChainApi {
  endpointUrl: string;
}

function isObject(value: unknown): value is object {
  return typeof value === 'object' && value !== null;
}

function isHbAuthChainApi(value: unknown): value is HbAuthChainApi {
  return isObject(value) && 'endpointUrl' in value && typeof value.endpointUrl === 'string';
}

function getHbAuthChainApi(client: unknown): HbAuthChainApi | undefined {
  if (!isObject(client) || !('hiveChain' in client)) return undefined;
  const { hiveChain } = client;
  if (!isObject(hiveChain) || !('api' in hiveChain)) return undefined;
  return isHbAuthChainApi(hiveChain.api) ? hiveChain.api : undefined;
}

/**
 * Update the RPC endpoint for the OnlineClient
 * Requires the client to be initialized first
 */
export function setOnlineClientRpcEndpoint(newEndpoint: string): void {
  if (!onlineClient) {
    throw new Error('OnlineClient is not initialized yet. Call initOnlineClient() first.');
  }

  const chainApi = getHbAuthChainApi(onlineClient);
  if (!chainApi) {
    throw new Error('OnlineClient does not have the expected hiveChain.api structure.');
  }

  chainApi.endpointUrl = newEndpoint;
}

// ============================================================================
// Result Guards (hb-auth boundary)
// ============================================================================

/** Checks the `AuthStatus` shape returned by hb-auth `authenticate` / `register` */
export function isAuthStatus(value: unknown): value is AuthStatus {
  return isObject(value) && 'ok' in value && typeof value.ok === 'boolean';
}

/** Checks a hex signature string returned by hb-auth `sign` */
export function isSignature(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && /^[0-9a-f]+$/i.test(value);
}

/** Signs a transaction digest; only strings cross into hb-auth, never wax 2 objects */
export async function signDigest(
  username: string,
  digest: string,
  keyType: KeyAuthorityType,
): Promise<string> {
  const client = await getOnlineClient();
  const signature: unknown = await client.sign(username, digest, keyType);
  if (!isSignature(signature)) {
    throw new Error('hb-auth returned an invalid signature.');
  }
  return signature;
}

/** Authenticates a registered user and validates the returned status shape */
export async function authenticateUser(
  username: string,
  password: string,
  keyType: KeyAuthorityType,
): Promise<AuthStatus> {
  const client = await getOnlineClient();
  const status: unknown = await client.authenticate(username, password, keyType);
  if (!isAuthStatus(status)) {
    throw new Error('hb-auth returned an unexpected authentication status.');
  }
  return status;
}

// ============================================================================
// Offline Client (for signing without network)
// ============================================================================

/**
 * Create and initialize an OfflineClient
 * This is intentionally non-async to prevent race conditions
 */
function setOfflineClient(options: Partial<ClientOptions> = {}): Promise<OfflineClient> {
  const clientOptions = {
    ...getDefaultClientOptions(),
    ...options,
  };

  const sanitized_options = {
    ...clientOptions,
    node: clientOptions.node ? '[REDACTED]' : undefined
  };
  console.info('Creating instance of HB-Auth OfflineClient with options:', sanitized_options);

  offlineClientPromise = new OfflineClient(clientOptions).initialize();

  return offlineClientPromise;
}

/**
 * Get the OfflineClient singleton, creating it if necessary
 * Use this for offline signing operations
 */
export function getOfflineClient(): Promise<OfflineClient> {
  if (offlineClientPromise) {
    return offlineClientPromise;
  }

  return setOfflineClient();
}

// ============================================================================
// Type Re-exports
// ============================================================================

export type { OnlineClient, OfflineClient, ClientOptions };
