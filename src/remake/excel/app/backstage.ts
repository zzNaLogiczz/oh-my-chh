import { formatShortcut } from "../keys";
import { DEFAULT_EXCEL_PREFS, normalizeExcelPrefs } from "../prefs";
import type { WorkbookModel } from "../workbook/model";
import { deleteWorkbook } from "../workbook/store";
import { icon } from "./icons";
import { enableMiddleClick } from "./shell";

interface Visit { url: string; title: string; kind: string }
interface BackstageOptions {
  page: "open" | "info";
  workbook: WorkbookModel | null;
  displayName: string;
  bossKey?: string;
  recent: Visit[];
  current?: Visit;
  onWorkbook(workbook: WorkbookModel | null, displayName: string): void;
  onNavigate(url: string): void;
  onOriginal(event: MouseEvent): void;
  onOptions(): void;
}

const SECTIONS = [
  ["info", "信息", "info"], ["new", "新建", "newDoc"], ["open", "打开", "folder"],
  ["saveas", "另存为", "save"], ["print", "打印", "print"], ["share", "共享", "share"],
  ["export", "导出", "export"], ["close", "关闭", "close"], ["account", "账户", "account"], ["options", "选项", "gear"]
];
const KINDS: Record<string, string> = {
  "thread-detail": "帖子", "thread-list": "版块", "forum-index": "版块列表", "portal-list": "频道",
  article: "文章", search: "搜索", notice: "提醒", guide: "导读", fav: "收藏", space: "个人空间",
  post: "受保护的视图", generic: "通用表格", message: "提示"
};

function node<K extends keyof HTMLElementTagNameMap>(tag: K, cls = "", text = ""): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  el.className = cls;
  el.textContent = text;
  return el;
}

function action(cls: string, label: string, glyph: string, run: (event: MouseEvent) => void) {
  const button = node("button", cls);
  button.append(icon(glyph, cls === "bs-big" ? 32 : 16), label);
  button.onclick = run;
  return button;
}

export function openBackstage(root: HTMLElement, opts: BackstageOptions): void {
  root.querySelector(".xl-backstage")?.remove();
  const previous = document.activeElement;
  const panel = node("dialog", "xl-backstage");
  panel.setAttribute("aria-label", "文件");
  const nav = node("nav", "bs-nav");
  const main = node("main", "bs-main");
  const close = () => {
    panel.remove();
    if (previous instanceof HTMLElement) previous.focus({ preventScroll: true });
  };
  const back = action("bs-back", "", "back", close);
  back.title = "返回";
  back.setAttribute("aria-label", "返回");
  nav.append(back);
  const shortcut = formatShortcut(opts.bossKey ?? DEFAULT_EXCEL_PREFS.bossKey);
  const status = node("p", "bs-status");
  status.setAttribute("role", "status");
  const current = opts.current ?? opts.recent[0];

  function infoPage() {
    const open = (event: MouseEvent) => { close(); opts.onOriginal(event); };
    const original = action("bs-big", "在浏览器中打开", "openBrowser", open);
    enableMiddleClick(original, open);
    original.dataset.command = "open-original";
    const help = node("div");
    help.append(node("h4", "", "查看原网页"), node("p", "", `仅这一次显示论坛原网页。按 ${shortcut} 可切回工作簿。`));
    const card = node("div", "bs-card");
    card.append(original, help);
    main.append(card);
    if (current) {
      const link = node("div", "bs-card");
      const url = node("div");
      const copyStatus = node("p");
      copyStatus.setAttribute("role", "status");
      url.append(node("h4", "", "当前页面地址"), node("p", "", current.url), copyStatus);
      link.append(action("bs-big", "复制链接", "link", async () => {
        try { await navigator.clipboard.writeText(current.url); copyStatus.textContent = "链接已复制"; }
        catch { copyStatus.textContent = "无法复制，请手动复制上方地址"; }
      }), url);
      main.append(link);
    }
    const list = node("dl", "bs-kv");
    const add = (label: string, value: string) => list.append(node("dt", "", label), node("dd", "", value));
    if (current) {
      add("页面", current.title);
      add("类型", KINDS[current.kind] ?? current.kind);
    }
    add("工作簿", opts.displayName);
    add("导入文件", opts.workbook?.fileName ?? "未导入");
    if (opts.workbook?.sheets.some((sheet) => sheet.truncated)) add("显示范围", "每张表最多显示 1000 行、100 列");
    main.append(node("h3", "", "属性"), list);
  }

  const input = node("input");
  input.type = "file";
  input.accept = ".xlsx,.csv";
  input.hidden = true;
  const choose = action("bs-big", "导入工作簿…", "importWb", () => input.click());
  const remove = node("button", "bs-remove", "移除工作簿");

  async function changeWorkbook(file: File | null) {
    choose.disabled = remove.disabled = true;
    status.textContent = file ? `正在读取 ${file.name}…` : "正在移除工作簿…";
    let workbook: WorkbookModel | null = null;
    try {
      if (file) {
        // 扩展启动和老板键都不需要解析器，选定文件才加载。
        const { importWorkbook, parseCsv } = await import("../options/importer");
        workbook = await importWorkbook(file, { loadWorkbookFile: /\.csv$/i.test(file.name) ? parseCsv : undefined });
      } else {
        await deleteWorkbook();
      }
    } catch (error) {
      status.textContent = error instanceof Error && error.cause ? error.message : "操作失败，请重试";
      choose.disabled = remove.disabled = false;
      return;
    }
    // 导入期间可能已经按老板键切走，不能抢回原来的焦点。
    if (panel.isConnected) close();
    opts.onWorkbook(workbook, file ? normalizeExcelPrefs({ displayName: file.name }).displayName : opts.displayName);
  }

  input.onchange = () => {
    const file = input.files?.[0];
    input.value = "";
    if (file) void changeWorkbook(file);
  };
  remove.onclick = () => void changeWorkbook(null);

  function openPage() {
    const card = node("div", "bs-card");
    const help = node("div");
    help.append(node("h4", "", opts.workbook ? `当前：${opts.workbook.fileName}` : "还没有导入工作簿"),
      node("p", "", `选一份 .xlsx 或 .csv，按老板键 ${shortcut} 时显示它。文件只保存在这台电脑，不会上传。`));
    if (opts.workbook) help.append(remove);
    help.append(status);
    card.append(choose, input, help);
    const recent = node("div", "bs-recent");
    for (const visit of opts.recent.slice(0, 12)) {
      const row = node("button");
      const title = node("span", "", visit.title);
      title.append(node("small", "", visit.url));
      row.append(icon(visit.kind === "thread-detail" ? "doc" : "table", 18), title, node("small", "", KINDS[visit.kind] ?? visit.kind));
      row.onclick = () => { close(); opts.onNavigate(visit.url); };
      recent.append(row);
    }
    main.append(card, node("h3", "", "最近访问"), recent);
  }

  for (const [id, label, glyph] of SECTIONS) {
    const button = action("bi", label, glyph, () => {
      if (id === "options") { opts.onOptions(); return; }
      nav.querySelector(".is-on")?.classList.remove("is-on");
      button.classList.add("is-on");
      main.replaceChildren(node("h1", "", label));
      if (id === "open") openPage();
      else infoPage();
    });
    button.disabled = !["info", "open", "options"].includes(id);
    if (id === "account") nav.append(node("div", "bs-sp"));
    nav.append(button);
    if (id === opts.page) button.click();
  }
  panel.append(nav, main);
  root.append(panel);
  panel.oncancel = close;
  if (panel.isConnected) panel.showModal?.();
  back.focus();
}
