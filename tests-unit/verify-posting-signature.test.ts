// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Krzysztof Kocot

import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createWaxFoundation,
  type ApiAccount,
  type ApiAuthority,
  type FindAccountsResponse,
  type IWaxBaseInterface,
  type NaiAsset,
} from "@hiveio/wax";
import createBeekeeper, {
  type IBeekeeperInstance,
  type IBeekeeperUnlockedWallet,
} from "@hiveio/beekeeper";

import {
  verify_posting_signature,
  type PostingVerifierChain,
} from "../src/lib/verify-posting-signature";

const USERNAME = "alice";
const MESSAGE = "my-honey-pot login alice 1700000000000";

let wax: IWaxBaseInterface;
let beekeeper: IBeekeeperInstance;
let wallet: IBeekeeperUnlockedWallet;
let posting_key: string;
let active_key: string;
let foreign_key: string;

function sign(public_key: string, message: string): string {
  const digest = createHash("sha256").update(message, "utf8").digest("hex");
  return wallet.signDigest(public_key, digest);
}

function flip_last_byte(signature: string): string {
  const index = signature.length - 2;
  const flipped = (Number.parseInt(signature.slice(index), 16) ^ 0x01).toString(16).padStart(2, "0");
  return signature.slice(0, index) + flipped;
}

function single_key_authority(key: string): ApiAuthority {
  return { weight_threshold: 1, account_auths: [], key_auths: [[key, 1]] };
}

function zero_asset(nai: string, precision: number): NaiAsset {
  return { amount: "0", precision, nai };
}

function make_account(authorities: { posting: ApiAuthority; active?: ApiAuthority }): ApiAccount {
  const hive = zero_asset("@@000000021", 3);
  const hbd = zero_asset("@@000000013", 3);
  const vests = zero_asset("@@000000037", 6);
  const empty_authority: ApiAuthority = { weight_threshold: 1, account_auths: [], key_auths: [] };

  return {
    id: 1,
    name: USERNAME,
    owner: empty_authority,
    active: authorities.active ?? empty_authority,
    posting: authorities.posting,
    memo_key: posting_key,
    json_metadata: "",
    posting_json_metadata: "",
    proxy: "",
    previous_owner_update: "1970-01-01T00:00:00",
    last_owner_update: "1970-01-01T00:00:00",
    last_account_update: "1970-01-01T00:00:00",
    created: "1970-01-01T00:00:00",
    mined: false,
    recovery_account: "",
    last_account_recovery: "1970-01-01T00:00:00",
    reset_account: "null",
    comment_count: 0,
    lifetime_vote_count: 0,
    post_count: 0,
    can_vote: true,
    voting_manabar: { current_mana: 0, last_update_time: 0 },
    downvote_manabar: { current_mana: 0, last_update_time: 0 },
    balance: hive,
    savings_balance: hive,
    hbd_balance: hbd,
    hbd_seconds: "0",
    hbd_seconds_last_update: "1970-01-01T00:00:00",
    hbd_last_interest_payment: "1970-01-01T00:00:00",
    savings_hbd_balance: hbd,
    savings_hbd_seconds: "0",
    savings_hbd_seconds_last_update: "1970-01-01T00:00:00",
    savings_hbd_last_interest_payment: "1970-01-01T00:00:00",
    savings_withdraw_requests: 0,
    reward_hbd_balance: hbd,
    reward_hive_balance: hive,
    reward_vesting_balance: vests,
    reward_vesting_hive: hive,
    vesting_shares: vests,
    delegated_vesting_shares: vests,
    received_vesting_shares: vests,
    vesting_withdraw_rate: vests,
    post_voting_power: vests,
    next_vesting_withdrawal: "1969-12-31T23:59:59",
    withdrawn: 0,
    to_withdraw: 0,
    withdraw_routes: 0,
    pending_transfers: 0,
    curation_rewards: 0,
    posting_rewards: 0,
    proxied_vsf_votes: [0, 0, 0, 0],
    witnesses_voted_for: 0,
    last_post: "1970-01-01T00:00:00",
    last_root_post: "1970-01-01T00:00:00",
    last_post_edit: "1970-01-01T00:00:00",
    last_vote_time: "1970-01-01T00:00:00",
    post_bandwidth: 0,
    pending_claimed_accounts: 0,
    open_recurrent_transfers: 0,
    is_smt: false,
    delayed_votes: [],
    governance_vote_expiration_ts: "1969-12-31T23:59:59",
  };
}

// Only the network call is stubbed; signature recovery runs on the real wax 2 foundation.
function make_chain(
  find_accounts: PostingVerifierChain["api"]["database_api"]["find_accounts"]
): PostingVerifierChain {
  return {
    getPublicKeyFromSignature: (digest, signature) => wax.getPublicKeyFromSignature(digest, signature),
    api: { database_api: { find_accounts } },
  };
}

function chain_with_account(account: ApiAccount): PostingVerifierChain {
  return make_chain(
    async ({ accounts }): Promise<FindAccountsResponse> => ({
      accounts: accounts.includes(account.name) ? [account] : [],
    })
  );
}

function chain_with_posting(posting: ApiAuthority): PostingVerifierChain {
  return chain_with_account(make_account({ posting }));
}

