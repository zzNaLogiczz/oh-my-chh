// 工作簿工作表（老板键视图）：空闲预渲染；可选格、可输入（仅内存，不回写文件）
import type { WbSheet, WorkbookModel } from "../workbook/model";
import { tableList, type ListView } from "./list-view";
import { gridTargets } from "./reading";
import type { FindTarget } from "./find-dialog";
import { renderGrid, type GridHandle, type GridHandlers } from "./grid";
import { cellAddress, workbookGrid, type GridModel } from "./grid-model";

const BLANK_SHEET: WbSheet = {
  name: "Sheet1", rowCount: 0, colCount: 0, colWidths: [], rowHeights: [],
  cells: [], merges: [], frozenRows: 0, frozenCols: 0, truncated: false
};

export interface WorkbookView {
  readonly element: HTMLElement;
  readonly list: ListView | null;
  targets(): FindTarget[];
  ensureRendered(): void;
  focus(): void;
  goto(address: string): boolean;
  refreshLayout(): void;
  destroy(): void;
}

/** 在选中格上叠一个输入框：Enter 写入格子显示，Esc 放弃 */
function startCellEditor(gridHost: HTMLElement, initial: string, grid: GridHandle): void {
  const target = gridHost.querySelector<HTMLElement>("td.xl-sel");
  if (!target) return;
  const editor = document.createElement("input");
  editor.className = "xl-cell-editor";
  editor.value = initial;
  const box = target.getBoundingClientRect();
  const hostBox = gridHost.getBoundingClientRect();
  const scale = gridHost.offsetWidth ? hostBox.width / gridHost.offsetWidth : 1;
  editor.style.left = `${(box.left - hostBox.left) / scale + gridHost.scrollLeft}px`;
  editor.style.top = `${(box.top - hostBox.top) / scale + gridHost.scrollTop}px`;
  editor.style.width = `${Math.max(box.width / scale, 80)}px`;
  editor.style.height = `${box.height / scale || 20}px`;
  gridHost.style.position = "relative";
  gridHost.append(editor);
  editor.focus();
  // Chrome 移除带焦点的编辑框时会同步触发 blur：只结束一次，Esc 不能被随后的 blur 改成提交。
  let done = false;
  const finish = (commit: boolean) => {
    if (done) return;
    done = true;
    if (commit) grid.setCellText(Number(target.dataset.r), Number(target.dataset.c), editor.value);
    editor.remove();
    gridHost.focus({ preventScroll: true });
  };
  editor.addEventListener("keydown", (event) => {
    event.stopPropagation();
    if (event.key === "Enter") finish(true);
    if (event.key === "Escape") finish(false);
  });
  editor.addEventListener("blur", () => finish(true));
}

export function createWorkbookView(
  workbook: WorkbookModel | null, sheetIndex: number, onFormula: (address: string, text: string, value: string) => void,
  onContextMenu?: GridHandlers["onContextMenu"], table?: GridModel, onChange?: () => void
): WorkbookView {
  const element = document.createElement("div");
  element.className = table ? "xl-view xl-table-sheet" : "xl-view xl-workbook";
  let grid: GridHandle | null = null;
  const sheet = workbook?.sheets[sheetIndex] ?? BLANK_SHEET;
  const gridHost = document.createElement("div");
  const list = table ? tableList(table, () => {
    grid?.destroy();
    mount(list!.model);
    gridHost.focus({ preventScroll: true });
    onChange?.();
  }) : null;

  function mount(model: GridModel) {
    grid = renderGrid(gridHost, model, {
      onContextMenu,
      onHeaderFilter: (c, anchor) => list?.header(element.closest<HTMLElement>(".xl-app") ?? element, c, anchor),
      onSelect(r, c, cell) {
        if (list) list.column = c;
        onFormula(cellAddress(r, c), cell?.formula ?? cell?.text ?? "", cell?.text ?? "");
      },
      onActivate: () => undefined,
      onNearEnd: () => undefined
    });
    grid.select(0, 0);
  }

  return {
    element,
    list,
    targets: () => gridTargets(element, (address) => grid?.goto(address)),
    ensureRendered() {
      if (grid) return;
      element.append(gridHost);
      mount(list?.model ?? workbookGrid(sheet, workbook?.styles ?? []));
      if (list) return;
      // 直接键入可打字字符或 F2 进入编辑，看起来像在填表
      gridHost.addEventListener("keydown", (event) => {
        if (!grid || event.ctrlKey || event.metaKey || event.altKey) return;
        if (event.key === "F2") { event.preventDefault(); startCellEditor(gridHost, gridHost.querySelector("td.xl-sel")?.textContent ?? "", grid); return; }
        if (event.key.length === 1 && !event.isComposing) { event.preventDefault(); startCellEditor(gridHost, event.key, grid); }
      });
    },
    goto: (address) => grid?.goto(address) ?? false,
    refreshLayout: () => grid?.refreshLayout(),
    destroy() { grid?.destroy(); element.remove(); },
    focus: () => element.querySelector<HTMLElement>(".xl-grid")?.focus({ preventScroll: true })
  };
}
