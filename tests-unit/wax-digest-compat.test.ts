// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Krzysztof Kocot

import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { createWaxFoundation, type ApiTransaction, type IWaxBaseInterface } from "@hiveio/wax";
import createBeekeeper, { type IBeekeeperUnlockedWallet } from "@hiveio/beekeeper";

const MAINNET_CHAIN_ID = "beeab0de00000000000000000000000000000000000000000000000000000000";

const FIXED_TRANSACTION: ApiTransaction = {
  ref_block_num: 34567,
  ref_block_prefix: 2950898741,
  expiration: "2026-01-01T00:00:00",
  operations: [
    {
      type: "vote_operation",
      value: { voter: "alice", author: "bob", permlink: "hello-world", weight: 10000 },
    },
  ],
  extensions: [],
  signatures: [],
};

interface LegacyTransaction {
  readonly sigDigest: string;
  readonly id: string;
}

interface LegacyWaxFoundation {
  createTransactionFromJson(transaction: object): LegacyTransaction;
}

interface LegacyWaxModule {
  createWaxFoundation(options?: { chainId?: string }): Promise<LegacyWaxFoundation>;
}

interface PackageManifest {
  version: string;
  dependencies: Record<string, string>;
  node_import_entry: string | undefined;
}

function is_record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function pick(value: unknown, ...keys: string[]): unknown {
  let current = value;
  for (const key of keys) {
    if (!is_record(current)) return undefined;
    current = current[key];
  }
  return current;
}

function read_manifest(package_json_path: string): PackageManifest {
  const parsed: unknown = JSON.parse(readFileSync(package_json_path, "utf8"));
  const version = pick(parsed, "version");
  if (typeof version !== "string") throw new Error(`No version in ${package_json_path}`);

  const dependencies: Record<string, string> = {};
  const raw_dependencies = pick(parsed, "dependencies");
  if (is_record(raw_dependencies)) {
    for (const [name, range] of Object.entries(raw_dependencies)) {
      if (typeof range === "string") dependencies[name] = range;
    }
  }

  const entry = pick(parsed, "exports", ".", "node", "import", "default");
  return { version, dependencies, node_import_entry: typeof entry === "string" ? entry : undefined };
}

function is_legacy_wax_module(value: unknown): value is LegacyWaxModule {
  return is_record(value) && typeof value.createWaxFoundation === "function";
}

// Both packages export "." only under the "import" condition, so require.resolve of the bare
// name throws ERR_PACKAGE_PATH_NOT_EXPORTED; the exported "./package.json" is resolvable instead.
const root_require = createRequire(import.meta.url);
const hb_auth_manifest_path = root_require.resolve("@hiveio/hb-auth/package.json");
const hb_auth_require = createRequire(hb_auth_manifest_path);
const legacy_wax_manifest_path = hb_auth_require.resolve("@hiveio/wax/package.json");
const current_wax_manifest_path = root_require.resolve("@hiveio/wax/package.json");

let current_wax: IWaxBaseInterface;
let legacy_wax: LegacyWaxFoundation;
let wallet: IBeekeeperUnlockedWallet;
let signing_key: string;

beforeAll(async () => {
  current_wax = await createWaxFoundation({ chainId: MAINNET_CHAIN_ID });

  const legacy_entry = read_manifest(legacy_wax_manifest_path).node_import_entry;
  if (!legacy_entry) throw new Error("hb-auth's @hiveio/wax has no node import entry");
  const legacy_module: unknown = await import(
    pathToFileURL(join(dirname(legacy_wax_manifest_path), legacy_entry)).href
  );
  if (!is_legacy_wax_module(legacy_module)) throw new Error("hb-auth's @hiveio/wax lacks createWaxFoundation");
  legacy_wax = await legacy_module.createWaxFoundation({ chainId: MAINNET_CHAIN_ID });

  const beekeeper = await createBeekeeper({ inMemory: true, enableLogs: false });
  const session = beekeeper.createSession("wax-digest-compat-test");
  ({ wallet } = await session.createWallet("test", "test-password", true));
  signing_key = await wallet.importKey(current_wax.suggestBrainKey().wifPrivateKey);
});

describe("wax 1.28 (hb-auth) vs wax 2 (app) transaction digest compatibility", () => {
  it("loads two different @hiveio/wax versions", () => {
    const hb_auth = read_manifest(hb_auth_manifest_path);
    const legacy_version = read_manifest(legacy_wax_manifest_path).version;
    const current_version = read_manifest(current_wax_manifest_path).version;

    expect(legacy_version).toBe(hb_auth.dependencies["@hiveio/wax"]);
    expect(legacy_version).not.toBe(current_version);
    expect(legacy_version.startsWith("1.")).toBe(true);
    expect(current_version.startsWith("2.")).toBe(true);
  });

  it("computes the same sigDigest and id for the same transaction", () => {
    const legacy_tx = legacy_wax.createTransactionFromJson(FIXED_TRANSACTION);
    const current_tx = current_wax.createTransactionFromJson(FIXED_TRANSACTION);

    expect(legacy_tx.sigDigest).toMatch(/^[0-9a-f]{64}$/);
    expect(current_tx.sigDigest).toBe(legacy_tx.sigDigest);
    expect(current_tx.id).toBe(legacy_tx.id);
  });

  it("recovers the signing public key with wax 2 from a signature over the wax 1.28 digest", () => {
    const legacy_digest = legacy_wax.createTransactionFromJson(FIXED_TRANSACTION).sigDigest;
    const signature = wallet.signDigest(signing_key, legacy_digest);

    const current_tx = current_wax.createTransactionFromJson(FIXED_TRANSACTION);
    const recovered_key = current_wax.getPublicKeyFromSignature(current_tx.sigDigest, signature);

    expect(recovered_key).toBe(signing_key);
  });
});
