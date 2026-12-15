import { describe, expect, it, vi } from "vitest";
import {
  cellAddress, columnLabel, forumIndexGrid, searchGrid, threadDetailGrid, threadListGrid, workbookGrid
} from "../../src/remake/excel/app/grid-model";
import { renderGrid } from "../../src/remake/excel/app/grid";
import { renderShell } from "../../src/remake/excel/app/shell";
import { parsePage } from "../../src/remake/excel/parse";
import type { ForumIndexPage, SearchPage, ThreadDetailPage, ThreadListPage } from "../../src/remake/excel/model";
import type { WbSheet } from "../../src/remake/excel/workbook/model";
import { loadExcelFixture } from "./helpers/excel-fixtures";

const forumIndex = parsePage(loadExcelFixture("forum-index"), "https://www.chiphell.com/forum.php") as ForumIndexPage;
const threadList = parsePage(loadExcelFixture("thread-list"), "https://www.chiphell.com/forum-283-1.html") as ThreadListPage;
const detail = parsePage(loadExcelFixture("thread-2904948"), "https://www.chiphell.com/thread-2904948-1-1.html") as ThreadDetailPage;
const search = parsePage(loadExcelFixture("search"), "https://www.chiphell.com/search.php?mod=forum&searchid=2604&kw=5090") as SearchPage;

const texts = (row: { cells: ({ text: string } | undefined)[] }) => row.cells.map((cell) => cell?.text ?? "");

describe("cell addressing", () => {
  it("labels columns like Excel", () => {
    expect([0, 25, 26, 27].map(columnLabel)).toEqual(["A", "Z", "AA", "AB"]);
    expect(cellAddress(1, 2)).toBe("C2");
  });
});

describe("forum grids", () => {
  it("lays out quick access followed by green category headers and formatted counts", () => {
    const grid = forumIndexGrid(forumIndex);
    expect(grid.columns).toHaveLength(15);
    expect(grid.rows[0].cells[0]?.text).toBe("快速访问");
    expect(texts(grid.rows[8])).toEqual(["我收藏的版块", "今日", "主题", "帖子", "最后发表"]);
    expect(grid.rows[8].cells.every((cell) => cell?.style?.fill === "#dce9e1")).toBe(true);
    expect(grid.rows[9].url).toBe("https://www.chiphell.com/forum-312-1.html");
    expect(grid.rows[9].cells[1]).toMatchObject({ text: "3,963", style: { hAlign: "right" } });
    expect(grid.rows[9].cells[4]).toMatchObject({ text: "2026-10-21 17:19", tip: "sagittarius11" });
    expect(grid.frozenRows).toBe(0);
    expect(grid.merges).toEqual([]);
  });

  it("groups the pinned threads under the first-row headers", () => {
    const grid = threadListGrid(threadList);
    expect(texts(grid.rows[0])).toEqual(["分类", "标题", "作者", "发表", "回复", "查看", "最后回复", "最后发表"]);
    expect(grid.frozenRows).toBe(1);
    expect(grid.outline?.groups).toEqual([{ start: 1, end: 6, collapsed: true }]);
    expect(grid.rows[7].cells[1]?.text).toBe("置顶主题（6 条）");
    expect(grid.rows.slice(1, 7).map((row) => row.key)).toEqual(threadList.threads.filter((t) => t.pinned).map((t) => t.tid));
    const normal = grid.rows.find((row) => row.key === "2260366")!;
    expect(normal.cells[0]?.style?.fill).toBeUndefined();
    expect(normal.url).toBe("https://www.chiphell.com/thread-2260366-1-1.html");
  });

  it("summarizes each floor and flags the comment cell", () => {
    const grid = threadDetailGrid(detail);
    expect(texts(grid.rows[2])).toEqual(["楼层", "作者", "内容", "图片", "评分", "点评", "时间"]);
    expect(grid.rows[2].cells.every((cell) => cell?.filter)).toBe(true);
    expect(grid.merges).toEqual([{ r1: 0, c1: 0, r2: 0, c2: 6 }]);
    expect(grid.frozenRows).toBe(3);
    const first = grid.rows[3];
    expect(first.key).toBe(detail.posts[0].pid);
    expect(first.cells[2]?.comment).toBe(true);
    expect(first.cells[2]?.text).toBe(first.cells[2]!.formula!.slice(0, 120) + "…");
    expect(first.cells[2]!.formula!.length).toBeGreaterThan(120);
    expect(first.cells[3]?.text).toBe("8");
    expect(first.cells[2]?.text.startsWith("前段时间")).toBe(true);
  });

  it("lists search results", () => {
    const grid = searchGrid(search);
    expect(texts(grid.rows[2])).toEqual(["标题", "版块", "作者", "发表", "回复", "查看", "摘要"]);
    expect(grid.rows[0].cells[0]?.text).toContain("5090");
    expect(grid.rows[1].cells[0]?.text).toContain("约 500 个结果");
    expect(grid.rows[3].cells[0]?.text).toBe("5090D的Strata推理速度问题");
    expect(grid.rows[3].cells[6]?.text).toContain("内存加到128G");
    expect(grid.rows[3].cells[6]?.style).toMatchObject({ italic: true, color: "#7f7f7f" });
  });
});