beforeAll(async () => {
  wax = await createWaxFoundation();
  beekeeper = await createBeekeeper({ inMemory: true, enableLogs: false });
  const session = beekeeper.createSession("verify-posting-signature-test");
  ({ wallet } = await session.createWallet("test", "test-password", true));
  posting_key = await wallet.importKey(wax.suggestBrainKey().wifPrivateKey);
  active_key = await wallet.importKey(wax.suggestBrainKey().wifPrivateKey);
  foreign_key = await wallet.importKey(wax.suggestBrainKey().wifPrivateKey);
});

afterAll(async () => {
  await beekeeper.delete();
});

describe("verify_posting_signature", () => {
  it("accepts a valid signature made with a key from posting.key_auths", async () => {
    const result = await verify_posting_signature(
      { username: USERNAME, message: MESSAGE, signature: sign(posting_key, MESSAGE), public_key: posting_key },
      chain_with_posting(single_key_authority(posting_key))
    );

    expect(result).toEqual({ ok: true, public_key: posting_key });
  });

  it("rejects a valid signature with one byte changed", async () => {
    const signature = sign(posting_key, MESSAGE);
    const tampered = flip_last_byte(signature);
    expect(tampered).not.toBe(signature);

    const result = await verify_posting_signature(
      { username: USERNAME, message: MESSAGE, signature: tampered },
      chain_with_posting(single_key_authority(posting_key))
    );

    expect(result).toEqual({
      ok: false,
      reason: expect.stringMatching(/^(invalid_signature|key_not_in_posting_authority)$/),
    });
  });

  it("rejects a signature with one byte changed when the claimed key is the posting key", async () => {
    const result = await verify_posting_signature(
      {
        username: USERNAME,
        message: MESSAGE,
        signature: flip_last_byte(sign(posting_key, MESSAGE)),
        public_key: posting_key,
      },
      chain_with_posting(single_key_authority(posting_key))
    );

    expect(result).toEqual({
      ok: false,
      reason: expect.stringMatching(/^(invalid_signature|public_key_mismatch)$/),
    });
  });

  it("rejects a signature made with a foreign key that is not on the account", async () => {
    const result = await verify_posting_signature(
      { username: USERNAME, message: MESSAGE, signature: sign(foreign_key, MESSAGE), public_key: foreign_key },
      chain_with_posting(single_key_authority(posting_key))
    );

    expect(result).toEqual({ ok: false, reason: "key_not_in_posting_authority" });
  });

  it("rejects a key that belongs to the account's active authority but not to posting", async () => {
    const account = make_account({
      posting: single_key_authority(posting_key),
      active: single_key_authority(active_key),
    });

    const result = await verify_posting_signature(
      { username: USERNAME, message: MESSAGE, signature: sign(active_key, MESSAGE), public_key: active_key },
      chain_with_account(account)
    );

    expect(result).toEqual({ ok: false, reason: "key_not_in_posting_authority" });
  });

  it("accepts a posting key listed with a different address prefix (testnet)", async () => {
    const result = await verify_posting_signature(
      {
        username: USERNAME,
        message: MESSAGE,
        signature: sign(posting_key, MESSAGE),
        public_key: `TST${posting_key.slice(3)}`,
      },
      chain_with_posting(single_key_authority(`TST${posting_key.slice(3)}`))
    );

    expect(result).toEqual({ ok: true, public_key: posting_key });
  });

  it("rejects a key whose weight is below the posting weight_threshold", async () => {
    const result = await verify_posting_signature(
      { username: USERNAME, message: MESSAGE, signature: sign(posting_key, MESSAGE) },
      chain_with_posting({
        weight_threshold: 2,
        account_auths: [],
        key_auths: [
          [posting_key, 1],
          [foreign_key, 1],
        ],
      })
    );

    expect(result).toEqual({ ok: false, reason: "insufficient_key_weight" });
  });

  it("rejects a signature over a different message", async () => {
    const result = await verify_posting_signature(
      {
        username: USERNAME,
        message: MESSAGE,
        signature: sign(posting_key, "another message"),
        public_key: posting_key,
      },
      chain_with_posting(single_key_authority(posting_key))
    );

    expect(result).toEqual({ ok: false, reason: "public_key_mismatch" });
  });

  it("rejects a signature over a different message without a claimed public key", async () => {
    const result = await verify_posting_signature(
      { username: USERNAME, message: MESSAGE, signature: sign(posting_key, "another message") },
      chain_with_posting(single_key_authority(posting_key))
    );

    expect(result).toEqual({ ok: false, reason: "key_not_in_posting_authority" });
  });

  it("rejects a malformed signature", async () => {
    const result = await verify_posting_signature(
      { username: USERNAME, message: MESSAGE, signature: "deadbeef", public_key: posting_key },
      chain_with_posting(single_key_authority(posting_key))
    );

    expect(result).toEqual({ ok: false, reason: "invalid_signature" });
  });

  it("rejects an unknown account", async () => {
    const result = await verify_posting_signature(
      { username: "bob", message: MESSAGE, signature: sign(posting_key, MESSAGE) },
      chain_with_posting(single_key_authority(posting_key))
    );

    expect(result).toEqual({ ok: false, reason: "account_not_found" });
  });

  it("rethrows network errors from the account lookup", async () => {
    const network_error = new TypeError("fetch failed");

    await expect(
      verify_posting_signature(
        { username: USERNAME, message: MESSAGE, signature: sign(posting_key, MESSAGE) },
        make_chain(async () => {
          throw network_error;
        })
      )
    ).rejects.toBe(network_error);
  });
});
