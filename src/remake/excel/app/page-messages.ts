import type { ExcelPage, MessagePage } from "../model";
import { LOGIN_URL, type GridModel, type GridRow } from "./grid-model";
import type { ShellMessage } from "./shell";

export const FORUM_INDEX_URL = "https://www.chiphell.com/forum.php";

export function messageGrid(page: MessagePage): GridModel {
  const gone = page.reason === "gone";
  const rows: GridRow[] = [{
    height: 26,
    cells: gone ? [
      { text: "#N/A", style: { bold: true, fontSize: 13, color: "#a80000" } },
      { text: "找不到这个主题，可能已被删除、正在审核，或者链接有误" }
    ] : [{ text: page.message, style: { bold: true } }]
  }];
  if (page.reason === "missing-link") {
    rows[0].cells = [{ text: "#N/A", style: { bold: true, fontSize: 13, color: "#a80000" } }];
    rows.push({ cells: [{ text: "链接指向的内容不存在或已被删除" }] },
      { cells: [{ text: "论坛原话：" + page.message, style: { color: "#605e5c" } }] });
  }
  if (gone) rows.push({ cells: [{ text: "论坛提示：" + page.message, style: { color: "#605e5c" } }] });
  rows.push({ cells: [] },
    { cells: [{ text: "可以：" }, { text: "返回上一页（Alt+←）", action: "back" }] },
    { cells: [undefined, { text: "打开版块列表", url: FORUM_INDEX_URL }] },
    { cells: [undefined, { text: "在浏览器中打开原网页", action: "original" }] });
  return { columns: [{ width: 72 }, { width: 520 }], rows, merges: [], frozenRows: 0, frozenCols: 0 };
}

interface Actions {
  open(url: string, event: MouseEvent): void;
  back(): void;
  board(): void;
  refresh(): void;
}

export function pageMessage(page: ExcelPage, url: string, actions: Actions): ShellMessage | null {
  const open = { label: "在浏览器中打开", middle: true, fn: (event: MouseEvent) => actions.open(url, event) };
  const login = { label: "在浏览器中登录", primary: true, middle: true, fn: (event: MouseEvent) => actions.open(LOGIN_URL, event) };
  const back = { label: "返回", fn: actions.back };
  const refresh = { label: "刷新", fn: actions.refresh };
  if (page.kind === "message") {
    switch (page.reason) {
      case "gone": return {
        type: "error", title: "找不到这个主题", text: "可能已被删除、正在审核，或者链接有误",
        buttons: [back, { label: "返回版块", fn: actions.board }]
      };
      case "missing-link": return {
        type: "error", title: "链接指向的内容不存在", text: page.message,
        buttons: [back, { label: "打开版块列表", fn: actions.board }]
      };
      case "login-required": return { type: "warn", title: "需要登录", text: page.message, buttons: [login, refresh] };
      default: return { type: "warn", title: "论坛提示", text: page.message, buttons: [back, open] };
    }
  }
  if (page.kind === "post") return {
    type: "protected", title: "受保护的视图", text: "这一页需要编辑器，Excel 里不能操作",
    buttons: [{ ...open, primary: true }, back]
  };
  if (page.guest) return {
    type: "warn", title: "登录已过期", text: "当前按游客身份显示，提醒、收藏和回复暂时不可用。登录后刷新即可恢复。",
    buttons: [login, refresh, ...(["generic", "space"].includes(page.kind) ? [open] : [])]
  };
  if (page.kind === "generic" || page.kind === "space") return {
    type: "info", title: "通用表格视图", text: "这一页没有专门的表格视图，已按通用格式显示", buttons: [open]
  };
  return null;
}

/** 不替换当前表。用绝对截止时间，后台标签页节流后仍按真实剩余时间显示。 */
export function floodWait(page: Extract<MessagePage, { reason: "search-flood" }>,
  display: (message: ShellMessage | null) => void, retry: () => void): () => void {
  const deadline = Date.now() + page.seconds * 1000;
  const cancel = () => { window.clearInterval(timer); display(null); };
  const tick = () => {
    const left = Math.ceil((deadline - Date.now()) / 1000);
    if (left <= 0) { cancel(); retry(); return; }
    display({
      type: "warn", title: "搜索太频繁",
      text: page.message + "。将在 " + left + " 秒后自动重试" + (page.keyword ? "“" + page.keyword + "”" : "搜索"),
      buttons: [{ label: "取消", fn: cancel }], onClose: cancel
    });
  };
  const timer = window.setInterval(tick, 1000);
  tick();
  return cancel;
}
