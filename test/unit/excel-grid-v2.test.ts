import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { renderGrid, type GridHandlers } from "../../src/remake/excel/app/grid";
import { workbookGrid, type GridModel } from "../../src/remake/excel/app/grid-model";

function mount(model: Partial<GridModel> = {}, handlers: Partial<GridHandlers> = {}, width = 800, height = 400) {
  const host = document.createElement("div");
  document.body.append(host);
  Object.defineProperties(host, { clientWidth: { value: width, writable: true }, clientHeight: { value: height, writable: true } });
  const events = { onSelect: vi.fn(), onActivate: vi.fn(), onNearEnd: vi.fn(), ...handlers };
  const grid = renderGrid(host, {
    columns: [50, 70, 100].map((width) => ({ width })), rows: [], merges: [], frozenRows: 0, frozenCols: 0, ...model
  }, events);
  const table = host.querySelector("table")!;
  const cell = (r: number, c: number) => table.querySelector<HTMLTableCellElement>(`td[data-r="${r}"][data-c="${c}"]`)!;
  const key = (key: string, init: KeyboardEventInit = {}) => host.dispatchEvent(new KeyboardEvent("keydown", { key, ...init }));
  return { grid, host, table, cell, key, events };
}

afterEach(() => {
  document.body.replaceChildren();
  vi.useRealTimers();
});

