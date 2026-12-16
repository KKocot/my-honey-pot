// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Krzysztof Kocot

/**
 * Shared transaction signing logic.
 * Detects signing method (Keychain, WIF, HB-Auth) based on the privateKey marker
 * and signs the transaction accordingly.
 */

import type { ISignatureTransaction } from "@hiveio/wax";
import KeychainProvider from "@hiveio/wax-signers-keychain";
import { KEYCHAIN_MANAGED_MARKER } from "../components/auth/constants";

/**
 * Sign a transaction using the appropriate method based on the private key value.
 *
 * - KEYCHAIN_MANAGED_MARKER: delegates to Hive Keychain extension
 * - Raw WIF string: signs via in-memory beekeeper
 * - Otherwise: assumes HB-Auth managed key in IndexedDB
 */
export async function sign_transaction(
  tx: ISignatureTransaction,
  username: string,
  private_key: string
): Promise<void> {
  if (private_key === KEYCHAIN_MANAGED_MARKER) {
    const provider = KeychainProvider.for(username, "posting");
    await provider.signTransaction(tx);
    return;
  }

  const { is_raw_wif, sign_with_wif } = await import("./wif-signer");
  if (is_raw_wif(private_key)) {
    const digest = tx.sigDigest;
    const signature = await sign_with_wif(private_key, digest);
    tx.addSignature(signature);
    return;
  }

  // HB-Auth signing (production mode -- key managed in IndexedDB)
  const { getOnlineClient, signDigest } = await import("./hbauth-service");
  const auth_client = await getOnlineClient();
  const registered_user =
    await auth_client.getRegisteredUserByUsername(username);
  if (!registered_user) {
    throw new Error("User not registered in HB-Auth. Please login first.");
  }
  if (!registered_user.unlocked) {
    throw new Error(
      "Wallet is locked. Please unlock with your password first."
    );
  }
  const digest = tx.sigDigest;
  const signature = await signDigest(username, digest, "posting");
  tx.addSignature(signature);
}
