// 每张工作表保留自己的视图和编辑栏。宿主异步返回时只更新发起请求的表。
import { matchesShortcut } from "../keys";
import { excelWindowTitle, saveExcelPrefs, type ExcelPrefs } from "../prefs";
import type { AppToHost, HostToApp, ReplyOutcome, ReplyRequest } from "../protocol";
import { pageUrl } from "../parse/common";
import type { ExcelPage } from "../model";
import type { WorkbookModel } from "../workbook/model";
import { openBackstage } from "./backstage";
import { downloadAttachment } from "./download";
import { tableGrid } from "./thread-grid";
import { preferredLayout, saveLayout } from "./reading";
import { openFindDialog, openGotoDialog, searchUrl } from "./find-dialog";
import { createForumView } from "./forum-view";
import { LOGIN_URL, NOTICE_URL, type GridModel, type GridRow, type GridCell } from "./grid-model";
import { createImageVisibility } from "./image-visibility";
import { closeLightbox, onPictureChange, pictureAction } from "./lightbox";
import { forumFilterLabel, openForumFilter } from "./list-menus";
import { createReadState } from "./read-state";
import { closeMenus, openMenu, toast, type MenuItem } from "./overlays";
import { floodWait, FORUM_INDEX_URL, pageMessage } from "./page-messages";
import { renderShell, type NavAction, type NavState } from "./shell";
import { ForumHistory, freeName, pageStatus, pageTitle, recentPages, rememberPage, type DataSheet, type ForumSheet, type Sheet } from "./sheets";
import { createWorkbookView } from "./workbook-view";

export interface ExcelAppDeps {
  port: MessagePort;
  prefs: ExcelPrefs;
  workbook: WorkbookModel | null;
  original?: boolean;
  openOptions(): void;
}

export interface ExcelAppHandle {
  readonly mode: Sheet["kind"];
  toggleBoss(): void;
  openTable(model: GridModel): void;
  destroy(): void;
}

export const FORUM_VISITED_KEY = "omchh-excel-forum";
export const forumSheetName = freeName;
const FORUM_ORIGIN = new URL(FORUM_INDEX_URL).origin;

function sessionFlag(): boolean {
  try { return sessionStorage.getItem(FORUM_VISITED_KEY) === "1"; } catch { return false; }
}
function rememberForum(): void {
  try { sessionStorage.setItem(FORUM_VISITED_KEY, "1"); } catch { /* 隐私模式忽略 */ }
}