describe("Excel grid layout and events", () => {
  it("lets workbook text spill only as far as the next occupied cell and updates the limit after an edit", () => {
    const model = workbookGrid({
      name: "汇总", colCount: 3, rowCount: 1, colWidths: [50, 70, 100], rowHeights: [20],
      cells: [{ r: 0, c: 0, text: "区域销售跟踪".repeat(5) }, { r: 0, c: 2, text: "备注" }],
      merges: [], frozenRows: 0, frozenCols: 0, truncated: false
    }, []);
    const { grid, cell, events } = mount(model);
    expect(cell(0, 0).querySelector("span")?.style.maxWidth).toBe("113px");
    expect(cell(0, 2).textContent).toBe("备注");
    grid.select(0, 1);
    grid.setCellText(0, 1, "已填");
    expect(cell(0, 0).querySelector("span")).toBeNull();
    expect(cell(0, 1).classList.contains("xl-sel")).toBe(true);
    expect(events.onSelect).toHaveBeenLastCalledWith(0, 1, expect.objectContaining({ text: "已填" }));
    grid.setCellText(0, 1, "");
    expect(cell(0, 0).querySelector("span")?.style.maxWidth).toBe("113px");
  });

  it("keeps selected overflowing cells and their headers sticky and stops spill at the frozen boundary", () => {
    const style = document.createElement("style");
    style.textContent = readFileSync("src/remake/excel/app/grid.css", "utf8");
    document.body.append(style);
    const { grid, table, cell, host } = mount({
      frozenRows: 2, frozenCols: 2, rows: [
        { height: 30, cells: [{ text: "跨两列".repeat(10) }] }, { cells: [undefined, { text: "冻结列".repeat(10) }] }
      ]
    });
    grid.select(0, 0);
    expect(getComputedStyle(table).tableLayout).toBe("fixed");
    expect(cell(0, 0).querySelector("span")?.style.maxWidth).toBe("113px");
    expect(cell(1, 1).querySelector("span")).toBeNull();
    expect(cell(1, 1).style.top).toBe("50px");
    expect(cell(1, 1).style.left).toBe("90px");
    expect(table.tHead!.rows[0].cells[2].style.left).toBe("90px");
    for (const el of [cell(0, 0), cell(1, 2), cell(2, 0), table.tHead!.rows[0].cells[2]]) {
      expect(getComputedStyle(el).position).toBe("sticky");
    }
    host.classList.add("no-freeze");
    grid.refreshLayout();
    expect(getComputedStyle(cell(0, 0)).position).not.toBe("sticky");
    expect(cell(1, 1).style.left).toBe("");
    expect(cell(1, 1).querySelector("span")).not.toBeNull();
    host.classList.remove("no-freeze");
    grid.refreshLayout();
    expect(cell(1, 1).querySelector("span")).toBeNull();
  });

  it("extends the headers on resize, zoom and scroll without replacing the selection", () => {
    const { grid, table, host, cell } = mount({ flexColumn: 0, columns: [{ width: 600 }, { width: 120 }] }, {}, 500);
    grid.select(0, 0);
    const selected = cell(0, 0);
    expect(table.querySelectorAll("col")[1].style.width).toBe("338px");
    Object.assign(host, { clientWidth: 3000, clientHeight: 1600 });
    table.style.setProperty("--z", "0.8");
    grid.refreshLayout();
    expect(table.querySelectorAll("col")[1].style.width).toBe("600px");
    expect(table.querySelector('.xl-colhead[data-c="27"]')?.textContent).toBe("AB");
    const width = [...table.querySelectorAll("col")].reduce((w, col) => w + parseFloat(col.style.width), 0);
    expect(table.style.width).toBe(`${width}px`);
    expect(width * 0.8).toBeGreaterThan(host.clientWidth);
    const count = table.tBodies[0].rows.length;
    expect(count * 20 * 0.8).toBeGreaterThan(host.clientHeight);
    host.dispatchEvent(new Event("scroll"));
    expect(table.tBodies[0].rows.length).toBeGreaterThan(count);
    expect(table.querySelector(".xl-sel")).toBe(selected);
  });

  it("navigates by reference and keyboard across merges and collapsed groups", () => {
    const onToggleGroup = vi.fn();
    const { grid, table, key, cell } = mount({
      rows: [{ cells: [] }, { cells: [] }, { cells: [] }, { cells: [{ text: "汇总" }] }],
      merges: [{ r1: 0, r2: 0, c1: 0, c2: 1 }], outline: { groups: [{ start: 1, end: 2, collapsed: true }] }
    }, { onToggleGroup });
    expect(grid.goto("$b$1")).toBe(true);
    expect(cell(0, 0).classList.contains("xl-sel")).toBe(true);
    key("Tab");
    key("Enter");
    expect(cell(3, 2).classList.contains("xl-sel")).toBe(true);
    key("PageDown");
    expect(cell(22, 2).classList.contains("xl-sel")).toBe(true);
    key("PageUp");
    table.querySelector<HTMLButtonElement>(".xl-group-toggle")!.click();
    expect(onToggleGroup).toHaveBeenCalledWith(0, false);
    key("ArrowUp");
    expect(cell(2, 2).classList.contains("xl-sel")).toBe(true);
    expect(grid.goto("AA31")).toBe(true);
    expect(grid.goto("A1001")).toBe(false);
    expect(grid.goto("CW1")).toBe(false);
    expect(grid.goto("A0")).toBe(false);
    expect(cell(30, 26).classList.contains("xl-sel")).toBe(true);
    key("Home", { ctrlKey: true });
    expect(cell(0, 0).classList.contains("xl-sel")).toBe(true);
  });

  it("renders indicators, data bars and a filter button, and calls hover and pagination handlers only when armed", () => {
    vi.useFakeTimers();
    const onHeaderFilter = vi.fn(), onHoverRow = vi.fn(), onContextMenu = vi.fn();
    const row = { cells: [{ text: "标题", newMark: true, tip: "新回复" }, { text: "42", bar: 0.4, comment: true }] };
    const { host, grid, cell, events } = mount({ rows: [{ cells: [{ text: "类型", filter: { active: true } }] }, row] },
      { onHeaderFilter, onHoverRow, onContextMenu });
    const button = cell(0, 0).querySelector("button")!;
    button.click();
    expect(onHeaderFilter).toHaveBeenCalledWith(0, button);
    expect(cell(1, 0).classList.contains("xl-new-mark")).toBe(true);
    expect(cell(1, 0).title).toBe("新回复");
    expect(cell(1, 1).classList.contains("xl-has-comment")).toBe(true);
    expect(cell(1, 1).style.backgroundImage).toContain("40%");
    cell(1, 0).dispatchEvent(new MouseEvent("mousemove", { bubbles: true }));
    vi.advanceTimersByTime(349);
    expect(onHoverRow).not.toHaveBeenCalled();
    cell(1, 1).dispatchEvent(new MouseEvent("mousemove", { bubbles: true }));
    vi.advanceTimersByTime(1);
    expect(onHoverRow).toHaveBeenCalledWith(row);
    cell(1, 1).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
    expect(onContextMenu).toHaveBeenCalledWith(expect.any(MouseEvent), row, row.cells[1]);
    for (let i = 0; i < 2; i++) host.dispatchEvent(new Event("scroll"));
    expect(events.onNearEnd).toHaveBeenCalledTimes(1);
    grid.appendRows([row]);
    host.dispatchEvent(new Event("scroll"));
    expect(events.onNearEnd).toHaveBeenCalledTimes(2);
    cell(2, 0).dispatchEvent(new MouseEvent("mousemove", { bubbles: true }));
    grid.destroy();
    vi.advanceTimersByTime(350);
    expect(onHoverRow).toHaveBeenCalledTimes(1);
  });
});
