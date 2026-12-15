import { describe, expect, it, vi } from "vitest";
import type { Post, ThreadDetailPage } from "../../src/remake/excel/model";
import { parseThreadDetail } from "../../src/remake/excel/parse/thread-detail";
import { renderGrid } from "../../src/remake/excel/app/grid";
import { buildList, defaultListState, isListPage } from "../../src/remake/excel/app/list-model";
import { tableList } from "../../src/remake/excel/app/list-view";
import { postSummary, tableGrid, tableTsv, threadMeta } from "../../src/remake/excel/app/thread-grid";
import { FIXTURE_BASE as BASE, loadExcelFixture } from "./helpers/excel-fixtures";

const page = parseThreadDetail(loadExcelFixture("thread-bili"), BASE + "thread-2192109-1-1.html");
const post = (floor: number, fields: Partial<Post> = {}): Post => ({
  floor, pid: String(900 + floor), author: "示例", avatar: null, postedAt: null, locked: false, blocks: [], ...fields
});

describe("thread worksheet", () => {
  it("uses seven filterable columns, freezes the three top rows and carries ratings and comments", () => {
    expect(isListPage(page)).toBe(true);
    const list = buildList([page]);
    expect(list).toMatchObject({ headerRow: 2, mainColumn: 2, frozenRows: 3, flexColumn: 2 });
    expect(list.rows[0].cells[0]?.text).toBe(page.title);
    expect(list.rows[1].cells[0]?.text).toContain("建议意见及投诉");
    expect(list.rows[1].cells[0]?.text).toContain("共 8 页");
    expect(list.rows[3].cells[4]).toMatchObject({ text: "+70", style: { color: "#a80000" } });
    expect(list.rows[3].cells[6]?.text).toBe("2020-03-03 20:19");
    expect(list.rows[4].cells[4]?.text).toBe("+5");
    expect(list.rows[4].cells[5]?.text).toBe("3");
    const host = document.createElement("div");
    const onHeaderFilter = vi.fn();
    const grid = renderGrid(host, list, { onHeaderFilter, onActivate: vi.fn(), onSelect: vi.fn(), onNearEnd: vi.fn() });
    const filters = host.querySelectorAll<HTMLButtonElement>(".xl-frozen-row .xl-filter");
    expect(filters).toHaveLength(7);
    filters[4].click();
    expect(onHeaderFilter).toHaveBeenCalledWith(4, filters[4]);
    expect(host.querySelector('[data-r="4"][data-c="2"]')?.classList.contains("xl-has-comment")).toBe(true);
    expect(host.querySelector('[data-r="5"][data-c="2"]')?.classList.contains("xl-has-comment")).toBe(false);
    grid.destroy();
  });

  it("keeps independent metadata, counts and readable summaries of non-text floors", () => {
    expect(threadMeta({ ...page, forumName: "版块", category: "分类", views: 1200, replies: 0 })).toBe("版块　分类　查看 1,200　回复 0　共 8 页");
    expect(postSummary(post(1, { locked: true, blocks: [{ kind: "text", text: "不可见" }] }))).toBe("（该回复已被屏蔽）");
    expect(postSummary(post(2, { blocks: [{ kind: "image", src: "img", name: "img" }] }))).toBe("[图片 ×1]");
    expect(postSummary(post(3, { blocks: [
      { kind: "quote", text: "引用内容", author: null }, { kind: "code", text: "function test() {}" }
    ] }))).toBe("function test() {}");
    expect(postSummary(post(4, { blocks: [{ kind: "attachment", name: "示例.zip", url: "a", size: "", downloads: null }] }))).toContain("示例.zip");
  });

  it("places the page separator in C and deduplicates a refreshed last page by pid", () => {
    const p2 = parseThreadDetail(loadExcelFixture("thread-amd-p2"), BASE + "thread-2925651-2-1.html");
    const p1 = { ...p2, posts: [post(30)], pageInfo: { ...p2.pageInfo, page: 1 } };
    const last: ThreadDetailPage = { ...p2, posts: [...p2.posts, post(34)] };
    const grid = buildList([p1, p2, last]);
    expect(grid.rows[4].cells[2]?.text).toBe("第 2 页");
    expect(grid.rows[5].key).toBe(p2.posts[0].pid);
    expect(grid.rows.at(-1)?.key).toBe("934");
    expect(grid.total).toBe(p2.posts.length + 2);
    expect(grid.rows).toHaveLength(grid.total + 4);
  });

  it("sorts floor and rating numbers and filters by displayed counts", () => {
    const state = defaultListState();
    const posts = [post(10, { score: 25 }), post(2, { score: 3 }), post(5, { score: -12 })];
    state.sort = { c: 0, dir: "asc" };
    const grid = () => buildList([{ ...page, posts }], state);
    expect(grid().rows.slice(3).map((row) => row.cells[0]?.text)).toEqual(["2", "5", "10"]);
    state.sort = { c: 4, dir: "desc" };
    expect(grid().rows.slice(3).map((row) => row.cells[4]?.text)).toEqual(["+25", "+3", "-12"]);
    state.filters.set(4, new Set(["+3"]));
    expect(grid().rows[3].key).toBe(posts[1].pid);
    expect(grid().shown).toBe(1);
    expect(grid().filterValues(4).size).toBe(3);
  });
});

describe("inline table worksheet", () => {
  it("transfers all 14 rows and 6 columns, sorts and filters without modifying the original", () => {
    const source = parseThreadDetail(loadExcelFixture("thread-table"), BASE + "thread-2925931-1-1.html");
    expect(buildList([source]).rows[3].cells.slice(3, 5).map((cell) => cell?.text)).toEqual(["21", "+20"]);
    const block = source.posts[0].blocks.find((b) => b.kind === "table")!;
    const tsv = tableTsv(block.rows);
    expect(tsv.split("\n")).toHaveLength(14);
    expect(tsv.split("\n")[0].split("\t")).toEqual(["序号", "名称", "价格", "木材", "品牌", "渠道"]);
    const table = tableGrid(block.rows);
    expect(table.frozenRows).toBe(1);
    expect(table.columns).toHaveLength(6);
    expect(table.rows).toHaveLength(14);
    const redraw = vi.fn();
    const view = tableList(table, redraw);
    expect(view.model.rows[0].cells.every((cell) => cell?.filter)).toBe(true);
    view.sort("desc", 0);
    expect(view.model.rows[1].cells[0]?.text).toBe("13");
    view.filter(new Set(["1", "4"]), 0);
    expect(view.model.rows.slice(1).map((row) => row.cells[0]?.text)).toEqual(["4", "1"]);
    expect(redraw).toHaveBeenCalledTimes(2);
    expect(tableTsv(block.rows)).toBe(tsv);
    expect(table.rows[1].cells[0]?.text).toBe("1");
  });

  it("retains the first numeric row and quotes untrusted text when copying to Excel", () => {
    const table = tableGrid([["10", "a"], ["2", "b"]]);
    const view = tableList(table, vi.fn());
    expect(view.model.headerRow).toBe(-1);
    expect(view.model.total).toBe(2);
    view.sort("asc", 0);
    expect(view.model.rows[0].cells[0]?.text).toBe("2");
    expect(tableTsv([["=1+1", "-2", "换\n行", '列"名', "制\t表"]])).toBe("'=1+1\t-2\t\"换\n行\"\t\"列\"\"名\"\t\"制\t表\"");
  });
});
