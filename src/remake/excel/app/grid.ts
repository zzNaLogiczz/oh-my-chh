// Excel 网格渲染：表格 + 行列头 + 选框 + 合并 + 冻结；单元格文本一律 textContent
import { icon } from "./icons";
import { MAX_COLS, MAX_ROWS, type CellStyle } from "../workbook/model";
import { columnLabel, fitFlexColumn, ROW_HEADER_PX, type GridCell, type GridModel, type GridRow } from "./grid-model";
import { scrollToReveal } from "./scroll";

export interface GridHandlers {
  onSelect(r: number, c: number, cell: GridCell | null): void;
  /** cell：被激活的格子；它自带 url 时优先于行的 url */
  onActivate(row: GridRow, cell: GridCell | null, event?: MouseEvent): void;
  onNearEnd(): void;
  onReadAhead?(): void;
  onHoverRow?(row: GridRow): void;
  onToggleGroup?(index: number, collapsed: boolean): void;
  onHeaderFilter?(column: number, button: HTMLButtonElement): void;
  onContextMenu?(event: MouseEvent, row: GridRow | undefined, cell: GridCell | null): void;
}
export interface GridHandle {
  appendRows(rows: GridRow[]): void;
  rearm(): void;
  select(r: number, c: number): void;
  goto(address: string): boolean;
  refreshLayout(): void;
  setCellText(r: number, c: number, text: string): void;
  destroy(): void;
}

const MIN_COLUMNS = 26;
const GUTTER = 22;
const EXTRA_ROWS = 12;
const DEFAULT_COL_PX = 72;
const DEFAULT_ROW_PX = 20;
const NEAR_END_PX = 300;

export function applyCellStyle(el: HTMLElement, style: CellStyle | undefined): void {
  if (!style) return;
  const s = el.style;
  if (style.fontFamily) s.fontFamily = `"${style.fontFamily}", var(--cell-font)`;
  if (style.fontSize) s.fontSize = `${style.fontSize}pt`;
  if (style.bold) s.fontWeight = "700";
  if (style.italic) s.fontStyle = "italic";
  const decoration = [style.underline ? "underline" : "", style.strike ? "line-through" : ""].filter(Boolean).join(" ");
  if (decoration) s.textDecoration = decoration;
  if (style.color) s.color = style.color;
  if (style.fill) s.backgroundColor = style.fill;
  if (style.hAlign) s.textAlign = style.hAlign;
  if (style.vAlign) s.verticalAlign = style.vAlign;
  if (style.wrap) { s.whiteSpace = "pre-wrap"; s.overflowWrap = "anywhere"; }
  if (style.borderTop) s.borderTop = style.borderTop;
  if (style.borderRight) s.borderRight = style.borderRight;
  if (style.borderBottom) s.borderBottom = style.borderBottom;
  if (style.borderLeft) s.borderLeft = style.borderLeft;
}

/** 合并区域：主格记录跨度，被覆盖的格子不渲染 */
function mergeIndex(model: GridModel) {
  const masters = new Map<string, { rowSpan: number; colSpan: number }>();
  const covered = new Map<string, string>();
  for (const m of model.merges) {
    masters.set(`${m.r1}:${m.c1}`, { rowSpan: m.r2 - m.r1 + 1, colSpan: m.c2 - m.c1 + 1 });
    for (let r = m.r1; r <= m.r2; r += 1) {
      for (let c = m.c1; c <= m.c2; c += 1) if (r !== m.r1 || c !== m.c1) covered.set(`${r}:${c}`, `${m.r1}:${m.c1}`);
    }
  }
  return { masters, covered };
}

