import { hasExcelBypass, setExcelBypass } from "./bypass";
import { coverPage } from "./cover";

export const SYNC_ISOLATION = "omchh-excel:sync-isolation";
const RETRY_KEY = "omchhExcelIsolateOnce";

/**
 * Excel 接管时原站文档照常解析，但不执行任何站点脚本，也不下载被遮住的图片、样式、字体、视频和内嵌框架。
 * 不能用 window.stop() 截停解析：Chrome 要等解析器读到 <body> 才开始渲染，截停后整页永远白屏。
 *
 * script-src-attr 单独放开：Chrome 在解析到 onclick 之类的属性时就按页面 CSP 检查并报违规，
 * 连内容脚本里 DOMParser 解析抓来的页面也算在这个窗口上，每翻一页就有几百条报错记到扩展名下。
 * 原站 body 被隐藏、盖住，这些属性收不到用户事件，引用的函数也随站点脚本一起被拦，放开不会让站点代码跑起来；
 * javascript: 链接归 script-src-elem 管，仍然被拦。
 */
export const ISOLATION_CSP =
  "script-src 'none'; script-src-attr 'unsafe-inline'; object-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src 'none'; media-src 'none'; frame-src 'none'";

// 必须在 document_start 同步调用：meta CSP 只约束插入之后才解析到的脚本。
export function isolateExcelDocument(win: Window): void {
  const doc = win.document;
  const root = doc.documentElement;
  // 静态入口先运行时已经消费了 bypass 并放行；动态入口先运行时只检查标志。
  if (root.dataset.omchhPaintReady || root.dataset.omchhExcel || hasExcelBypass(win.location.href)) return;
  // meta CSP 只在 document.head 里生效。document_start 时还没有 head，先放一个在最前面，解析器之后建的 head 排在它后面。
  const head = doc.head ?? root.insertBefore(doc.createElement("head"), root.firstChild);
  const csp = doc.createElement("meta");
  csp.httpEquiv = "Content-Security-Policy";
  csp.content = ISOLATION_CSP;
  head.prepend(csp);
  coverPage(doc);
}

// 扩展升级或恢复标签页时，持久脚本可能尚未注册。只在同一历史条目上补一次同步隔离。
export function resumeIsolation(win: Window): void {
  const state = win.history.state;
  if (state?.[RETRY_KEY] !== win.location.href) return;
  const clean = { ...state };
  delete clean[RETRY_KEY];
  win.history.replaceState(clean, "");
  isolateExcelDocument(win);
}

export async function reloadWithSkin(win: Window, excel: boolean): Promise<void> {
  if (excel) {
    // 即便注册因权限受限而失败，下一次静态入口也必须在任何 await 之前接管。
    win.history.replaceState({ ...win.history.state, [RETRY_KEY]: win.location.href }, "");
  } else {
    // 注销失败时也要能回到原版，不能被上一版注册反复截停、重载。
    setExcelBypass(win.location.href, win);
  }
  try {
    await chrome.runtime.sendMessage(SYNC_ISOLATION);
  } catch (error) {
    console.warn("[oh-my-chh] 未能同步隔离脚本，将按本次皮肤重载", error);
  }
  win.location.reload();
}
