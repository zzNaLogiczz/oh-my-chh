// 只在扩展页保存主题编号、阅读时的回复数和时间，不记录帖子正文或用户信息。
export const EXCEL_READ_KEY = "omchhExcel:read";
const LIMIT = 3000;
const WRITE_INTERVAL = 1000;

interface ReadEntry { tid: string; replies: number; at: number }
export interface ReadState {
  get(tid: string): number | undefined;
  mark(tid: string, replies: number | null): void;
  destroy(): void;
}

// 只有真正打开主题才刷新顺序，重绘列表时读取标题不应影响淘汰。
function put(entries: Map<string, ReadEntry>, entry: ReadEntry): void {
  entries.delete(entry.tid);
  entries.set(entry.tid, entry);
  if (entries.size > LIMIT) entries.delete(entries.keys().next().value!);
}

function merge(stored: unknown, pending: Map<string, ReadEntry>): Map<string, ReadEntry> {
  const records = Array.isArray(stored) ? stored.filter((row): row is ReadEntry =>
    typeof row?.tid === "string" && /^\d+$/.test(row.tid) &&
    Number.isSafeInteger(row.replies) && row.replies >= 0 && Number.isSafeInteger(row.at) && row.at >= 0
  ) : [];
  const result = new Map<string, ReadEntry>();
  records.push(...pending.values());
  for (const row of records.sort((a, b) => a.at - b.at)) put(result, row);
  return result;
}

export function createReadState(onChange: () => void): ReadState {
  let entries = new Map<string, ReadEntry>();
  const pending = new Map<string, ReadEntry>();
  let timer: number | undefined;
  let destroyed = false;
  let receivedUpdate = false;

  function sync(stored: unknown): void {
    if (destroyed) return;
    const next = merge(stored, pending);
    const changed = entries.size !== next.size || [...next.values()].some((row) => entries.get(row.tid)?.replies !== row.replies);
    entries = next;
    if (changed) onChange();
  }

  function onStorage(changes: Record<string, chrome.storage.StorageChange>, area: string): void {
    if (area !== "local" || !changes[EXCEL_READ_KEY]) return;
    receivedUpdate = true;
    sync(changes[EXCEL_READ_KEY].newValue);
  }

  async function load(): Promise<void> {
    try {
      const storage = globalThis.chrome?.storage;
      if (!storage?.local) return;
      storage.onChanged?.addListener(onStorage);
      const data = await storage.local.get(EXCEL_READ_KEY);
      if (!receivedUpdate) sync(data[EXCEL_READ_KEY]);
    } catch { /* 扩展重载或存储不可用时仅使用当前页内存 */ }
  }

  async function commit(): Promise<void> {
    const local = globalThis.chrome?.storage?.local;
    if (!local || !pending.size) return;
    const data = await local.get(EXCEL_READ_KEY);
    const batch = new Map(pending);
    const merged = merge(data[EXCEL_READ_KEY], batch);
    await local.set({ [EXCEL_READ_KEY]: [...merged.values()] });
    // 存储等待期间同一主题可能再次打开，只移除已写入的那个版本。
    for (const [tid, entry] of batch) if (pending.get(tid) === entry) pending.delete(tid);
  }

  async function flush(): Promise<void> {
    window.clearTimeout(timer);
    timer = undefined;
    if (!pending.size) return;
    try {
      // 同一扩展的多个标签先取锁，再读最新值与本标签的增量合并。
      if (navigator.locks) await navigator.locks.request(EXCEL_READ_KEY, commit);
      else await commit();
    } catch { /* 保留增量，下次打开主题或页面转入后台时再试 */ }
  }

  function onVisibility(): void {
    if (document.hidden) void flush();
  }

  void load();
  window.addEventListener("pagehide", flush);
  document.addEventListener("visibilitychange", onVisibility);

  return {
    get: (tid) => entries.get(tid)?.replies,
    mark(tid, replies) {
      if (destroyed || !/^\d+$/.test(tid)) return;
      const old = entries.get(tid)?.replies;
      const count = replies !== null && Number.isSafeInteger(replies) && replies >= 0 ? replies : old ?? 0;
      const entry = { tid, replies: count, at: Date.now() };
      put(entries, entry);
      put(pending, entry);
      if (timer === undefined) timer = window.setTimeout(flush, WRITE_INTERVAL);
      if (old !== count) onChange();
    },
    destroy() {
      destroyed = true;
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", onVisibility);
      try { globalThis.chrome?.storage?.onChanged?.removeListener(onStorage); } catch { /* 扩展上下文已释放 */ }
      void flush();
    }
  };
}