export function renderGrid(host: HTMLElement, model: GridModel, handlers: GridHandlers): GridHandle {
  const rows = [...model.rows];
  const { masters, covered } = mergeIndex(model);
  const groups = model.outline?.groups.map((group) => ({ ...group })) ?? [];
  const gutter = groups.length ? GUTTER : 0;
  const widths = model.columns.map((column) => column.width);
  const offsets: number[] = [];
  let zoom = 1;
  let frozenCols = 0, frozenRows = 0;
  let stickyTop = DEFAULT_ROW_PX;
  let selected: HTMLTableCellElement | null = null;
  let nearEndArmed = true;
  let readAheadArmed = true;
  let previousTop = 0;

  host.classList.add("xl-grid");
  host.tabIndex = 0;
  const table = document.createElement("table");
  table.className = "xl-table";
  const colgroup = document.createElement("colgroup");
  table.append(colgroup);
  const head = table.createTHead().insertRow();
  const body = table.createTBody();
  host.replaceChildren(table);

  function addHeader(width: number, className: string): HTMLTableCellElement {
    const col = document.createElement("col");
    col.style.width = `${width}px`;
    colgroup.append(col);
    const th = document.createElement("th");
    th.className = className;
    head.append(th);
    return th;
  }

  if (gutter) {
    const levels = addHeader(gutter, "xl-outline");
    for (const level of [1, 2]) {
      const button = document.createElement("button");
      button.textContent = String(level);
      button.title = level === 1 ? "折叠全部" : "展开全部";
      button.onclick = () => toggleGroups(level === 1);
      levels.append(button);
    }
  }
  addHeader(ROW_HEADER_PX, "xl-corner").style.left = `${gutter}px`;
  const lead = head.cells.length;

  function hidden(r: number): boolean {
    return rows[r]?.height === 0 || groups.some((group) => group.collapsed && r >= group.start && r <= group.end);
  }

  function toggleGroups(collapsed: boolean, index?: number): void {
    groups.forEach((group, i) => {
      if ((index !== undefined && i !== index) || group.collapsed === collapsed) return;
      group.collapsed = collapsed;
      for (let r = group.start; r <= group.end; r++) body.rows[r].hidden = hidden(r);
      const button = body.rows[group.end + 1].querySelector<HTMLButtonElement>(".xl-group-toggle")!;
      labelToggle(button, collapsed);
      handlers.onToggleGroup?.(i, collapsed);
    });
    refreshLayout();
    if (selected?.parentElement?.hidden) select(Number(selected.dataset.r), Number(selected.dataset.c));
  }

  function labelToggle(button: HTMLButtonElement, collapsed: boolean): void {
    button.textContent = collapsed ? "+" : "−";
    button.title = collapsed ? "展开（显示明细数据）" : "折叠（隐藏明细数据）";
    button.setAttribute("aria-expanded", String(!collapsed));
  }

  function addOutline(tr: HTMLTableRowElement, r: number): void {
    const th = document.createElement("th");
    th.className = "xl-outline";
    if (groups.some((g) => r >= g.start && r <= g.end)) th.classList.add("xl-group-line");
    const index = groups.findIndex((g) => r === g.end + 1);
    if (index >= 0) {
      const button = document.createElement("button");
      button.className = "xl-group-toggle";
      labelToggle(button, groups[index].collapsed);
      button.onclick = () => toggleGroups(!groups[index].collapsed, index);
      th.append(button);
    }
    tr.append(th);
  }

  function addFilter(td: HTMLTableCellElement, cell: GridCell, c: number): void {
    const filter = cell.filter!;
    td.classList.add("xl-filter-head");
    const button = document.createElement("button");
    button.className = filter.active ? "xl-filter is-active" : "xl-filter";
    button.title = `${cell.text}：${filter.active ? "已筛选" : "全部显示"}`;
    button.append(icon(filter.active ? "filter" : filter.sort === "desc" ? "sortDesc" : filter.sort ? "sortAsc" : "caret", 11));
    button.onclick = () => handlers.onHeaderFilter?.(c, button);
    td.append(button);
  }

  // 浏览器按真实字体决定文字宽度，只把上限设到下一处有内容的格子。空格仍能单独选中。
  function overflow(td: HTMLTableCellElement, r: number, c: number, cell: GridCell): void {
    const style = cell.style;
    if (!cell.text || cell.filter || style?.wrap || style?.hAlign === "right" || style?.hAlign === "center" ||
        td.colSpan > 1 || td.rowSpan > 1) return;
    let end = c + 1;
    while (end < widths.length && end !== frozenCols) {
      const next = rows[r].cells[end];
      if (next?.text || next?.formula || next?.filter || masters.has(`${r}:${end}`) || covered.has(`${r}:${end}`)) break;
      end++;
    }
    if (end === c + 1) {
      if (td.classList.contains("xl-overflow")) {
        td.classList.remove("xl-overflow");
        td.textContent = cell.text;
      }
      return;
    }
    td.classList.add("xl-overflow");
    const span = td.querySelector("span") ?? document.createElement("span");
    if (!span.parentNode) {
      span.textContent = cell.text;
      td.replaceChildren(span);
    }
    span.style.maxWidth = `${Math.max(0, offsets[end] - offsets[c] - 7)}px`;
  }

  function addCells(tr: HTMLTableRowElement, r: number, start: number): void {
    for (let c = start; c < widths.length; c++) {
      const key = `${r}:${c}`;
      if (covered.has(key)) continue;
      const td = tr.insertCell();
      td.dataset.r = String(r);
      td.dataset.c = String(c);
      const span = masters.get(key);
      if (span) { td.rowSpan = span.rowSpan; td.colSpan = span.colSpan; }
      if (c < model.frozenCols) freezeColumn(td, c);
      const cell = rows[r]?.cells[c];
      if (!cell) continue;
      td.textContent = cell.text;
      applyCellStyle(td, cell.style);
      if (cell.comment) td.classList.add("xl-has-comment");
      if (cell.newMark) td.classList.add("xl-new-mark");
      if (cell.url || cell.action) td.classList.add("xl-link");
      if (cell.tip) td.title = cell.tip;
      if (cell.bar !== undefined) {
        const p = Math.round(Math.max(0, Math.min(1, cell.bar)) * 100);
        td.style.backgroundImage = `linear-gradient(90deg, #9dc3e6, #eaf3fb ${p}%, transparent ${p}%)`;
      }
      if (cell.filter) addFilter(td, cell, c);
      overflow(td, r, c, cell);
    }
  }

  function buildRow(r: number): HTMLTableRowElement {
    const tr = document.createElement("tr");
    tr.hidden = hidden(r);
    tr.style.height = `${rows[r]?.height ?? DEFAULT_ROW_PX}px`;
    if (gutter) addOutline(tr, r);
    const label = document.createElement("th");
    label.className = "xl-rowhead";
    label.textContent = String(r + 1);
    label.style.left = `${gutter}px`;
    tr.append(label);
    addCells(tr, r, 0);
    return tr;
  }

  function freezeColumn(cell: HTMLTableCellElement, c: number): void {
    cell.classList.toggle("xl-frozen-col", c < frozenCols);
    cell.style.left = c < frozenCols ? `${offsets[c]}px` : "";
  }

  function freezeRows(): void {
    const heights = rows.slice(0, model.frozenRows).map((row, r) =>
      hidden(r) ? 0 : body.rows[r].offsetHeight || row.height || DEFAULT_ROW_PX);
    stickyTop = DEFAULT_ROW_PX;
    heights.forEach((height, r) => {
      for (const cell of body.rows[r].cells) {
        cell.classList.toggle("xl-frozen-row", r < frozenRows);
        cell.style.top = r < frozenRows ? `${stickyTop}px` : "";
      }
      if (r < frozenRows) stickyTop += height;
    });
  }

  function fillRows(count: number): void {
    const fragment = document.createDocumentFragment();
    for (let r = body.rows.length; r < count; r++) fragment.append(buildRow(r));
    body.append(fragment);
  }

  function refreshLayout(minColumns = 0): void {
    zoom = parseFloat(getComputedStyle(table).getPropertyValue("--z")) || 1;
    const freeze = !host.closest(".no-freeze");
    const previousFrozenCols = frozenCols;
    frozenCols = freeze ? Math.min(model.frozenCols, widths.length) : 0;
    frozenRows = freeze ? model.frozenRows : 0;
    const available = (host.clientWidth || window.innerWidth) / zoom;
    const flex = model.flexColumn;
    const oldFlex = flex === undefined ? undefined : widths[flex];
    if (flex !== undefined) widths[flex] = fitFlexColumn(model.columns, flex, available - gutter);

    const previous = head.cells.length - lead;
    let width = ROW_HEADER_PX + gutter;
    for (let c = 0; c < widths.length || c < Math.max(MIN_COLUMNS, minColumns) || width < available + 2 * DEFAULT_COL_PX; c++) {
      widths[c] ??= DEFAULT_COL_PX;
      offsets[c] = width;
      width += widths[c];
      if (c >= previous) {
        const th = addHeader(widths[c], "xl-colhead");
        th.dataset.c = String(c);
        th.textContent = columnLabel(c);
        if (c < model.frozenCols) freezeColumn(th, c);
      }
    }
    offsets[widths.length] = width;
    table.style.width = `${width}px`;
    if (flex !== undefined) (colgroup.children[lead + flex] as HTMLElement).style.width = `${widths[flex]}px`;

    // 隐藏表预渲染后只补宽屏缺的格子，切表时不丢已有选区、编辑状态和滚动位置。
    if (widths.length !== previous || frozenCols !== previousFrozenCols || (flex !== undefined && oldFlex !== widths[flex])) {
      for (const tr of body.rows) {
        const r = tr.sectionRowIndex;
        if (previous < widths.length) addCells(tr, r, previous);
        for (const td of tr.cells) {
          if (td.dataset.c === undefined) continue;
          const c = Number(td.dataset.c);
          const cell = rows[r]?.cells[c];
          if (cell) overflow(td, r, c, cell);
          if (c < model.frozenCols) freezeColumn(td, c);
        }
      }
      for (let c = 0; c < Math.min(model.frozenCols, widths.length); c++) freezeColumn(head.cells[lead + c], c);
    }
    const dataHeight = rows.reduce((n, row, r) => n + (hidden(r) ? 0 : row.height ?? DEFAULT_ROW_PX), DEFAULT_ROW_PX);
    const missing = Math.ceil(((host.clientHeight || window.innerHeight) / zoom - dataHeight) / DEFAULT_ROW_PX);
    fillRows(Math.max(rows.length, Math.min(MAX_ROWS, rows.length + Math.max(0, missing) + EXTRA_ROWS)));
    freezeRows();
  }

  refreshLayout();
  const observer = typeof ResizeObserver === "function" ? new ResizeObserver(() => refreshLayout()) : null;
  observer?.observe(host);

  function reveal(el: HTMLElement, r: number, c: number): void {
    const box = host.getBoundingClientRect();
    const rect = el.getBoundingClientRect();
    if (c >= frozenCols) {
      host.scrollLeft = scrollToReveal(rect.left - box.left + host.scrollLeft, rect.width, host.scrollLeft,
        host.clientWidth, offsets[frozenCols] * zoom);
    }
    if (r >= frozenRows) {
      host.scrollTop = scrollToReveal(rect.top - box.top + host.scrollTop, rect.height, host.scrollTop, host.clientHeight, stickyTop * zoom);
    }
  }

  function select(r: number, c: number, direction = 1): boolean {
    while (r >= 0 && hidden(r)) r += direction;
    if (r < 0 || c < 0 || c >= Math.max(widths.length, MAX_COLS) || r >= Math.max(rows.length, MAX_ROWS)) return false;
    if (c >= widths.length) refreshLayout(c + 1);
    if (r >= body.rows.length) fillRows(Math.min(MAX_ROWS, r + EXTRA_ROWS));
    const master = covered.get(`${r}:${c}`);
    const [mr, mc] = master ? master.split(":").map(Number) : [r, c];
    const el = body.rows[mr]?.querySelector<HTMLTableCellElement>(`td[data-c="${mc}"]`);
    if (!el) return false;
    selected?.classList.remove("xl-sel");
    selected?.parentElement?.querySelector(".xl-rowhead")?.classList.remove("xl-head-active");
    head.querySelectorAll(".xl-head-active").forEach((th) => th.classList.remove("xl-head-active"));
    selected = el;
    el.classList.add("xl-sel");
    for (let i = 0; i < el.colSpan; i++) head.cells[lead + mc + i].classList.add("xl-head-active");
    el.parentElement?.querySelector(".xl-rowhead")?.classList.add("xl-head-active");
    reveal(el, mr, mc);
    handlers.onSelect(mr, mc, rows[mr]?.cells[mc] ?? null);
    return true;
  }

  function activateSelected(): boolean {
    if (!selected) return false;
    const row = rows[Number(selected.dataset.r)];
    const cell = row?.cells[Number(selected.dataset.c)] ?? null;
    if (!row || !(row.url || row.key || cell?.url || cell?.action)) return false;
    handlers.onActivate(row, cell);
    return true;
  }

  const target = (event: MouseEvent) => (event.target as HTMLElement).closest?.<HTMLElement>("td[data-r]");
  const onClick = (event: MouseEvent) => {
    const td = target(event);
    if (!td || (event.target as HTMLElement).closest("button")) return;
    const r = Number(td.dataset.r), c = Number(td.dataset.c);
    if (event.type === "mousedown") {
      if (event.button === 1 && (rows[r]?.url || td.classList.contains("xl-link"))) event.preventDefault();
      return;
    }
    if (event.type === "auxclick" && event.button !== 1) return;
    select(r, c);
    const row = rows[r];
    const cell = row?.cells[c];
    // 蓝色链接单击即打开；双击产生的第二次 click 和 dblclick 不重复导航。
    const link = cell?.url || cell?.action;
    const modified = event.ctrlKey || event.metaKey || event.button === 1;
    if ((link || (modified && row?.url)) && ((event.type === "click" && event.detail <= 1) || event.type === "auxclick")) {
      event.preventDefault();
      handlers.onActivate(row, cell ?? null, event);
    }
    if (event.type === "dblclick" && (!link || !event.detail)) activateSelected();
    if (event.type === "contextmenu" && handlers.onContextMenu) {
      event.preventDefault();
      handlers.onContextMenu(event, rows[r], rows[r]?.cells[c] ?? null);
    }
  };
  let hoverTimer = 0;
  let hoverRow = -1;
  function cancelHover(): void {
    window.clearTimeout(hoverTimer);
    hoverRow = -1;
  }
  function onMove(event: MouseEvent): void {
    const r = Number(target(event)?.dataset.r ?? -1);
    if (r === hoverRow) return;
    cancelHover();
    hoverRow = r;
    if (rows[r]) hoverTimer = window.setTimeout(() => handlers.onHoverRow?.(rows[r]), 350);
  }

  const moves: Record<string, [number, number]> = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
  function onKeyDown(event: KeyboardEvent): void {
    if (event.isComposing || event.target !== host) return;
    if (event.ctrlKey || event.metaKey) {
      if (event.key !== "Home") return;
      event.preventDefault();
      host.scrollTop = host.scrollLeft = 0;
      select(0, 0);
      return;
    }
    if (!selected) return;
    let move = moves[event.key];
    if (event.key === "Enter") {
      event.preventDefault();
      if (!event.shiftKey && activateSelected()) return;
      move = event.shiftKey ? moves.ArrowUp : moves.ArrowDown;
    }
    if (event.key === "Tab") move = event.shiftKey ? moves.ArrowLeft : moves.ArrowRight;
    if (event.key === "PageDown" || event.key === "PageUp") {
      const page = Math.max(1, Math.floor((host.clientHeight / zoom - stickyTop) / DEFAULT_ROW_PX));
      move = [event.key === "PageDown" ? page : -page, 0];
    }
    if (!move) return;
    event.preventDefault();
    const r = Number(selected.dataset.r), c = Number(selected.dataset.c);
    const dr = move[0] === 1 ? selected.rowSpan : move[0];
    const dc = move[1] === 1 ? selected.colSpan : move[1];
    select(Math.max(0, r + dr), Math.max(0, c + dc), dr < 0 ? -1 : 1);
  }

  function onScroll(): void {
    cancelHover();
    // 列表的横向滚动和向上翻阅不应触发连续加载。
    const top = host.scrollTop;
    const advancing = top > previousTop;
    previousTop = top;
    if (handlers.onReadAhead && host.clientHeight && !advancing) return;
    const remaining = host.scrollHeight - top - host.clientHeight;
    const blankRows = body.rows.length - rows.length;
    if (remaining < 3 * DEFAULT_ROW_PX * zoom && body.rows.length < MAX_ROWS) {
      fillRows(Math.min(MAX_ROWS, body.rows.length + EXTRA_ROWS));
    }
    // 补齐视口的空行不计入阅读进度。已经到追加阈值时直接导航。
    const dataRemaining = remaining - blankRows * DEFAULT_ROW_PX * zoom;
    const threshold = handlers.onReadAhead ? 3 * DEFAULT_ROW_PX * zoom : NEAR_END_PX;
    if (readAheadArmed && top > 0 && dataRemaining >= threshold &&
        host.scrollTop + host.clientHeight >= .7 * (host.scrollHeight - blankRows * DEFAULT_ROW_PX * zoom)) {
      readAheadArmed = false;
      handlers.onReadAhead?.();
    }
    if (nearEndArmed && dataRemaining < threshold) {
      nearEndArmed = false;
      handlers.onNearEnd();
    }
  }

  host.addEventListener("mousedown", onClick);
  host.addEventListener("click", onClick);
  host.addEventListener("auxclick", onClick);
  host.addEventListener("dblclick", onClick);
  host.addEventListener("contextmenu", onClick);
  if (handlers.onHoverRow) host.addEventListener("mousemove", onMove);
  host.addEventListener("mouseleave", cancelHover);
  host.addEventListener("keydown", onKeyDown);
  host.addEventListener("scroll", onScroll);

  return {
    rearm() { nearEndArmed = true; },
    appendRows(next) {
      const start = rows.length;
      rows.push(...next);
      for (let r = start; r < rows.length && r < body.rows.length; r++) body.rows[r].replaceWith(buildRow(r));
      refreshLayout();
      if (selected && !body.contains(selected)) select(Number(selected.dataset.r), Number(selected.dataset.c));
      nearEndArmed = true;
    },
    select,
    goto(address) {
      const match = /^\$?([A-Z]+)\$?([1-9]\d*)$/.exec(address.trim().toUpperCase());
      if (!match) return false;
      const column = [...match[1]].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
      return select(Number(match[2]) - 1, column - 1);
    },
    refreshLayout,
    setCellText(r, c, text) {
      if (!body.rows[r] || c < 0 || c >= widths.length) return;
      while (rows.length <= r) rows.push({ cells: [] });
      rows[r].cells[c] = { ...rows[r].cells[c], text, formula: undefined };
      body.rows[r].replaceWith(buildRow(r));
      if (r < model.frozenRows) freezeRows();
      if (selected && !body.contains(selected)) select(r, Number(selected.dataset.c));
    },
    destroy() {
      cancelHover();
      host.removeEventListener("mousedown", onClick);
      host.removeEventListener("click", onClick);
      host.removeEventListener("auxclick", onClick);
      host.removeEventListener("dblclick", onClick);
      host.removeEventListener("contextmenu", onClick);
      host.removeEventListener("mousemove", onMove);
      host.removeEventListener("mouseleave", cancelHover);
      host.removeEventListener("keydown", onKeyDown);
      host.removeEventListener("scroll", onScroll);
      observer?.disconnect();
      host.textContent = "";
    }
  };
}
