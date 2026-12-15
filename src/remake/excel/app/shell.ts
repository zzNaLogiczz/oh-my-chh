// 外壳只展示当前工作表的状态，不保留上一张表的正文、查询词或消息。
import type { NavLink } from "../model";
import { icon, type IconName } from "./icons";
import type { PictureState } from "./lightbox";
import { RIBBON, type RibbonItem, type RibbonTab, type Toggle } from "./ribbon";

export type { RibbonTab };
export type FileCommand = "info" | "open";
export type NavAction = { kind: "back" | "forward" | "up" | "refresh" } | { kind: "jump"; page: number };
export interface NavState {
  canBack: boolean; canForward?: boolean; parent: NavLink | null;
  page: number; lastPage: number; totalPages: number;
  isThread?: boolean; hasTable?: boolean; filterLabel?: string; unread?: number;
  canOnlyOp?: boolean; canOnlyAuthor?: boolean;
  filtered?: boolean; filterButtons?: boolean; author?: "op" | "another";
}
type TableState = Pick<NavState, "hasTable" | "filtered" | "filterButtons">;
export interface ShellMessage {
  type: "protected" | "warn" | "info" | "error";
  title: string;
  text: string;
  buttons?: { label: string; fn(event: MouseEvent): void; primary?: boolean; middle?: boolean }[];
  onClose?(): void;
}

export interface ShellOptions {
  title: string;
  onRibbonTab(tab: RibbonTab): void;
  onFileCommand(cmd: FileCommand): void;
  onImagesToggle(checked: boolean): void;
  onSheetSelect(index: number): void;
  canCloseSheet?(index: number): boolean;
  onCloseSheet?(index: number): void;
  onNav?(action: NavAction): void;
  onSearch?(keyword: string): void;
  onGoto?(ref: string): void;
  onNewSheet?(): void;
  onAction?(action: string, anchor: HTMLElement): void;
}

export interface ShellRefs {
  root: HTMLElement;
  body: HTMLElement;
  setTitle(title: string): void;
  setReading(layout: boolean, paneOpen: boolean): void;
  setActiveTab(tab: RibbonTab): void;
  setFormula(address: string, text: string, value?: string): void;
  setStatusMid(text: string, showImport?: boolean): void;
  setBusy(label: string | null): void;
  setMessage(msg: ShellMessage | null): void;
  setPicture(pic: PictureState | null): void;
  setSheets(names: string[], active: number): void;
  setImagesChecked(checked: boolean): void;
  setNav(state: NavState | null, table?: TableState): void;
  focusSearch(): void;
  getSearch(): string;
  setSearch(text: string): void;
}

const TABS: [RibbonTab, string][] = [
  ["file", "文件"], ["home", "开始"], ["insert", "插入"], ["layout", "页面布局"],
  ["formulas", "公式"], ["data", "数据"], ["review", "审阅"], ["view", "视图"], ["help", "帮助"], ["picture", "图片格式"]
];
const MSG_ICON = { protected: "shield", warn: "warning", info: "info", error: "error" };
const ZOOM_KEY = "omchhExcel:zoom";
const ICON_TITLES: Partial<Record<IconName, string>> = {
  cut: "剪切", copy: "复制", painter: "格式刷", borders: "边框", fill: "填充颜色", fontColor: "字体颜色",
  alignTop: "顶端对齐", alignMiddle: "垂直居中", alignBottom: "底端对齐", alignLeft: "左对齐",
  alignCenter: "居中", alignRight: "右对齐", chart: "柱形图", lineChart: "折线图", pieChart: "饼图", forecast: "预测"
};

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = "", ...children: (Node | string)[]) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  node.append(...children);
  return node;
}

function button(cls: string, title: string, click: ((event: MouseEvent) => void) | undefined, ...children: (Node | string)[]) {
  const node = el("button", cls, ...children);
  node.title = title;
  if (click) node.addEventListener("click", click);
  return node;
}

