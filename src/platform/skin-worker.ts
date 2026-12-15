import { loadSettings } from "../preferences/settings";
import { SYNC_ISOLATION } from "../remake/excel/host/isolation";

const id = "omchh-excel-isolate";

async function syncIsolation(): Promise<void> {
  const { skin } = await loadSettings();
  const registered = await chrome.scripting.getRegisteredContentScripts({ ids: [id] });
  if (skin === "excel" && !registered.length) {
    await chrome.scripting.registerContentScripts([{
      id, matches: ["https://www.chiphell.com/*"], js: ["content/excel-start.js"],
      runAt: "document_start", persistAcrossSessions: true
    }]);
  } else if (skin !== "excel" && registered.length) {
    await chrome.scripting.unregisterContentScripts({ ids: [id] });
  }
}

// 设置变动与多个标签页的重载可能并发，串行核对，避免重复注册同一个 id。
let pending = Promise.resolve();
function reconcile(): Promise<void> {
  pending = pending.then(syncIsolation).catch((error: unknown) => {
    console.warn("[oh-my-chh] Excel 隔离脚本注册失败", error);
  });
  return pending;
}

chrome.runtime.onInstalled.addListener(reconcile);
chrome.runtime.onStartup.addListener(reconcile);
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "sync" && (changes.skin || changes.displayMode)) void reconcile();
});
chrome.runtime.onMessage.addListener((message, _sender, reply) => {
  if (message !== SYNC_ISOLATION) return;
  void reconcile().then(() => reply(true));
  return true;
});
