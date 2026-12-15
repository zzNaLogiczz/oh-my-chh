import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createReadState, EXCEL_READ_KEY, type ReadState } from "../../src/remake/excel/app/read-state";

type Listener = (changes: Record<string, chrome.storage.StorageChange>, area: string) => void;
const states: ReadState[] = [];
function start(change = vi.fn()) {
  const state = createReadState(change);
  states.push(state);
  return state;
}

function install(initial: unknown = []) {
  let stored = initial;
  const listeners = new Set<Listener>();
  const get = vi.fn(async (_key: string) => ({ [EXCEL_READ_KEY]: stored }));
  const set = vi.fn(async (values: Record<string, unknown>) => {
    stored = values[EXCEL_READ_KEY];
    for (const cb of listeners) cb({ [EXCEL_READ_KEY]: { newValue: stored } }, "local");
  });
  vi.stubGlobal("chrome", { storage: {
    local: { get, set }, onChanged: {
      addListener: (cb: Listener) => listeners.add(cb),
      removeListener: (cb: Listener) => listeners.delete(cb)
    }
  } });
  return { get, set, listeners, stored: () => stored };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(10000);
});
afterEach(async () => {
  for (const state of states.splice(0)) state.destroy();
  await vi.advanceTimersByTimeAsync(0);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("Excel thread read state", () => {
  it("loads valid entries and merges a visit made before storage resolves", async () => {
    const { set } = install([
      { tid: "10", replies: 4, at: 1 }, { tid: "11", replies: 0, at: 2 },
      { tid: "12", replies: -1, at: 2 }, { tid: "bad", replies: 3, at: 2 }, null
    ]);
    const changed = vi.fn();
    const state = start(changed);
    state.mark("10", 8);
    expect(state.get("10")).toBe(8);
    await vi.advanceTimersByTimeAsync(0);
    expect(state.get("10")).toBe(8);
    expect(state.get("11")).toBe(0);
    expect(state.get("12")).toBeUndefined();
    expect(state.get("bad")).toBeUndefined();
    expect(changed).toHaveBeenCalledTimes(2);
    expect(set).not.toHaveBeenCalled();
  });

  it("batches repeated opens and saves only the latest reply count and timestamp per tid", async () => {
    const { set, stored } = install();
    const state = start();
    state.mark("1", 3);
    await vi.advanceTimersByTimeAsync(300);
    state.mark("2", 0);
    state.mark("1", 9);
    state.mark("1", null);
    state.mark("", 100);
    await vi.advanceTimersByTimeAsync(699);
    expect(set).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(set).toHaveBeenCalledTimes(1);
    expect(stored()).toEqual([{ tid: "2", replies: 0, at: 10300 }, { tid: "1", replies: 9, at: 10300 }]);
    await vi.advanceTimersByTimeAsync(5000);
    expect(set).toHaveBeenCalledTimes(1);
  });

  it("evicts by most recent open, never by lookups during a list render", async () => {
    const { stored } = install(Array.from({ length: 3000 }, (_, i) => ({ tid: String(i + 1), replies: i, at: i })));
    const state = start();
    await vi.advanceTimersByTimeAsync(0);
    state.mark("1", 13);
    expect(state.get("2")).toBe(1);
    state.mark("3001", 1);
    expect(state.get("2")).toBeUndefined();
    expect(state.get("1")).toBe(13);
    await vi.advanceTimersByTimeAsync(1000);
    expect(stored()).toHaveLength(3000);
    expect(stored()).not.toContainEqual(expect.objectContaining({ tid: "2" }));
  });

  it("serializes cross-tab writes, syncs remote changes and keeps the newer visit to a shared tid", async () => {
    const { stored, listeners } = install();
    let tail = Promise.resolve();
    const request = vi.fn((_name: string, run: () => Promise<void>) => (tail = tail.then(run)));
    vi.stubGlobal("navigator", { locks: { request } });
    const first = start(), second = start();
    first.mark("1", 2);
    second.mark("2", 3);
    second.mark("3", 6);
    await vi.advanceTimersByTimeAsync(200);
    first.mark("3", 9);
    await vi.advanceTimersByTimeAsync(1000);
    await tail;
    expect(request).toHaveBeenCalledTimes(2);
    expect(stored()).toHaveLength(3);
    expect(first.get("2")).toBe(3);
    expect(second.get("1")).toBe(2);
    expect(second.get("3")).toBe(9);
    expect(stored()).toContainEqual({ tid: "3", replies: 9, at: 10200 });
    first.destroy();
    expect(listeners.size).toBe(1);
  });

  it("retries failed saves on pagehide and flushes pending visits on destroy", async () => {
    const { set, stored } = install();
    set.mockRejectedValueOnce(new Error("storage unavailable"));
    const state = start();
    state.mark("5", 7);
    await vi.advanceTimersByTimeAsync(1000);
    expect(state.get("5")).toBe(7);
    expect(stored()).toEqual([]);
    window.dispatchEvent(new Event("pagehide"));
    await vi.advanceTimersByTimeAsync(0);
    expect(stored()).toEqual([{ tid: "5", replies: 7, at: 10000 }]);
    state.mark("6", 1);
    state.destroy();
    await vi.advanceTimersByTimeAsync(2000);
    expect(stored()).toHaveLength(2);
    expect(set).toHaveBeenCalledTimes(3);
  });

  it("remains usable in memory without an extension context", async () => {
    vi.stubGlobal("chrome", undefined);
    const state = start();
    state.mark("123", 0);
    await vi.advanceTimersByTimeAsync(2000);
    expect(state.get("123")).toBe(0);
    expect(state.get("456")).toBeUndefined();
  });
});
