import type { MessagePage, PageSession } from "../model";
import { parseCount, text } from "./common";
import { detectExcelRoute } from "./route";

export function pageSession(doc: Document): PageSession {
  // 帖内可能有同名代码片段，只读站点初始化脚本。缺少标志不等同于游客。
  const script = [...doc.scripts].find((s) => !s.closest("#ct, .t_f") && /\bdiscuz_uid\s*=/.test(s.textContent));
  const uid = script?.textContent.match(/\bdiscuz_uid\s*=\s*['"]?(\d+)/)?.[1];
  if (uid === "0") return { guest: true, unread: 0 };
  const prompt = doc.querySelector("#myprompt, #um a[href*='do=notice']");
  const check = doc.getElementById("myprompt_check");
  const unread = parseCount(text(prompt)) ?? parseCount(text(check)) ?? parseCount(prompt?.getAttribute("title"));
  return { guest: false, unread: unread ?? 0 };
}

export function detectNotice(doc: Document, landed: URL, requested: URL): MessagePage | null {
  const box = doc.querySelector("#messagetext");
  if (!box) return null;
  // 搜索限流页把跳转脚本嵌在正文 p 里，不能把脚本或跳转提示当成消息。
  const body = (box.querySelector("p") ?? box).cloneNode(true) as Element;
  body.querySelectorAll("script, style, .alert_btnleft").forEach((node) => node.remove());
  const message = text(body);
  if (!message) return null;
  const prompt = { kind: "message" as const, message };
  const follow = landed.pathname === "/home.php" && landed.searchParams.get("mod") === "follow" && /广播功能尚未开启/.test(message);
  const thread = detectExcelRoute(requested) === "thread-detail" ||
    (requested.pathname === "/forum.php" && requested.searchParams.get("goto") === "findpost" && requested.searchParams.has("ptid"));
  if (follow && !thread) return { ...prompt, reason: "missing-link" };
  if (follow || /(?:指定的)?主题不存在|主题已被删除|主题正在被审核/.test(message)) {
    return { ...prompt, reason: "gone", requestedUrl: requested.href };
  }
  const limit = message.match(/(\d+)\s*秒内只能进行一次搜索/);
  if (limit && Number(limit[1]) > 0 && detectExcelRoute(requested) === "search") {
    const keyword = requested.searchParams.get("srchtxt") ?? requested.searchParams.get("kw") ?? "";
    return { ...prompt, reason: "search-flood", seconds: Number(limit[1]), keyword, requestedUrl: requested.href };
  }
  return { ...prompt, reason: /登录|登陆/.test(message) ? "login-required" : "message" };
}
