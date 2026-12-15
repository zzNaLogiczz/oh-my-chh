// 同源抓取 chh 页面并解析为 Excel 数据（沿用当前标签页的登录会话）
import type { ExcelPage } from "../model";
import { detectExcelRoute, parsePage } from "../parse";

const ALLOWED_ORIGIN = "https://www.chiphell.com";

export async function fetchExcelPage(url: string): Promise<{ page: ExcelPage; url: string }> {
  // 只允许站内地址，防止被诱导请求其他站点
  if (new URL(url).origin !== ALLOWED_ORIGIN) throw new Error(`blocked origin: ${url}`);
  // 首页从门户进入时仍需与首次打开一致，刷新和历史回退都加载版块列表。
  const portal = detectExcelRoute(new URL(url)) === "portal-home";
  const target = portal ? ALLOWED_ORIGIN + "/forum.php" : url;
  const response = await fetch(target, { credentials: "include" });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const finalUrl = response.url || target;
  if (new URL(finalUrl).origin !== ALLOWED_ORIGIN) throw new Error("站外重定向");
  const doc = new DOMParser().parseFromString(await response.text(), "text/html");
  const page = parsePage(doc, finalUrl, url);
  // 广播提示的落地地址没有 tid。历史记录保留原请求，刷新仍能识别主题。
  return { page, url: portal || (page.kind === "message" && page.reason === "gone") ? url : finalUrl };
}
