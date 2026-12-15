// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Krzysztof Kocot

import { createSignal, Show, For, onMount, onCleanup } from "solid-js";
import { HIVE_API_ENDPOINTS } from "../../lib/config";

const STORAGE_KEY = "hive-node-endpoint";
const CUSTOM_VALUE = "__custom__";

/** Read stored endpoint from localStorage */
function read_stored_endpoint(): string | null {
  if (typeof window !== "object") return null;
  try {
    const raw = window.localStorage?.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    return typeof parsed === "string" ? parsed : null;
  } catch {
    // The parse error message echoes the stored value, so only the context is logged.
    console.error("NodeSwitcher: stored node endpoint is unreadable, using default");
    return null;
  }
}

/** Save endpoint to localStorage and update runtime clients; throws if the client chunks fail to load */
async function apply_endpoint(url: string): Promise<void> {
  // Lazy: wax/hb-auth stay out of the island bundle. Clients keep the old endpoint until this
  // resolves; persisting only afterwards keeps localStorage and runtime in sync if it rejects.
  const [
    { setOnlineClientRpcEndpoint },
    { reset_broadcast_chain },
    { select_workerbee_endpoint },
  ] = await Promise.all([
    import("../../lib/hbauth-service"),
    import("../../lib/broadcast-chain"),
    import("../../lib/node-endpoint"),
    // Preloaded so select_workerbee_endpoint cannot fail on a chunk load after persisting
    import("@hiveio/workerbee/blog-logic"),
  ]);

  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(url));
  } catch (error) {
    // Blocked storage: the switch still applies to this page load, it just won't persist.
    console.warn("NodeSwitcher: selected node endpoint not persisted", error);
  }

  // wax broadcast chain is re-created from the persisted endpoint on next use
  reset_broadcast_chain();
  // workerbee chain: selected endpoint first, the remaining ones stay as fallback
  await select_workerbee_endpoint(url);

  try {
    setOnlineClientRpcEndpoint(url);
  } catch (error) {
    // Not initialized yet is fine: hbauth-service reads the stored endpoint on init.
    console.error("NodeSwitcher: HB-Auth client endpoint not updated", error);
  }
}

/** Extract hostname from a URL for display */
function display_name(url: string): string {
  return URL.canParse(url) ? new URL(url).hostname : url;
}

