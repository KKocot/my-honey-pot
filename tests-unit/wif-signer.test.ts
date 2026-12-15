// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Krzysztof Kocot

import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi, type MockInstance } from "vitest";
import { createWaxFoundation, type IWaxBaseInterface } from "@hiveio/wax";
import createBeekeeper, {
  type IBeekeeperInstance,
  type IBeekeeperSession,
  type IBeekeeperUnlockedWallet,
} from "@hiveio/beekeeper";

import { sign_with_wif, WIF_SIGNING_ERROR } from "../src/lib/wif-signer";

vi.mock("@hiveio/beekeeper", async (import_original) => {
  const actual = await import_original<typeof import("@hiveio/beekeeper")>();
  return { ...actual, default: vi.fn(actual.default) };
});

interface BeekeeperSpies {
  wallet_close: MockInstance<IBeekeeperUnlockedWallet["close"]>[];
  session_close: MockInstance<IBeekeeperSession["close"]>[];
  instance_delete: MockInstance<IBeekeeperInstance["delete"]>[];
}

const DIGEST = createHash("sha256").update("my-honey-pot wif-signer test", "utf8").digest("hex");
const INVALID_WIF = "5JinvalidWifKeyThatIsFiftyOneCharsLong000000000000";

let wax: IWaxBaseInterface;
let real_create_beekeeper: typeof createBeekeeper;
let storage_root: string;

/** Wraps the next beekeeper instance created by sign_with_wif with call-through spies. */
function spy_on_next_beekeeper(
  break_import?: (wallet: IBeekeeperUnlockedWallet) => void
): BeekeeperSpies {
  const spies: BeekeeperSpies = { wallet_close: [], session_close: [], instance_delete: [] };

  vi.mocked(createBeekeeper).mockImplementationOnce(async (options) => {
    const instance = await real_create_beekeeper({ ...options, storageRoot: storage_root });
    spies.instance_delete.push(vi.spyOn(instance, "delete"));

    const create_session = instance.createSession.bind(instance);
    vi.spyOn(instance, "createSession").mockImplementation((salt) => {
      const session = create_session(salt);
      spies.session_close.push(vi.spyOn(session, "close"));

      const create_wallet = session.createWallet.bind(session);
      vi.spyOn(session, "createWallet").mockImplementation(async (name, password, is_temporary) => {
        const created = await create_wallet(name, password, is_temporary);
        spies.wallet_close.push(vi.spyOn(created.wallet, "close"));
        break_import?.(created.wallet);
        return created;
      });

      return session;
    });

    return instance;
  });

  return spies;
}

function expect_all_closed(spies: BeekeeperSpies): void {
  expect(spies.wallet_close).toHaveLength(1);
  expect(spies.session_close).toHaveLength(1);
  expect(spies.instance_delete).toHaveLength(1);
  expect(spies.wallet_close[0]).toHaveBeenCalledTimes(1);
  expect(spies.session_close[0]).toHaveBeenCalledTimes(1);
  expect(spies.instance_delete[0]).toHaveBeenCalledTimes(1);
}

beforeAll(async () => {
  storage_root = mkdtempSync(join(tmpdir(), "mhp-wif-signer-"));
  wax = await createWaxFoundation();
  const actual = await vi.importActual<typeof import("@hiveio/beekeeper")>("@hiveio/beekeeper");
  real_create_beekeeper = actual.default;
});

afterEach(() => {
  vi.restoreAllMocks();
});

afterAll(() => {
  rmSync(storage_root, { recursive: true, force: true });
});

describe("sign_with_wif", () => {
  it("signs the digest with a valid WIF so the signature recovers its public key", async () => {
    const { wifPrivateKey, associatedPublicKey } = wax.suggestBrainKey();
    const spies = spy_on_next_beekeeper();

    const signature = await sign_with_wif(wifPrivateKey, DIGEST);

    expect(wax.getPublicKeyFromSignature(DIGEST, signature)).toBe(associatedPublicKey);
    expect_all_closed(spies);
  });

  it("rejects an invalid WIF with the generic error that does not contain the key", async () => {
    spy_on_next_beekeeper();

    const error = await sign_with_wif(INVALID_WIF, DIGEST).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(Error);
    expect(error).toHaveProperty("message", WIF_SIGNING_ERROR);
    expect(String(error)).not.toContain(INVALID_WIF);
    expect(error).not.toHaveProperty("cause");
  });

  it("hides a beekeeper error message that echoes the WIF", async () => {
    const { wifPrivateKey } = wax.suggestBrainKey();
    spy_on_next_beekeeper((wallet) => {
      vi.spyOn(wallet, "importKey").mockRejectedValue(new Error(`invalid key: ${wifPrivateKey}`));
    });

    const error = await sign_with_wif(wifPrivateKey, DIGEST).catch((caught: unknown) => caught);

    expect(error).toHaveProperty("message", WIF_SIGNING_ERROR);
    expect(String(error)).not.toContain(wifPrivateKey);
    expect(String(error)).not.toContain(wifPrivateKey.slice(0, 12));
  });

  it("closes the wallet, the session and the beekeeper instance when importing the key fails", async () => {
    const spies = spy_on_next_beekeeper();

    await expect(sign_with_wif(INVALID_WIF, DIGEST)).rejects.toThrow(WIF_SIGNING_ERROR);

    expect_all_closed(spies);
  });

  it("closes the wallet, the session and the beekeeper instance when signing fails", async () => {
    const { wifPrivateKey } = wax.suggestBrainKey();
    const spies = spy_on_next_beekeeper((wallet) => {
      vi.spyOn(wallet, "signDigest").mockImplementation(() => {
        throw new Error(`cannot sign with ${wifPrivateKey}`);
      });
    });

    await expect(sign_with_wif(wifPrivateKey, DIGEST)).rejects.toThrow(WIF_SIGNING_ERROR);

    expect_all_closed(spies);
  });
});
