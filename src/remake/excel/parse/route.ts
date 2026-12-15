// URL → Excel 皮肤路由：没有专用解析器的地址保留主体内容，走通用表格
import type { ExcelRoute } from "../model";

export function detectExcelRoute(url: URL): ExcelRoute {
  const path = url.pathname;
  const params = url.searchParams;
  const mod = params.get("mod");

  if (path === "/") return "portal-home";
  if (/^\/article-\d+-\d+\.html$/.test(path)) return "article";
  if (path === "/portal.php") {
    if (mod === null || mod === "index") return "portal-home";
    if (mod === "list" && params.has("catid")) return "portal-list";
    if (mod === "view" && params.has("aid")) return "article";
    return "generic";
  }
  if (/^\/forum-\d+-\d+\.html$/.test(path)) return "thread-list";
  if (/^\/thread-\d+-\d+-\d+\.html$/.test(path)) return "thread-detail";
  if (path === "/search.php" && (mod === null || mod === "forum")) return "search";
  if (/^\/space-uid-\d+\.html$/.test(path)) return "space";
  if (path === "/home.php" && mod === "space") {
    const action = params.get("do");
    if (action === "notice") return "notice";
    if (action === "favorite") return "fav";
    if ((!action || action === "profile") && /^\d+$/.test(params.get("uid") ?? "")) return "space";
  }
  if (path === "/forum.php") {
    if (mod === "guide" && ["new", "hot", "digest"].includes(params.get("view") ?? "new")) return "guide";
    if (mod === "post" && ["newthread", "reply", "edit"].includes(params.get("action") ?? "")) return "post";
    if (mod === null || mod === "index") return "forum-index";
    if (mod === "forumdisplay" && params.has("fid")) return "thread-list";
    if (mod === "viewthread" && params.has("tid")) return "thread-detail";
  }
  return "generic";
}