export function createExcelApp(root: HTMLElement, deps: ExcelAppDeps): ExcelAppHandle {
  let prefs = deps.prefs;
  let original = deps.original;
  let workbook = deps.workbook?.sheets.length ? deps.workbook : null;
  const vis = createImageVisibility(prefs.imagesDefault);
  const post = (message: AppToHost) => deps.port.postMessage(message);
  const sheets: Sheet[] = [];
  const recent = recentPages();
  const read = createReadState(() => {
    for (const sheet of sheets) {
      if (sheet.kind !== "forum" || !sheet.view.list || sheet.view.page?.kind === "thread-detail") continue;
      if (sheet === active) sheet.view.list.refresh();
      else sheet.refreshRead = true;
    }
  });
  const names = () => sheets.map((sheet) => sheet.name);
  let active: Sheet;
  let lastForum: ForumSheet;
  let lastWorkbook: DataSheet | undefined;
  let nextForumId = 0;
  let idleId: number | undefined;
  let replySeq = 0;
  const pendingReplies = new Map<number, (outcome: ReplyOutcome) => void>();
  const reply = (request: ReplyRequest) => new Promise<ReplyOutcome>((resolve) => {
    const replyId = ++replySeq;
    pendingReplies.set(replyId, resolve);
    post({ type: "reply", replyId, request });
  });

  const shell = renderShell(root, {
    title: prefs.displayName,
    onRibbonTab: (tab) => { if (tab !== "picture" && tab !== "file") active.tab = tab; },
    onFileCommand: (cmd) => backstage(cmd === "info" ? "info" : "open"),
    onImagesToggle: (checked) => setImages(checked ? "show" : "hide"),
    onSheetSelect: (index) => activate(sheets[index]),
    canCloseSheet: (index) => sheets[index]?.kind === "table",
    onCloseSheet: closeTable,
    onNewSheet: () => newForum(),
    onSearch: search,
    onGoto: goto,
    onNav: runNav,
    onAction: runAction
  });
  shell.setImagesChecked(vis.globalDefault === "show");
  let pictureOpen = false;
  const unbindPicture = onPictureChange((picture) => {
    pictureOpen = !!picture;
    shell.setPicture(picture);
    if (picture) shell.setFormula("图片 " + (picture.index + 1), "");
    else shell.setFormula(active.address, active.formula, active.value);
  });

  function setFormula(sheet: Sheet, address: string, text: string, value = text): void {
    sheet.address = address;
    sheet.formula = text;
    // 工作簿公式在编辑栏显示表达式，求和及复制取格式化后的值。
    sheet.value = value;
    if (active === sheet && !pictureOpen) shell.setFormula(address, text, value);
  }

  function addForum(): ForumSheet {
    const sheet: ForumSheet = {
      kind: "forum", id: nextForumId++, name: freeName(names()), address: "A1", formula: "", value: "", query: "", tab: "home",
      history: new ForumHistory(), message: null, pending: null, requestId: 0,
      view: createForumView(vis, {
        root: shell.root,
        fileName: () => prefs.displayName,
        busy: () => !!sheet.pending,
        onCopy: (text) => void copy(text),
        onTable: (rows) => openTable(tableGrid(rows)),
        onOriginal: openOriginal,
        onDownload: async (url) => {
          const ok = await downloadAttachment(url);
          if (!ok && active === sheet) toast(root, "下载未开始，请从原网页下载附件");
        },
        read: read.get,
        onOpen: (url, event) => openLink(sheet, url, event),
        onPrefetch(url, kind) {
          if (active === sheet && !sheet.pending) post({ type: "prefetch", url, kind });
        },
        onFormula: (address, text) => setFormula(sheet, address, text),
        onNavigate: (url, append) => {
          if (!append || !sheet.pending || (sheet.pending.append && url.includes("goto=findpost"))) navigate(sheet, url, append);
        },
        onAction(action, event) {
          if (action === "search") shell.focusSearch();
          else if (action === "back") backOrHome(sheet);
          else openOriginal(action === "login" ? LOGIN_URL : sheet.view.url ?? FORUM_INDEX_URL, event);
        },
        onContextMenu: gridMenu,
        onChange: () => { if (active === sheet) updateStatus(); },
        onReply: reply
      })
    };
    sheet.view.element.hidden = true;
    shell.body.append(sheet.view.element);
    sheets.push(sheet);
    return sheet;
  }

  function addData(name: string, index: number, table?: GridModel): DataSheet {
    const sheet: DataSheet = {
      kind: table ? "table" : "workbook", name, address: "A1", formula: "", value: "", query: "", tab: "home",
      view: createWorkbookView(workbook, index, (address, text, value) => setFormula(sheet, address, text, value), gridMenu, table, () => { if (active === sheet) updateStatus(); })
    };
    sheet.view.element.hidden = true;
    shell.body.append(sheet.view.element);
    sheets.push(sheet);
    return sheet;
  }

  function openTable(model: GridModel): void {
    const table = addData(freeName(names(), "表格"), 0, model);
    activate(table);
    toast(root, "已复制到新工作表“" + table.name + "”");
  }

  function closeTable(index: number): void {
    const table = sheets[index];
    if (table?.kind !== "table") return;
    closeTransient();
    sheets.splice(index, 1);
    table.view.destroy();
    if (active === table) activate(lastForum);
    else {
      const query = shell.getSearch();
      shell.setSheets(names(), sheets.indexOf(active));
      shell.setSearch(query);
    }
  }

  function installWorkbook(): void {
    if (idleId !== undefined) window.cancelIdleCallback?.(idleId);
    const retained = sheets.filter((sheet) => sheet.kind !== "workbook");
    for (const sheet of sheets) if (sheet.kind === "workbook") sheet.view.destroy();
    sheets.length = 0;
    const imported = workbook?.sheets.map((sheet, i) => addData(sheet.name, i)) ?? [];
    lastWorkbook = imported[workbook?.activeSheet ?? 0] ?? imported[0];
    // 只预热老板键的目标，避免一次性为大型工作簿的所有表创建十万格。
    if (lastWorkbook) idleId = window.requestIdleCallback?.(() => lastWorkbook?.view.ensureRendered());
    for (const sheet of retained) {
      sheet.name = freeName(names(), sheet.kind === "forum" ? "Sheet" : "表格");
      sheets.push(sheet);
    }
  }

  function newForum(url = FORUM_INDEX_URL): void {
    const sheet = addForum();
    activate(sheet);
    navigate(sheet, url);
  }

  function openLink(sheet: ForumSheet, url: string, event?: MouseEvent): void {
    if (event?.button === 1 || new URL(url).origin !== FORUM_ORIGIN) openOriginal(url, event);
    else if (event?.ctrlKey || event?.metaKey) newForum(url);
    else navigate(sheet, url);
  }

  function closeTransient(): void {
    closeMenus(root);
    root.querySelectorAll(".xl-dialog, .xl-toast, .xl-backstage").forEach((el) => el.remove());
    closeLightbox();
  }

  function activate(sheet: Sheet, pop = false): void {
    if (!sheet) return;
    closeTransient();
    if (active) {
      if (active !== sheet && active.kind === "forum") active.cancelRetry?.();
      active.query = shell.getSearch();
      active.view.element.hidden = true;
    }
    active = sheet;
    sheet.view.element.hidden = false;
    if (sheet.kind === "forum") {
      rememberForum();
      if (original) { original = false; post({ type: "enter-forum" }); }
      if (!pop && sheet !== lastForum) post({ type: "activate", sheetId: sheet.id, url: sheet.view.url ?? "" });
      lastForum = sheet;
      if (sheet.view.list?.syncPins() || sheet.refreshRead) sheet.view.list?.refresh();
      sheet.refreshRead = false;
    } else {
      if (sheet.kind === "workbook") lastWorkbook = sheet;
      sheet.view.ensureRendered();
    }
    shell.setSheets(names(), sheets.indexOf(sheet));
    shell.setSearch(sheet.query);
    shell.setActiveTab(sheet.tab);
    shell.setFormula(sheet.address, sheet.formula, sheet.value);
    updateStatus();
    sheet.view.refreshLayout();
    sheet.view.focus();
    if (sheet.kind === "forum") {
      const page = sheet.view.page;
      if (page?.kind === "search" && !page.keyword && !page.results.length) shell.focusSearch();
      if (page?.kind === "thread-detail" && sheet.markWhenVisible) {
        read.mark(page.tid, page.replies);
        sheet.markWhenVisible = false;
      }
    }
  }

  function goWorkbook(): void {
    activate(lastWorkbook ?? addData(freeName(names()), 0));
  }

  function toggleBoss(): void {
    if (original) { closeTransient(); post({ type: "restore-original" }); }
    else if (active.kind === "workbook") activate(lastForum);
    else goWorkbook();
  }

  function navState(sheet: ForumSheet): NavState {
    const { page, pager, parent, list } = sheet.view;
    const isThread = page?.kind === "thread-detail" || page?.kind === "article";
    const { author, opUid } = sheet.view;
    return {
      canBack: sheet.history.canBack, canForward: sheet.history.canForward, parent,
      page: pager?.first.page ?? 1, lastPage: pager?.last.page ?? 1, totalPages: pager?.last.totalPages ?? 1,
      unread: sheet.unread,
      isThread, hasTable: !!list && list.model.headerRow >= 0 && !sheet.view.layout,
      author: author ? (author === opUid ? "op" : "another") : undefined,
      canOnlyOp: !!opUid, canOnlyAuthor: !!author || !!sheet.view.post?.uid,
      filtered: !!list && (list.filtered || !!list.state.sort), filterButtons: list?.state.filterButtons,
      filterLabel: page?.kind === "thread-list" ? forumFilterLabel(sheet.view.url!) : undefined
    };
  }

  function updateStatus(): void {
    const forum = active.kind === "forum" ? active : null;
    const isThread = forum?.view.page?.kind === "thread-detail";
    shell.setReading(isThread ? forum.view.layout : !!forum && preferredLayout(), forum?.view.paneOpen ?? true);
    const local = active.kind === "table" ? active.view.list : null;
    shell.setNav(forum ? navState(forum) : null, local ? {
      hasTable: true, filtered: local.filtered || !!local.state.sort, filterButtons: local.state.filterButtons
    } : undefined);
    shell.setBusy(forum?.pending ? "正在打开…" : null);
    const status = local ? "从帖子复制的表格　" + (local.filtered ? "在 " + local.model.total + " 条记录中找到 " + local.model.shown + " 个" : (local.model.shown + local.model.frozenRows) + " 行") : "";
    shell.setStatusMid(forum ? pageStatus(forum.view) : status, !!forum && !workbook);
    shell.setMessage(forum?.message ?? forum?.pageBar ?? null);
  }

  function openOriginal(url: string, event?: MouseEvent): void {
    const newTab = event?.ctrlKey || event?.metaKey || event?.button === 1 || new URL(url).origin !== FORUM_ORIGIN;
    post({ type: "open-original", url, ...(newTab ? { newTab: true } : {}) });
  }

  function backOrHome(sheet: ForumSheet): void {
    if (sheet.history.canBack) runNav({ kind: "back" });
    else navigate(sheet, FORUM_INDEX_URL);
  }

  function navigate(sheet: ForumSheet, url: string, append = false, index?: number, refresh = false): void {
    if (new URL(url).origin !== FORUM_ORIGIN) { openOriginal(url); return; }
    sheet.cancelRetry?.();
    if (sheet === active && !append) closeTransient();
    sheet.pending = { append, index, refresh };
    sheet.message = null;
    if (sheet === active) updateStatus();
    const entry = index === undefined ? undefined : sheet.history.at(index);
    const restoreUrls = refresh ? sheet.view.snapshot().urls : entry?.snapshot?.urls;
    post({ type: "navigate", url, append, ...(sheet.id ? { sheetId: sheet.id } : {}),
      ...(entry ? { history: true as const } : {}), ...(entry?.id !== undefined ? { entryId: entry.id } : {}),
      ...(restoreUrls?.length ? { restoreUrls } : {}), ...(refresh ? { refresh: true as const } : {})
    });
  }

  function runNav(action: NavAction): void {
    if (active.kind !== "forum") return;
    const { history, view } = active;
    if (action.kind === "back" || action.kind === "forward") {
      const step = history.step(action.kind === "back" ? -1 : 1);
      if (step) navigate(active, step.url, false, step.index);
      else if (action.kind === "back" && history.canBack) post({ type: "back" });
    } else if (action.kind === "up" && view.parent) navigate(active, view.parent.url);
    else if (action.kind === "refresh") navigate(active, view.url ?? FORUM_INDEX_URL, false, undefined, true);
    else if (action.kind === "jump" && view.pager) {
      const target = pageUrl(view.pager.last, Math.min(action.page, view.pager.last.totalPages));
      if (target) navigate(active, target);
    }
  }

  function goto(ref: string): void {
    const address = ref.trim().toUpperCase();
    if (!active.view.goto(address)) {
      shell.setFormula(active.address, active.formula, active.value);
      toast(root, /^#?\d+$/.test(address) && active.kind === "forum" && active.view.page?.kind === "thread-detail"
        ? "第 " + address.replace(/^#/, "") + " 楼不在已加载的页里" : "引用无效");
    }
    active.view.focus();
  }

  function search(keyword: string): void {
    if (active !== lastForum) {
      shell.setSearch("");
      activate(lastForum);
      shell.setSearch(keyword);
    }
    navigate(lastForum, searchUrl(keyword));
  }

  function setImages(value: "show" | "hide"): void {
    if (value === "hide") closeLightbox();
    vis.setGlobal(value);
    for (const sheet of sheets) if (sheet.kind === "forum") sheet.view.refreshImages();
    shell.setImagesChecked(value === "show");
    prefs = { ...prefs, imagesDefault: value };
    void saveExcelPrefs(prefs).catch(() => undefined);
  }

  function backstage(page: "open" | "info"): void {
    closeTransient();
    const view = lastForum.view;
    openBackstage(shell.root, {
      page, workbook, displayName: prefs.displayName, recent, bossKey: prefs.bossKey,
      current: view.url && view.page ? { url: view.url, kind: view.page.kind, title: pageTitle(view.page) } : undefined,
      onOriginal: (event) => openOriginal(view.url ?? FORUM_INDEX_URL, event),
      onOptions: deps.openOptions,
      onNavigate(url) { activate(lastForum); navigate(lastForum, url); },
      onWorkbook(next, displayName) {
        workbook = next;
        prefs = { ...prefs, displayName };
        shell.setTitle(displayName);
        post({ type: "title", title: excelWindowTitle(prefs) });
        installWorkbook();
        if (active.kind === "workbook") goWorkbook();
        else activate(active);
      }
    });
  }

  async function copy(value: string): Promise<void> {
    const source = active;
    try {
      await navigator.clipboard.writeText(value);
      if (source === active) toast(root, "已复制");
    } catch {
      if (source === active) toast(root, "无法访问剪贴板");
    }
  }

  function gridMenu(event: MouseEvent, row: GridRow | undefined, cell: GridCell | null): void {
    const url = cell?.url ?? row?.url;
    const sheet = active;
    const items: (MenuItem | null)[] = [
      { label: "剪切", icon: "cut", shortcut: "Ctrl+X" },
      { label: "复制", icon: "copy", shortcut: "Ctrl+C", run: () => void copy(cell?.text ?? "") },
      { label: "粘贴", icon: "paste", shortcut: "Ctrl+V" }, null
    ];
    if (sheet.kind === "forum") {
      const { page, post: selected } = sheet.view;
      if (page?.kind === "thread-detail" && row?.key && selected) {
        if (selected.replyMode && page.reply) items.push({ label: "答复此楼", icon: "newComment", run: () => sheet.view.replyTo(selected.pid) });
        if (selected.uid) items.push(
          { label: "只看该作者", icon: "person", run: () => sheet.view.byAuthor(selected.uid) },
          { label: "查看作者资料", icon: "account", run: () => navigate(sheet, FORUM_ORIGIN + "/space-uid-" + selected.uid + ".html") }
        );
      }
      if (url) {
        const internal = new URL(url).origin === FORUM_ORIGIN;
        items.push(
          { label: "打开", icon: "openBrowser", shortcut: "Enter", middle: true, run: (e) => openLink(sheet, url, e) },
          { label: "在新工作表中打开", icon: "newSheet", shortcut: "Ctrl+单击", run: internal ? () => newForum(url) : undefined },
          { label: "在浏览器新标签页中打开", icon: "web", run: () => post({ type: "open-original", url, newTab: true }) },
          { label: "复制链接", icon: "link", run: () => void copy(url) }, null
        );
      }
      if (page?.kind === "thread-list" && page.fid) {
        items.push({ label: "发表新主题", icon: "newDoc",
          run: () => navigate(sheet, FORUM_INDEX_URL + "?mod=post&action=newthread&fid=" + encodeURIComponent(page.fid)) });
      }
    }
    const list = sheet.view.list;
    if (list?.canSort && row?.key && cell) {
      items.push(
        { label: "按所选单元格的值筛选", icon: "filter", run: () => list.filter(new Set([cell.text])) },
        { label: "升序排序", icon: "sortAsc", run: () => list.sort("asc") },
        { label: "降序排序", icon: "sortDesc", run: () => list.sort("desc") }
      );
    }
    if (sheet.kind === "table" && list && (list.filtered || list.state.sort)) items.push({ label: "清除筛选和排序", run: () => list.clear() });
    if (sheet.kind === "workbook" || (!url && !list)) items.push({ label: "插入…" }, { label: "删除…" }, { label: "清除内容" }, null,
      { label: "设置单元格格式…", icon: "formatCells" });
    if (items.at(-1) === null) items.pop();
    openMenu(root, event.clientX, event.clientY, items);
  }

  function runAction(action: string, anchor: HTMLElement): void {
    if (action === "notice" && active.kind === "forum") {
      if (active.view.page?.guest) openOriginal(LOGIN_URL);
      else navigate(active, NOTICE_URL);
    }
    if (action === "save") toast(root, "已保存");
    if (action === "copyCell") void copy(active.value);
    if (action === "zoom" || action === "freeze") active.view.refreshLayout();
    if (action === "viewNormal" || action === "viewLayout") {
      const layout = action === "viewLayout";
      if (active.kind === "forum") active.view.setLayout(layout);
      else saveLayout(layout);
    }
    if (action.startsWith("pic")) pictureAction(action);
    if (active.kind === "forum") {
      const sheet = active;
      const { page, url } = sheet.view;
      if (action === "togglePane") sheet.view.togglePane();
      if (action === "onlyAuthor") sheet.view.byAuthor(sheet.view.opUid);
      if (action === "onlyThisAuthor") sheet.view.byAuthor(sheet.view.author ? "" : sheet.view.post?.uid);
      if (action === "newComment") sheet.view.replyTo();
      if (action === "prevComment" || action === "nextComment") sheet.view.stepComment(action === "nextComment" ? 1 : -1);
      if (action === "filterCombo" && page?.kind === "thread-list") {
        openForumFilter(root, anchor, page.fid, url!, (target) => navigate(sheet, target));
      }
    }
    const list = active.view.list;
    if (list && (list.model.headerRow >= 0 || active.kind === "table")) {
      if (action === "sortMenu") {
        const box = anchor.getBoundingClientRect();
        openMenu(root, box.left, box.bottom, [
          { label: "升序", icon: "sortAsc", run: list.canSort ? () => list.sort("asc") : undefined },
          { label: "降序", icon: "sortDesc", run: list.canSort ? () => list.sort("desc") : undefined }, null,
          { label: "筛选", icon: "filter", run: () => runAction("filterToggle", anchor) },
          { label: "清除", icon: "clear", run: list.filtered || list.state.sort ? () => list.clear() : undefined }
        ]);
      }
      if (action === "sortAsc" && list.canSort) list.sort("asc");
      if (action === "sortDesc" && list.canSort) list.sort("desc");
      if (action === "filterToggle") { list.state.filterButtons = !list.state.filterButtons; list.refresh(); }
      if (action === "clearFilter") list.clear();
      if (action === "reapply") list.refresh();
    }
    if (action === "findMenu") {
      const box = anchor.getBoundingClientRect();
      openMenu(root, box.left, box.bottom, [
        { label: "查找…", icon: "find", shortcut: "Ctrl+F", run: find },
        { label: "替换…", shortcut: "Ctrl+H" },
        { label: "转到…", icon: "goto", shortcut: "Ctrl+G", run: locate }
      ]);
    }
  }

  function updatePageBar(sheet: ForumSheet, page: ExcelPage, url: string): void {
    const bar = pageMessage(page, url, {
      open: openOriginal, back: () => backOrHome(sheet),
      board: () => navigate(sheet, sheet.view.parent?.url ?? FORUM_INDEX_URL),
      refresh: () => navigate(sheet, url, false, undefined, true)
    });
    sheet.pageBar = bar ? { ...bar, onClose: () => { sheet.pageBar = undefined; } } : undefined;
  }

  function onHostMessage(message: HostToApp): void {
    if (message.type === "hotkey") {
      if (message.action === "boss") toggleBoss();
      else setImages(vis.globalDefault === "show" ? "hide" : "show");
      return;
    }
    if (message.type === "reply-result") {
      pendingReplies.get(message.replyId)?.(message.outcome);
      pendingReplies.delete(message.replyId);
      return;
    }
    const sheet = sheets.find((item): item is ForumSheet => item.kind === "forum" && item.id === (message.sheetId ?? 0));
    if (!sheet || message.requestId < sheet.requestId) return;
    if (message.type === "page" && message.background && sheet.pending) return;
    sheet.requestId = message.requestId;
    sheet.cancelRetry?.();
    if (message.type === "loading") {
      sheet.view.prepare();
      if (message.pop) {
        sheet.pending = { append: false };
        if (active.kind === "forum" && sheet !== active) activate(sheet, true);
        else lastForum = sheet;
      }
      sheet.pending ??= { append: false };
      sheet.message = null;
      if (sheet === active) updateStatus();
      return;
    }
    const pending = sheet.pending;
    sheet.pending = null;
    if (message.type === "error") {
      sheet.view.endLoading();
      sheet.message = {
        type: "error", title: "无法打开", text: message.message,
        buttons: [{ label: "重试", primary: true, fn: () => navigate(sheet, message.url, pending?.append, pending?.index, pending?.refresh) }],
        onClose: () => { sheet.message = null; }
      };
    } else {
      sheet.message = null;
      const { page, url } = message;
      // 静默更新按当前选区恢复，不使用开始抓取时的旧位置，也不重写历史。
      if (message.background) {
        if (sheet.view.url !== url || page.kind !== sheet.view.page?.kind || page.kind === "message") return;
        if (!!sheet.view.page.guest !== !!page.guest) updatePageBar(sheet, page, url);
        const focused = document.activeElement === sheet.view.element.querySelector(".xl-grid");
        const saved = sheet.view.snapshot();
        sheet.unread = page.guest ? 0 : page.unread;
        sheet.view.show(page, url, saved, message.restored, true);
        if (sheet === active && focused) sheet.view.focus();
        if (sheet === active && page.kind === "thread-detail") read.mark(page.tid, page.replies);
        return;
      }
      if (page.kind === "message" && page.reason === "search-flood") {
        sheet.view.endLoading();
        if (!sheet.view.page) sheet.view.show(page, url);
        // 搜索受限时原表与历史不动，取消后仍可看到原来的页面提示。
        const display = (bar: ForumSheet["message"]) => {
          sheet.message = bar;
          if (!bar) sheet.cancelRetry = undefined;
          if (sheet === active) shell.setMessage(bar ?? sheet.pageBar ?? null);
        };
        sheet.cancelRetry = floodWait(page, display, () => navigate(sheet, page.requestedUrl, pending?.append, pending?.index, pending?.refresh));
      } else if (message.append && page.kind === sheet.view.page?.kind && !!page.guest === !!sheet.view.page.guest) {
        sheet.unread = page.guest ? 0 : page.unread;
        sheet.view.append(page, url);
      } else {
        sheet.unread = page.guest ? 0 : page.unread;
        if (sheet.history.current) sheet.history.current.snapshot = sheet.view.snapshot();
        const saved = sheet.history.visit(url, pending?.index, !!message.pop, !sheet.id && message.canBack, message.entryId);
        rememberPage(recent, page, url);
        sheet.tab = page.kind === "article" ? "review" : "home";
        updatePageBar(sheet, page, url);
        sheet.markWhenVisible = sheet !== active && page.kind === "thread-detail";
        sheet.view.show(page, url, saved, message.restored);
        if (sheet === active) {
          shell.setActiveTab(sheet.tab);
          if (page.kind === "thread-detail") read.mark(page.tid, page.replies);
          if (page.kind === "search" && !page.keyword && !page.results.length) shell.focusSearch();
          else if (!(document.activeElement instanceof HTMLInputElement)) sheet.view.focus();
        }
      }
    }
    if (sheet === active) updateStatus();
  }

  function find(): void {
    const sheet = active;
    openFindDialog(root, search, sheet.view.targets, sheet.kind === "forum" && sheet.view.page?.kind === "thread-detail");
  }

  function locate(): void {
    openGotoDialog(root, goto, active.address, active.view.targets);
  }

  function escape(): boolean {
    if (root.querySelector(".xl-menu, .xl-card-menu, .xl-filter-menu")) closeMenus(root);
    else if (root.querySelector(".xl-dialog")) root.querySelector(".xl-dialog")?.remove();
    else if (document.querySelector(".xl-lightbox")) { closeLightbox(); return true; }
    else if (root.querySelector(".xl-backstage")) root.querySelector(".xl-backstage")?.remove();
    else return false;
    active.view.focus();
    return true;
  }

  // 捕获阶段先处理老板键，连回帖框、查找框内也有效；输入法组合期间不拦截。
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.isComposing) return;
    const command = event.ctrlKey || event.metaKey;
    const field = event.target instanceof Element && event.target.closest("input, textarea, select, [contenteditable]");
    const key = event.key || event.code;
    if (matchesShortcut(event, prefs.bossKey)) { if (!event.repeat) toggleBoss(); }
    else if (matchesShortcut(event, prefs.imagesKey)) { if (!event.repeat) setImages(vis.globalDefault === "show" ? "hide" : "show"); }
    else if (key === "Escape") { if (!escape()) return; }
    else if (command && (key === "PageDown" || key === "PageUp")) activate(sheets[sheets.indexOf(active) + (key === "PageDown" ? 1 : -1)]);
    else if (root.querySelector(".xl-backstage")) return;
    else if (event.altKey && event.code === "KeyQ") shell.focusSearch();
    else if (command && event.code === "KeyF") find();
    else if (command && event.code === "KeyG") locate();
    else if (command && event.code === "KeyS") toast(root, "已保存");
    else if (command && event.code === "KeyC" && !field && !window.getSelection()?.toString()) void copy(active.value);
    else if (key === "F5") runNav({ kind: "refresh" });
    else if ((event.altKey && key === "ArrowLeft") || (!field && key === "Backspace")) runNav({ kind: "back" });
    else if (event.altKey && key === "ArrowRight") runNav({ kind: "forward" });
    else if (event.altKey && key === "ArrowUp") runNav({ kind: "up" });
    else return;
    event.preventDefault();
    event.stopPropagation();
  };
  window.addEventListener("keydown", onKeyDown, true);
  deps.port.onmessage = (event: MessageEvent<HostToApp>) => onHostMessage(event.data);
  installWorkbook();
  lastForum = addForum();
  if (original || (workbook && !sessionFlag())) goWorkbook();
  else activate(lastForum);

  return {
    get mode() { return active.kind; },
    toggleBoss,
    openTable,
    destroy() {
      if (idleId !== undefined) window.cancelIdleCallback?.(idleId);
      read.destroy();
      unbindPicture();
      closeTransient();
      window.removeEventListener("keydown", onKeyDown, true);
      deps.port.onmessage = null;
      for (const sheet of sheets) {
        if (sheet.kind === "forum") sheet.cancelRetry?.();
        sheet.view.destroy();
      }
      root.textContent = "";
    }
  };
}