describe("workbookGrid", () => {
  it("maps workbook cells, styles and merges", () => {
    const sheet: WbSheet = {
      name: "对账明细", rowCount: 3, colCount: 3, colWidths: [145, 64, 64], rowHeights: [20, 40, 20],
      cells: [{ r: 0, c: 0, text: "季度对账", s: 0 }, { r: 2, c: 2, text: "30", formula: "=SUM(A3:B3)", s: 1 }],
      merges: [{ r1: 0, c1: 0, r2: 0, c2: 2 }], frozenRows: 1, frozenCols: 0, truncated: false
    };
    const grid = workbookGrid(sheet, [{ bold: true }, { hAlign: "right" }]);
    expect(grid.columns.map((c) => c.width)).toEqual([145, 64, 64]);
    expect(grid.rows[1].height).toBe(40);
    expect(grid.rows[0].cells[0]).toMatchObject({ text: "季度对账", style: { bold: true } });
    expect(grid.rows[2].cells[2]).toMatchObject({ text: "30", formula: "=SUM(A3:B3)", style: { hAlign: "right" } });
    expect(grid.merges).toEqual(sheet.merges);
    expect(grid.frozenRows).toBe(1);
  });
});

describe("renderGrid", () => {
  it("selects cells on click and activates data rows on Enter", () => {
    const host = document.createElement("div");
    document.body.append(host);
    const grid = threadListGrid(threadList);
    const handlers = { onSelect: vi.fn(), onActivate: vi.fn(), onNearEnd: vi.fn() };
    renderGrid(host, grid, handlers);

    const r = grid.rows.findIndex((row) => row.key === "2260366");
    const cell = host.querySelector<HTMLElement>(`[data-r="${r}"][data-c="0"]`)!;
    cell.click();
    expect(handlers.onSelect).toHaveBeenCalledWith(r, 0, grid.rows[r].cells[0]);
    expect(cell.classList.contains("xl-sel")).toBe(true);

    host.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(handlers.onActivate).toHaveBeenCalledWith(grid.rows[r], grid.rows[r].cells[0]);

    host.querySelector<HTMLElement>('[data-r="0"][data-c="0"]')!.click();
    handlers.onActivate.mockClear();
    host.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(handlers.onActivate).not.toHaveBeenCalled();
  });

  it("moves the selection with arrow keys, landing on a merge master inside merged ranges", () => {
    const host = document.createElement("div");
    // M2 首页取消合并，这里独立构造两处跨度，继续覆盖主格定位。
    const grid = {
      columns: Array(6).fill({ width: 100 }), frozenRows: 2, frozenCols: 0,
      rows: ["标题", "表头", "分类", "版块"].map((text) => ({ cells: [{ text }] })),
      merges: [0, 2].map((r) => ({ r1: r, c1: 0, r2: r, c2: 5 }))
    };
    const handlers = { onSelect: vi.fn(), onActivate: vi.fn(), onNearEnd: vi.fn() };
    renderGrid(host, grid, handlers);
    expect(host.querySelector<HTMLTableCellElement>('[data-r="0"][data-c="0"]')!.colSpan).toBe(6);
    expect(host.querySelector('[data-r="0"][data-c="1"]')).toBeNull();
    // 分类行跨列合并：从它上一行的 B 列向下进入合并区域时选中其主格（A 列）
    const group = grid.rows.findIndex((row) => row.cells[0]?.text === "分类");
    host.querySelector<HTMLElement>(`[data-r="${group - 1}"][data-c="1"]`)!.click();
    host.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    expect(handlers.onSelect).toHaveBeenLastCalledWith(group, 0, grid.rows[group].cells[0]);
    host.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    expect(handlers.onSelect).toHaveBeenLastCalledWith(group + 1, 0, grid.rows[group + 1].cells[0]);
  });

  it("pins the row numbers of frozen rows together with their cells", () => {
    const host = document.createElement("div");
    const rows = [{ cells: [{ text: "标题" }] }, { cells: [{ text: "表头" }] }, { cells: [{ text: "1" }] }];
    renderGrid(host, { columns: [{ width: 64 }], rows, merges: [], frozenRows: 2, frozenCols: 0 }, { onSelect: vi.fn(), onActivate: vi.fn(), onNearEnd: vi.fn() });
    const heads = [...host.querySelectorAll<HTMLElement>("tbody .xl-rowhead")];
    const cell = (r: number) => host.querySelector<HTMLElement>(`td[data-r="${r}"][data-c="0"]`)!;
    for (const r of [0, 1]) {
      expect(heads[r].classList.contains("xl-frozen-row")).toBe(true);
      expect(heads[r].style.top).toBe(cell(r).style.top);
    }
    expect(heads[2].classList.contains("xl-frozen-row")).toBe(false);
  });

  it("writes cell text as text, never as markup", () => {
    const host = document.createElement("div");
    renderGrid(host, { columns: [{ width: 64 }], rows: [{ cells: [{ text: "<img src=x onerror=alert(1)>" }] }], merges: [], frozenRows: 0, frozenCols: 0 },
      { onSelect: vi.fn(), onActivate: vi.fn(), onNearEnd: vi.fn() });
    expect(host.querySelector("img")).toBeNull();
    expect(host.textContent).toContain("<img src=x onerror=alert(1)>");
  });
});