export default function NodeSwitcher() {
  const default_endpoint = read_stored_endpoint() || HIVE_API_ENDPOINTS[0];
  const is_known = HIVE_API_ENDPOINTS.includes(default_endpoint);

  const [open, set_open] = createSignal(false);
  const [selected, set_selected] = createSignal(
    is_known ? default_endpoint : CUSTOM_VALUE,
  );
  const [custom_url, set_custom_url] = createSignal(
    is_known ? "" : default_endpoint,
  );
  const [custom_error, set_custom_error] = createSignal("");
  const [apply_error, set_apply_error] = createSignal("");

  let container_ref: HTMLDivElement | undefined;

  /** Close dropdown when clicking outside */
  function handle_click_outside(e: MouseEvent) {
    if (container_ref && !container_ref.contains(e.target as Node)) {
      set_open(false);
    }
  }

  /** Close dropdown on Escape key */
  function handle_keydown(e: KeyboardEvent) {
    if (e.key === "Escape") set_open(false);
  }

  onMount(() => {
    document.addEventListener("mousedown", handle_click_outside);
    document.addEventListener("keydown", handle_keydown);
  });

  onCleanup(() => {
    if (typeof document !== "undefined") {
      document.removeEventListener("mousedown", handle_click_outside);
      document.removeEventListener("keydown", handle_keydown);
    }
  });

  async function switch_endpoint(url: string, on_failure: () => void) {
    set_apply_error("");
    try {
      await apply_endpoint(url);
    } catch (error) {
      console.error("Failed to switch API node", error);
      on_failure();
      set_apply_error("Could not switch node. Check your connection and try again.");
    }
  }

  function handle_select(value: string) {
    const previous_selected = selected();
    const previous_custom_url = custom_url();
    set_selected(value);
    set_custom_error("");
    set_apply_error("");

    if (value !== CUSTOM_VALUE) {
      set_custom_url("");
      void switch_endpoint(value, () => {
        set_selected(previous_selected);
        set_custom_url(previous_custom_url);
      });
    }
  }

  function handle_custom_submit() {
    const url = custom_url().trim();
    if (!url.startsWith("https://")) {
      set_custom_error("URL must start with https://");
      return;
    }
    set_custom_error("");
    void switch_endpoint(url, () => {});
  }

  /** Current active endpoint for display */
  function active_endpoint(): string {
    if (selected() === CUSTOM_VALUE) {
      const url = custom_url().trim();
      return url || "Custom";
    }
    return selected();
  }

  return (
    <div ref={container_ref} class="relative">
      {/* Toggle button */}
      <button
        type="button"
        onClick={() => set_open(!open())}
        class="flex items-center gap-1.5 rounded-lg bg-bg-secondary border border-border px-2.5 py-1.5 text-xs text-text-muted hover:text-text transition-colors cursor-pointer"
        title={`Node: ${display_name(active_endpoint())}`}
        aria-label="Change API node"
      >
        {/* Server icon */}
        <svg
          class="size-3.5 shrink-0"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          stroke-width="1.5"
          stroke-linecap="round"
          stroke-linejoin="round"
        >
          <rect x="2" y="1.5" width="12" height="4" rx="1" />
          <rect x="2" y="6.5" width="12" height="4" rx="1" />
          <circle cx="5" cy="3.5" r="0.5" fill="currentColor" />
          <circle cx="5" cy="8.5" r="0.5" fill="currentColor" />
          <line x1="8" y1="11.5" x2="8" y2="14" />
          <line x1="5" y1="14" x2="11" y2="14" />
        </svg>

        <Show when={open()}>
          <span class="max-w-32 truncate">
            {display_name(active_endpoint())}
          </span>
        </Show>
      </button>

      {/* Dropdown panel */}
      <Show when={open()}>
        <div class="absolute bottom-full left-0 mb-2 w-64 rounded-lg border border-border bg-bg-secondary shadow-lg">
          <div class="p-2">
            <p class="text-xs font-medium text-text-muted mb-2 px-1">
              API Node
            </p>

            {/* Node list */}
            <div class="flex flex-col gap-0.5">
              <For each={HIVE_API_ENDPOINTS}>
                {(endpoint) => (
                  <button
                    type="button"
                    onClick={() => handle_select(endpoint)}
                    class={`w-full text-left px-2 py-1.5 rounded text-xs transition-colors cursor-pointer ${
                      selected() === endpoint
                        ? "bg-primary/15 text-primary font-medium"
                        : "text-text-muted hover:bg-bg hover:text-text"
                    }`}
                  >
                    {display_name(endpoint)}
                  </button>
                )}
              </For>

              {/* Custom option */}
              <button
                type="button"
                onClick={() => handle_select(CUSTOM_VALUE)}
                class={`w-full text-left px-2 py-1.5 rounded text-xs transition-colors cursor-pointer ${
                  selected() === CUSTOM_VALUE
                    ? "bg-primary/15 text-primary font-medium"
                    : "text-text-muted hover:bg-bg hover:text-text"
                }`}
              >
                Custom...
              </button>
            </div>

            <Show when={apply_error()}>
              <p role="alert" class="mt-2 text-xs text-error px-1">
                {apply_error()}
              </p>
            </Show>

            {/* Custom URL input */}
            <Show when={selected() === CUSTOM_VALUE}>
              <div class="mt-2 flex flex-col gap-1.5">
                <input
                  type="url"
                  placeholder="https://..."
                  value={custom_url()}
                  onInput={(e) => set_custom_url(e.currentTarget.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") handle_custom_submit();
                  }}
                  class="w-full rounded border border-border bg-bg px-2 py-1.5 text-xs text-text placeholder:text-text-muted/50 focus:outline-none focus:ring-1 focus:ring-primary"
                />
                <Show when={custom_error()}>
                  <p class="text-xs text-error px-1">{custom_error()}</p>
                </Show>
                <button
                  type="button"
                  onClick={handle_custom_submit}
                  class="self-end rounded bg-primary px-3 py-1 text-xs font-medium text-primary-text hover:opacity-90 transition-opacity cursor-pointer"
                >
                  Apply
                </button>
              </div>
            </Show>
          </div>
        </div>
      </Show>
    </div>
  );
}
