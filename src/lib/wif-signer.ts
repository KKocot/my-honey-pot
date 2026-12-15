// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Krzysztof Kocot

/**
 * Direct WIF signing via @hiveio/beekeeper.
 * Used for mirrornet/testnet dev flows where HB-Auth is not available.
 * Creates an in-memory beekeeper instance, imports the WIF, signs, and cleans up.
 */

import createBeekeeper, {
  type IBeekeeperInstance,
  type IBeekeeperSession,
  type IBeekeeperUnlockedWallet,
  type TSignature,
} from "@hiveio/beekeeper";
import { KEYCHAIN_MANAGED_MARKER } from "../components/auth/constants";

export const HBAUTH_MANAGED_MARKER = "__HBAUTH_MANAGED__";

const MANAGED_MARKERS = new Set([
  HBAUTH_MANAGED_MARKER,
  KEYCHAIN_MANAGED_MARKER,
]);

/** Check whether a privateKey value represents a raw WIF (not managed by HB-Auth or Keychain) */
export function is_raw_wif(private_key: string): boolean {
  return !MANAGED_MARKERS.has(private_key);
}

/** Validate WIF format (basic check: starts with '5', 51 chars) */
export function is_valid_wif(wif: string): boolean {
  return wif.startsWith("5") && wif.length === 51;
}

/** Message of every error thrown by `sign_with_wif`; never carries the key or beekeeper details. */
export const WIF_SIGNING_ERROR = "Signing with the provided private key failed.";

function ignore_cleanup_error(cleanup: () => void): void {
  try {
    cleanup();
  } catch {
    // Cleanup errors must not replace the generic error nor surface beekeeper messages.
  }
}

/**
 * Sign a transaction digest with a raw WIF key using beekeeper (in-memory).
 * Any failure is rethrown as `Error(WIF_SIGNING_ERROR)` without `cause`, so the WIF cannot leak to the UI.
 *
 * @returns hex signature string compatible with `tx.addSignature()`
 */
export async function sign_with_wif(
  wif: string,
  sig_digest: string
): Promise<TSignature> {
  let bk: IBeekeeperInstance | null = null;
  let session: IBeekeeperSession | null = null;
  let wallet: IBeekeeperUnlockedWallet | null = null;

  try {
    bk = await createBeekeeper({ inMemory: true, enableLogs: false });
    session = bk.createSession(crypto.randomUUID());
    // Without an explicit password beekeeper drops the temporary flag and persists the wallet file,
    // so the next call collides on the existing name and nothing is opened to close.
    ({ wallet } = await session.createWallet("wif_signer", crypto.randomUUID(), true));
    const public_key = await wallet.importKey(wif);
    return wallet.signDigest(public_key, sig_digest);
  } catch {
    throw new Error(WIF_SIGNING_ERROR);
  } finally {
    const opened_wallet = wallet;
    const opened_session = session;
    const instance = bk;
    if (opened_wallet) ignore_cleanup_error(() => opened_wallet.close());
    if (opened_session) ignore_cleanup_error(() => opened_session.close());
    if (instance) {
      try {
        await instance.delete();
      } catch {
        // Same rule as ignore_cleanup_error: the generic error stays the only one surfaced.
      }
    }
  }
}
