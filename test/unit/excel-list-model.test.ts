import { describe, expect, it } from "vitest";
import { buildList, defaultListState } from "../../src/remake/excel/app/list-model";
import { parseThreadList } from "../../src/remake/excel/parse/thread-list";
import { parseSearch } from "../../src/remake/excel/parse/search";
import { FIXTURE_BASE as BASE, loadExcelFixture as fixture } from "./helpers/excel-fixtures";

const doc = fixture("thread-list-146");
const board = parseThreadList(doc, BASE + "forum-146-1.html");
const first = board.threads[10];

describe("M3 board data", () => {
  it("reads the forum category index separately from per-thread labels", () => {
    expect(board.fid).toBe("146");
    expect(board.forumName).toBe("电脑讨论(新)");
    expect(board.pageInfo.totalPages).toBe(1000);
    expect(board.categories).toHaveLength(18);
    expect(board.categories?.[0]).toEqual({ name: "全部", id: null, count: null });
    expect(board.categories).toContainEqual({ id: "992", name: "存储", count: 4768 });
    expect(board.categories).toContainEqual({ id: "1040", name: "AI", count: 55 });
    expect(first).toMatchObject({ category: "存储", replies: 10, views: 237, lastPostAt: "2026-12-15 13:40" });
    expect(board.threads.filter((item) => !item.category)).toHaveLength(9);
    expect(doc.querySelector("form, textarea, input, #f_pst, #moderate")).toBeNull();
  });

  it("groups ten pinned threads and counts only records, not the header or summary", () => {
    const grid = buildList([board]);
    expect(grid.total).toBe(54);
    expect(grid.shown).toBe(54);
    expect(grid.rows[0].cells.every((cell) => cell?.filter)).toBe(true);
    expect(grid.outline?.groups).toEqual([{ start: 1, end: 10, collapsed: true }]);
    expect(grid.rows[11].cells[1]?.text).toBe("置顶主题（10 条）");
    expect(grid.rows[12]).toMatchObject({ key: first.tid, tid: first.tid, replies: 10 });
    expect(grid.rows[12].cells.map((cell) => cell?.text)).toEqual([
      "存储", first.title, first.author, "2026-12-15", "10", "237", first.lastPostAt, first.lastPostBy
    ]);
    const counts = grid.filterValues(0);
    expect(counts.size).toBe(18);
    expect(counts.get("")).toBe(9);
    expect(counts.get("水冷")).toBe(0);
    expect(counts.get("外设")).toBe(7);
    expect(counts.get("网络")).toBe(6);
    expect(counts.has("全部")).toBe(false);
    expect([...counts.values()].reduce((a, b) => a + b, 0)).toBe(54);
  });

  it("intersects column filters and preserves the full set of choices, including blanks", () => {
    const state = defaultListState();
    state.filters.set(0, new Set(["外设", "网络"]));
    const grid = buildList([board], state);
    expect(grid.shown).toBe(13);
    expect(grid.total).toBe(54);
    expect(grid.rows[0].cells[0]?.filter?.active).toBe(true);
    expect(grid.filterValues(0).get("存储")).toBe(2);
    state.filters.set(1, new Set([first.title]));
    expect(buildList([board], state).shown).toBe(0);
    state.filters.set(0, new Set(["存储"]));
    expect(buildList([board], state).shown).toBe(1);
    state.filters.delete(1);
    state.filters.set(0, new Set([""]));
    state.pinCollapsed = false;
    const blank = buildList([board], state);
    expect(blank.shown).toBe(9);
    expect(blank.outline?.groups[0].collapsed).toBe(false);
  });

  it("deduplicates repeated pins and reapplies filters and numeric sorting across appended pages", () => {
    const next = { ...board, pageInfo: { ...board.pageInfo, page: 2 }, threads: [
      board.threads[0], { ...first, tid: "1", views: 1050 }, { ...first, tid: "2", views: 99 },
      { ...first, tid: "3", category: "网络", views: 11000 }
    ] };
    const all = buildList([board, next]);
    expect(all.total).toBe(57);
    expect(all.rows[56].cells[0]).toMatchObject({ text: "第 2 页", style: { color: "#605e5c" } });
    expect(all.rows[57].tid).toBe("1");
    const state = defaultListState();
    state.filters.set(0, new Set(["存储"]));
    state.sort = { c: 5, dir: "desc" };
    const grid = buildList([board, next], state);
    expect(grid.shown).toBe(4);
    expect(grid.filterValues(5).get("1,050")).toBe(1);
    expect(grid.rows[0].cells[5]?.filter?.sort).toBe("desc");
    const keys = grid.rows.map((row) => row.tid).filter(Boolean);
    expect(keys).not.toContain("3");
    expect(keys.indexOf("1")).toBeLessThan(keys.indexOf("2"));
    state.sort.dir = "asc";
    const ascending = buildList([board, next], state).rows.map((row) => row.tid).filter(Boolean);
    expect(ascending.indexOf("2")).toBeLessThan(ascending.indexOf("1"));
  });

  it("scales bars logarithmically and marks only positive reply differences", () => {
    const threads = [10, 100, 10000].map((views, i) => ({ ...first, views, tid: String(i + 1) }));
    const grid = buildList([{ ...board, threads }], defaultListState(), (tid) => tid === "1" ? 8 : tid === "2" ? 12 : undefined);
    expect(grid.rows.slice(1).map((row) => row.cells[5]?.bar)).toEqual([0.25, 0.5, 1]);
    expect(grid.rows[1].cells[1]).toMatchObject({ newMark: true, tip: "上次看过后有 2 条新回复", style: { color: "#7f7f7f" } });
    expect(grid.rows[2].cells[1]?.style?.color).toBe("#7f7f7f");
    expect(grid.rows[2].cells[1]?.newMark).toBeUndefined();
    expect(grid.rows[3].cells[1]?.style?.color).toBeUndefined();
  });

  it("distinguishes a blank search page from an actual search with no matches", () => {
    const doc = new DOMParser().parseFromString("<main></main>", "text/html");
    const url = BASE + "search.php?mod=forum";
    const grid = buildList([parseSearch(doc, url)]);
    expect(grid.rows.map((row) => row.cells[0]?.text)).toEqual(["搜索", "在标题栏的搜索框输入关键词（Alt+Q）"]);
    expect(grid.headerRow).toBe(-1);
    const empty = buildList([parseSearch(doc, url + "&srchtxt=测试")]);
    expect(empty.rows[0].cells[0]?.text).toBe("搜索：测试");
    expect(empty.headerRow).toBe(2);
    expect(empty.rows[3].cells[0]?.text).toBe("这个列表现在是空的");
    const results = parseSearch(fixture("search"), url + "&searchid=2604");
    expect(buildList([{ ...results, keyword: "" }]).total).toBe(results.results.length);
  });
});