describe("renderShell", () => {
  it("renders title, sheet tabs and forwards sheet selection", () => {
    const root = document.createElement("div");
    const onSheetSelect = vi.fn();
    const shell = renderShell(root, {
      title: "工作簿1.xlsx", onRibbonTab: vi.fn(), onFileCommand: vi.fn(), onImagesToggle: vi.fn(), onSheetSelect
    });
    shell.setTitle("Q4.xlsx");
    expect(root.querySelector(".xl-title")!.textContent).toBe("Q4.xlsx");
    shell.setSheets(["对账明细", "Sheet2"], 1);
    const tabs = root.querySelectorAll<HTMLElement>(".xl-sheet-tab");
    expect([...tabs].map((t) => t.textContent)).toEqual(["对账明细", "Sheet2"]);
    expect(tabs[1].classList.contains("is-active")).toBe(true);
    tabs[0].click();
    expect(onSheetSelect).toHaveBeenCalledWith(0);
  });

  it("opens Backstage on the information page", () => {
    const root = document.createElement("div");
    const onFileCommand = vi.fn();
    renderShell(root, { title: "t", onRibbonTab: vi.fn(), onFileCommand, onImagesToggle: vi.fn(), onSheetSelect: vi.fn() });
    root.querySelector<HTMLElement>('[data-tab="file"]')!.click();
    expect(onFileCommand).toHaveBeenCalledWith("info");
  });

  it("exposes the show-images toggle on the View tab", () => {
    const root = document.createElement("div");
    document.body.append(root);
    const onImagesToggle = vi.fn();
    const shell = renderShell(root, { title: "t", onRibbonTab: vi.fn(), onFileCommand: vi.fn(), onImagesToggle, onSheetSelect: vi.fn() });
    shell.setImagesChecked(true);
    shell.setActiveTab("view");
    const box = root.querySelector<HTMLInputElement>("#xl-show-images")!;
    expect(box.checked).toBe(true);
    box.click();
    expect(onImagesToggle).toHaveBeenCalledWith(false);
  });
});