/** 中键按下时阻止系统自动滚屏，松开时才按链接处理，右键仍交给上下文菜单。 */
export function enableMiddleClick(node: HTMLButtonElement, run: (event: MouseEvent) => void): void {
  node.onmousedown = (event) => { if (event.button === 1) event.preventDefault(); };
  node.onauxclick = (event) => {
    if (event.button !== 1) return;
    event.preventDefault();
    run(event);
  };
}

function renderMessage(host: HTMLElement, msg: ShellMessage | null): void {
  host.replaceChildren();
  if (!msg) return;
  const bar = el("div", "mb mb-" + msg.type, icon(MSG_ICON[msg.type], 18), el("b", "", msg.title), el("span", "mb-text", msg.text));
  bar.id = "msgEl";
  bar.setAttribute("role", msg.type === "error" ? "alert" : "status");
  for (const b of msg.buttons ?? []) {
    const action = button(b.primary ? "mb-btn is-primary" : "mb-btn", b.label, b.fn, b.label);
    if (b.middle) enableMiddleClick(action, b.fn);
    bar.append(action);
  }
  bar.append(button("mb-x", "关闭", () => { host.replaceChildren(); msg.onClose?.(); }, icon("close", 12)));
  host.append(bar);
}

function renderSheets(host: HTMLElement, names: string[], active: number, opts: ShellOptions): void {
  const list = el("div", "st-list");
  names.forEach((name, i) => {
    const tab = button("st-tab xl-sheet-tab", name, () => opts.onSheetSelect(i), name);
    tab.classList.toggle("is-active", i === active);
    tab.setAttribute("aria-pressed", String(i === active));
    list.append(tab);
    if (opts.canCloseSheet?.(i)) {
      const close = button("xl-sheet-close", "关闭工作表 " + name, () => opts.onCloseSheet?.(i), icon("close", 12));
      close.setAttribute("aria-label", close.title);
      list.append(close);
    }
  });
  const prev = button("", "上一个工作表", () => opts.onSheetSelect(active - 1), icon("chevL", 12));
  const next = button("", "下一个工作表", () => opts.onSheetSelect(active + 1), icon("chevR", 12));
  prev.disabled = active === 0;
  next.disabled = active === names.length - 1;
  host.replaceChildren(el("div", "st-nav", prev, next), list,
    button("st-add xl-sheet-add", "新工作表", opts.onNewSheet, "+"),
    el("div", "st-fill"), el("div", "st-scroll", icon("chevL", 10), el("i"), icon("chevR", 10)));
  list.children[active]?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
}

