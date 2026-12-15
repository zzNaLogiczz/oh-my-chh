// 逃生舱：「文件 → 在浏览器中打开原网页」对目标地址的下一次加载跳过 Excel 模式（仅一次、仅同一地址）
const BYPASS_KEY = "omchh-excel-bypass";

export function setExcelBypass(href: string, target: Window = window): void {
  try { target.sessionStorage.setItem(BYPASS_KEY, href); } catch { /* 隐私模式下无法逃生，保持 Excel 模式 */ }
}

export function hasExcelBypass(href: string): boolean {
  try { return sessionStorage.getItem(BYPASS_KEY) === href; } catch { return false; }
}

export function consumeExcelBypass(href: string): boolean {
  try {
    if (!hasExcelBypass(href)) return false;
    sessionStorage.removeItem(BYPASS_KEY);
    return true;
  } catch {
    return false;
  }
}

export function openOriginal(win: Window, href: string, newTab = false): void {
  let url: URL;
  try { url = new URL(href); } catch { return; }
  if (!["https:", "http:"].includes(url.protocol) || url.username || url.password) return;
  if (url.origin !== win.location.origin) {
    win.open(url.href, "_blank", "noopener,noreferrer");
    return;
  }
  if (newTab) {
    // 只在同源空页写入一次性标志，避免旧标签误放行，并在目标页加载前断开 opener。
    const tab = win.open("", "_blank");
    if (!tab) return;
    tab.opener = null;
    setExcelBypass(url.href, tab);
    tab.location.replace(url.href);
    return;
  }
  setExcelBypass(url.href, win);
  // 同一文档内跳锚点不会重新运行内容脚本，需要显式重载。
  if (url.href.includes("#") && url.pathname === win.location.pathname && url.search === win.location.search) {
    win.history.replaceState(win.history.state, "", url.href);
    win.location.reload();
  } else {
    win.location.href = url.href;
  }
}
