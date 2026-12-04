import { beforeEach, describe, expect, it, vi } from "vitest";

const storage: Record<string, unknown> = {};

vi.stubGlobal("chrome", {
  storage: {
    sync: {
      get: vi.fn(async (keys: string[]) => {
        const out: Record<string, unknown> = {};
        for (const key of keys) {
          if (key in storage) out[key] = storage[key];
        }
        return out;
      }),
      set: vi.fn(async (values: Record<string, unknown>) => {
        Object.assign(storage, values);
      }),
    },
  },
});

describe("watch / auto-pull defaults", () => {
  beforeEach(() => {
    for (const key of Object.keys(storage)) delete storage[key];
  });

  it("defaults Watch on and Auto-pull off", async () => {
    const { loadSettings } = await import("./settings");
    const settings = await loadSettings();
    expect(settings.defaultWatchForUpdates).toBe(true);
    expect(settings.defaultAutoPullUpdates).toBe(false);
  });

  it("clears Auto-pull when Watch is turned off", async () => {
    const { saveSettings, loadSettings } = await import("./settings");
    await saveSettings({ defaultWatchForUpdates: true, defaultAutoPullUpdates: true });
    expect((await loadSettings()).defaultAutoPullUpdates).toBe(true);
    await saveSettings({ defaultWatchForUpdates: false, defaultAutoPullUpdates: true });
    const next = await loadSettings();
    expect(next.defaultWatchForUpdates).toBe(false);
    expect(next.defaultAutoPullUpdates).toBe(false);
  });
});