export function renderShell(root: HTMLElement, opts: ShellOptions): ShellRefs {
  let nav: NavState | null = null;
  let table: TableState | null = null;
  let picture: PictureState | null = null;
  let tab: Exclude<RibbonTab, "file"> = "home";
  let layout = false;
  let frozen = true;
  const prefs: Record<Toggle, boolean> = { images: true, gridlines: true, headings: true, formulaBar: true, paneOpen: true };

  const title = el("span", "xl-title", opts.title);
  title.id = "fileName";
  title.title = opts.title;
  const query = el("input");
  query.id = "q";
  query.placeholder = "搜索 (Alt+Q)";
  query.setAttribute("aria-label", "搜索");
  query.autocomplete = "off";
  query.spellcheck = false;
  query.addEventListener("keydown", (event) => {
    if (event.isComposing) return;
    if (event.key === "Enter" && query.value.trim()) { opts.onSearch?.(query.value.trim()); query.blur(); }
    if (event.key === "Escape") { query.value = ""; query.blur(); focusGrid(); }
  });

  const save = button("tb-btn", "保存 (Ctrl+S)", () => opts.onAction?.("save", save), icon("save"));
  const auto = button("tb-auto", "自动保存", undefined, "自动保存", el("span", "tb-switch"), el("b", "", "关"));
  auto.setAttribute("aria-pressed", "false");
  auto.onclick = () => {
    const on = auto.getAttribute("aria-pressed") === "false";
    auto.setAttribute("aria-pressed", String(on));
    auto.lastElementChild!.textContent = on ? "开" : "关";
  };
  const header = el("header", "tb xl-titlebar",
    el("div", "tb-qat", auto, save, button("tb-btn", "撤消 (Ctrl+Z)", undefined, icon("undo")),
      button("tb-btn", "恢复 (Ctrl+Y)", undefined, icon("redo")), button("tb-btn", "自定义快速访问工具栏", undefined, icon("chevD"))),
    el("div", "tb-center", el("div", "tb-title", title, el("span", "tb-saved", "已保存到这台电脑"), icon("chevD", 10)),
      el("label", "tb-search", icon("search", 14), query)),
    el("div", "tb-right", button("tb-user", "账户", undefined, icon("person")), button("tb-win", "最小化", undefined, icon("minimize")),
      button("tb-win", "向下还原", undefined, icon("restore")), button("tb-win is-close", "关闭", undefined, icon("close"))));
  const tabs = el("nav", "tabs xl-tabs");
  for (const [id, label] of TABS) {
    const item = button("tab xl-tab", label, () => { setActiveTab(id); if (id !== "file") opts.onRibbonTab(id); }, label);
    item.dataset.tab = id;
    if (id === "file") item.classList.add("is-file");
    if (id === "picture") { item.classList.add("is-ctx"); item.hidden = true; }
    tabs.append(item);
  }
  // 与真实 Excel 一致：右上角「批注」只开关读帖的批注窗格。未读提醒在状态栏（remind），不再共用这个名字。
  const comments = button("tabs-btn", "批注", () => {
    if (!nav?.isThread) return;
    // 页面布局视图没有窗格，回到普通视图时窗格会自动打开。
    act(layout ? "viewNormal" : "togglePane", comments);
  }, icon("comment", 14), "批注");
  comments.id = "commentsBtn";
  tabs.append(el("div", "tabs-right", comments, button("tabs-btn is-share", "共享", undefined, icon("share", 14), "共享")));
  const ribbon = el("section", "rb");
  ribbon.id = "ribbon";
  const message = el("div");
  message.id = "msgbar";
  const nameBox = el("input", "xl-namebox");
  nameBox.id = "nameBox";
  nameBox.value = nameBox.defaultValue = "A1";
  nameBox.spellcheck = false;
  nameBox.setAttribute("aria-label", "名称框");
  nameBox.onfocus = () => nameBox.select();
  nameBox.onblur = () => { nameBox.value = nameBox.defaultValue; };
  nameBox.onkeydown = (event) => {
    if (event.isComposing) return;
    if (event.key === "Enter") opts.onGoto?.(nameBox.value.trim());
    if (event.key === "Escape") { nameBox.blur(); focusGrid(); }
  };
  const formulaText = el("div", "fb-text xl-formula-text");
  formulaText.id = "fbText";
  const formula = el("div", "fb xl-formula", el("div", "fb-name", nameBox, icon("chevD", 10)), el("div", "fb-dots", "⋮"),
    el("div", "fb-ico", icon("close", 14)), el("div", "fb-ico", icon("check", 14)), el("div", "fb-fx", "fx"),
    formulaText, el("div", "fb-exp", icon("chevD", 10)));
  const body = el("main", "body xl-body");
  const focusGrid = () => body.querySelector<HTMLElement>(".xl-view:not([hidden]) .xl-grid")?.focus({ preventScroll: true });
  const sheets = el("div", "st xl-sheets");
  const status = el("span", "sb-mode xl-status-text", "就绪");
  status.setAttribute("role", "status");
  const mid = el("span", "sb-mid");
  mid.id = "sbMid";
  const aggregate = el("span", "sb-agg");
  const views = el("div", "sb-views");
  for (const [label, img, action] of [["普通", "normalView", "viewNormal"], ["页面布局", "pageLayout", "viewLayout"], ["分页预览", "pageBreak", ""]]) {
    const view = button("", label, () => act(action, view), icon(img, 14));
    view.dataset.act = action;
    views.append(view);
  }
  const slider = el("input");
  slider.setAttribute("aria-label", "缩放");
  Object.assign(slider, { type: "range", min: "50", max: "200", step: "5" });
  slider.oninput = () => setZoom(slider.valueAsNumber);
  const percent = el("span");
  const zoom = el("div", "sb-zoom", button("", "缩小", () => setZoom(slider.valueAsNumber - 10), "−"), slider,
    button("", "放大", () => setZoom(slider.valueAsNumber + 10), "+"), percent);
  // 仿照 Excel 状态栏里可点击的「辅助功能：…」，只在论坛表且有未读时出现。
  const remind = button("sb-remind", "打开提醒", () => opts.onAction?.("notice", remind));
  remind.hidden = true;
  const footer = el("footer", "sb xl-status", status, remind, mid, aggregate, views, zoom);
  const app = el("div", "xa xl-app", header, tabs, ribbon, message, formula, body, sheets, footer);
  root.replaceChildren(app);

  function setZoom(value: number, initial = false): void {
    slider.value = String(Math.min(200, Math.max(50, value)));
    percent.textContent = slider.value + "%";
    app.style.setProperty("--z", String(slider.valueAsNumber / 100));
    if (!initial) {
      try { localStorage.setItem(ZOOM_KEY, slider.value); } catch { /* 禁用存储时保留窗口内设置 */ }
      opts.onAction?.("zoom", slider);
    }
  }
  let initialZoom = 100;
  try { initialZoom = Number(localStorage.getItem(ZOOM_KEY)) || 100; } catch { /* 隐私模式 */ }
  setZoom(initialZoom, true);

  function act(action: string, anchor: HTMLElement): void {
    switch (action) {
      case "back": case "forward": case "up": case "refresh": return opts.onNav?.({ kind: action });
      case "newSheet": return opts.onNewSheet?.();
      case "zoom100": return setZoom(100);
      case "zoomSel": return setZoom(125);
      case "zoomCycle": return setZoom(slider.valueAsNumber >= 150 ? 75 : slider.valueAsNumber + 25);
      case "viewNormal": case "viewLayout": layout = action === "viewLayout"; break;
      case "togglePane": if (layout) return; break;
      case "freeze": frozen = !frozen; app.classList.toggle("no-freeze", !frozen); break;
      case "": return;
      default: return opts.onAction?.(action, anchor);
    }
    updateRibbon();
    opts.onAction?.(action, anchor);
  }

  function renderItem(item: RibbonItem): HTMLElement {
    switch (item.k) {
      case "L": case "S": {
        const large = item.k === "L";
        const label = el("span", "lbl", item.label);
        const cmd = button(large ? "btn-l" : "btn-s", item.title || item.label || ICON_TITLES[item.icon] || "",
          item.act ? () => act(item.act!, cmd) : undefined, icon(item.icon, large ? 32 : 16));
        if (item.label) cmd.append(label);
        if (item.dd) (large ? label : cmd).append(icon("chevD", 9));
        if (item.act) cmd.dataset.act = item.act;
        if (item.act && ["back", "forward", "up", "refresh"].includes(item.act)) cmd.dataset.nav = item.act;
        return cmd;
      }
      case "col": case "row": return el("div", "r" + item.k, ...item.items.map(renderItem));
      case "glyph": {
        const glyph = el("span", "", item.text);
        glyph.style.cssText = item.style ?? "";
        return button("btn-s is-glyph", item.title ?? item.text, undefined, glyph);
      }
      case "combo": {
        const combo = el("div", "combo", el("span", "", item.text), icon("chevD", 10));
        combo.style.width = item.w + "px";
        return combo;
      }
      case "text": return el("div", "chk", item.text);
      case "chk": {
        const input = el("input");
        input.type = "checkbox";
        input.checked = true;
        const key = item.pref;
        if (key) {
          input.dataset.pref = key;
          if (key === "images") input.id = "xl-show-images";
          input.onchange = () => {
            if (key === "paneOpen") return act("togglePane", input);
            prefs[key] = input.checked;
            if (key === "images") opts.onImagesToggle(input.checked);
            if (key === "gridlines") app.classList.toggle("no-grid", !input.checked);
            if (key === "headings") app.classList.toggle("no-heads", !input.checked);
            if (key === "formulaBar") app.classList.toggle("no-fbar", !input.checked);
          };
        }
        return el("label", "chk", input, item.label);
      }
      case "pg": {
        const input = el("input", "xl-page-input");
        input.id = "pgInput";
        input.inputMode = "numeric";
        input.setAttribute("aria-label", "页码");
        input.onfocus = () => input.select();
        input.onkeydown = (event) => {
          if (event.key !== "Enter" || event.isComposing) return;
          event.preventDefault();
          const page = Number(input.value.trim());
          if (Number.isInteger(page) && page > 0) opts.onNav?.({ kind: "jump", page });
        };
        return el("div", "pgbox", "第", input, "页", el("span", "tot", "/ ", el("span", "xl-page-total")));
      }
      case "filterCombo": {
        const combo = button("combo", "筛选", () => act("filterCombo", combo), el("span"), icon("chevD", 10));
        combo.id = "filterCombo";
        return combo;
      }
    }
  }

  // 状态变化只更新控件，不重建功能区打断输入或焦点。
  function updateRibbon(): void {
    const STATE: Record<string, { disabled?: boolean; on?: boolean }> = {
      back: { disabled: !nav?.canBack }, forward: { disabled: !nav?.canForward }, up: { disabled: !nav?.parent }, refresh: { disabled: !nav },
      sortAsc: { disabled: !table?.hasTable }, sortDesc: { disabled: !table?.hasTable },
      filterToggle: { disabled: !table?.hasTable, on: !!table?.hasTable && table.filterButtons !== false },
      clearFilter: { disabled: !table?.hasTable || !table.filtered }, reapply: { disabled: !table?.hasTable },
      newComment: { disabled: !nav?.isThread }, prevComment: { disabled: !nav?.isThread }, nextComment: { disabled: !nav?.isThread },
      togglePane: { disabled: !nav?.isThread || layout, on: !!nav?.isThread && !layout && prefs.paneOpen },
      onlyAuthor: { disabled: !nav?.isThread || nav.canOnlyOp === false, on: nav?.author === "op" },
      onlyThisAuthor: { disabled: !nav?.isThread || nav.canOnlyAuthor === false, on: nav?.author === "another" },
      viewNormal: { on: !layout }, viewLayout: { on: layout }, freeze: { on: frozen },
      picPrev: { disabled: !picture || picture.index <= 0 }, picNext: { disabled: !picture || picture.index + 1 >= picture.count },
      picOrig: { on: picture?.mode === "original" }, picFit: { on: picture?.mode === "fit" }
    };
    for (const group of ribbon.querySelectorAll<HTMLElement>("[data-forum-only]")) group.hidden = !nav;
    const thread = !!nav?.isThread;
    const paneShown = thread && !layout && prefs.paneOpen;
    comments.disabled = !!nav && !thread;
    comments.classList.toggle("is-on", paneShown);
    comments.setAttribute("aria-pressed", String(paneShown));
    comments.title = thread ? (paneShown ? "隐藏批注窗格" : "显示批注窗格") : nav ? "打开帖子后可显示批注窗格" : "批注";
    for (const cmd of [...ribbon.querySelectorAll<HTMLButtonElement>("[data-act]"), ...views.querySelectorAll("button")]) {
      const key = cmd.dataset.act!;
      const state = STATE[key];
      if (!state) continue;
      cmd.disabled = !!state.disabled;
      if (state.on !== undefined) {
        cmd.classList.toggle("is-on", state.on);
        cmd.setAttribute("aria-pressed", String(state.on));
      }
      if (key === "up") cmd.title = nav?.parent ? "返回 " + nav.parent.name : "返回上级";
    }
    for (const input of ribbon.querySelectorAll<HTMLInputElement>("[data-pref]")) {
      input.checked = prefs[input.dataset.pref as Toggle];
      if (input.dataset.pref === "paneOpen") input.disabled = layout || !nav?.isThread;
    }
    const page = ribbon.querySelector<HTMLInputElement>("#pgInput");
    if (page) {
      page.disabled = !nav || (nav.totalPages <= 1 && !nav.isThread);
      page.value = !nav || page.disabled ? "" : nav.lastPage > nav.page ? nav.page + "–" + nav.lastPage : String(nav.page);
      ribbon.querySelector(".xl-page-total")!.textContent = (nav?.totalPages ?? 1).toLocaleString("en-US");
      const filter = ribbon.querySelector<HTMLButtonElement>("#filterCombo")!;
      filter.disabled = !nav?.filterLabel;
      filter.firstElementChild!.textContent = "筛选：" + (nav?.filterLabel || "全部");
    }
  }

  function setActiveTab(next: RibbonTab): void {
    if (next === "file") return opts.onFileCommand("info");
    if (next === "picture" && !picture) return;
    tab = next;
    for (const item of tabs.querySelectorAll<HTMLElement>("[data-tab]")) {
      item.classList.toggle("is-active", tab === item.dataset.tab);
      item.setAttribute("aria-pressed", String(tab === item.dataset.tab));
    }
    ribbon.replaceChildren(...RIBBON[tab].map((group) => {
      const node = el("div", "rg", el("div", "rg-items", ...group.items.map(renderItem)),
        el("div", "rg-label", group.label, el("span", "rg-launch", icon("newWindow", 9))));
      if (group.id) node.id = group.id;
      if (group.id === "g-nav") node.classList.add("xl-navgroup");
      if (group.forumOnly) node.dataset.forumOnly = "";
      return node;
    }));
    ribbon.scrollLeft = 0;
    updateRibbon();
  }

  setActiveTab("home");
  let previousTab: RibbonTab = "home";
  return {
    root: app, body, setActiveTab,
    setReading(page, paneOpen) {
      layout = page;
      prefs.paneOpen = paneOpen;
      app.classList.toggle("no-pane", !paneOpen && !page);
      updateRibbon();
    },
    setTitle(text) { title.textContent = title.title = text; },
    setFormula(address, text, value = text) {
      nameBox.value = nameBox.defaultValue = address;
      formulaText.textContent = formulaText.title = text;
      aggregate.textContent = /^[+-]?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?%?$/.test(value.trim()) ? "求和 " + value : "";
    },
    setStatusMid(text, showImport) {
      mid.replaceChildren(text);
      if (showImport) mid.append(button("", "导入工作簿", () => opts.onFileCommand("open"), "导入自己的工作簿，老板键会切到它"));
    },
    setBusy(label) {
      app.classList.toggle("is-busy", label !== null);
      body.setAttribute("aria-busy", String(label !== null));
      status.textContent = label === null ? "就绪" : label.startsWith("正在打开") ? label : "正在打开 " + (label || "…");
    },
    setMessage(msg) { renderMessage(message, msg); },
    setPicture(pic) {
      const wasOpen = !!picture;
      picture = pic;
      tabs.querySelector<HTMLElement>(".is-ctx")!.hidden = !pic;
      if (pic && !wasOpen) { previousTab = tab; setActiveTab("picture"); }
      else if (!pic && tab === "picture") setActiveTab(previousTab);
      else updateRibbon();
    },
    setSheets(names, active) {
      query.value = "";
      renderSheets(sheets, names, active, opts);
    },
    setImagesChecked(checked) { prefs.images = checked; updateRibbon(); },
    setNav(state, local) {
      nav = state;
      table = local ?? state;
      const unread = state?.unread ?? 0;
      remind.hidden = unread <= 0;
      remind.textContent = "提醒：" + unread + " 条未读";
      updateRibbon();
    },
    focusSearch() { query.focus(); query.select(); },
    getSearch() { return query.value; },
    setSearch(text) { query.value = text; }
  };
}
