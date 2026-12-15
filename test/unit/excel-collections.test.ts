import { describe, expect, it, vi } from "vitest";
import { collectionGrid, collectionRows } from "../../src/remake/excel/app/collections-grid";
import { renderGrid } from "../../src/remake/excel/app/grid";
import { parsePage } from "../../src/remake/excel/parse";
import { parseFav, parseNotifications } from "../../src/remake/excel/parse/collections";
import { FIXTURE_BASE as BASE, loadExcelFixture as fixture } from "./helpers/excel-fixtures";

const notices = BASE + "home.php?mod=space&do=notice&isread=1";
const favorites = BASE + "home.php?mod=space&do=favorite&type=thread";

describe("guide", () => {
  it.each([
    ["new", 6, "活动区归档", "ilas", 6, 1127, "cp14228823"],
    ["hot", 5, "电脑讨论(新)", "cluswang", 15, 645, "9w050uo1"]
  ] as const)("keeps forum and author separate in %s", (view, totalPages, forumName, author, replies, views, lastPostBy) => {
    const url = BASE + "forum.php?mod=guide&view=" + view;
    const page = parsePage(fixture("guide-" + view), url);
    if (page.kind !== "guide") throw new Error(page.kind);
    expect(page.view).toBe(view);
    expect(page.threads).toHaveLength(50);
    expect(page.threads[0]).toMatchObject({ forumName, author, replies, views, lastPostBy });
    expect(page.pageInfo).toMatchObject({ totalPages, nextUrl: url + "&page=2" });
    const grid = collectionGrid(page);
    expect(grid.rows[0].cells.map((cell) => cell?.text)).toEqual(["版块", "标题", "回复", "查看", "最后回复", "最后发表"]);
    expect(grid.rows[1].cells[0]?.text).toBe(forumName);
    expect(grid.rows[1].url).toBe(page.threads[0].url);
    expect(grid.rows[1].cells[1]?.text).toBe(page.threads[0].title);
  });

  it("renders an empty digest with a hint instead of a fake record", () => {
    const page = parsePage(fixture("guide-digest"), BASE + "forum.php?mod=guide&view=digest");
    if (page.kind !== "guide") throw new Error(page.kind);
    expect(page.view).toBe("digest");
    expect(collectionRows(page)).toEqual([]);
    expect(collectionGrid(page).rows[1].cells[0]).toMatchObject({ text: "这个列表现在是空的", style: { color: "#605e5c" } });
  });
});

describe("notifications", () => {
  it("extracts message types, sender, destination and time without the ignore or view actions", () => {
    const page = parsePage(fixture("notice-read"), notices);
    if (page.kind !== "notice") throw new Error(page.kind);
    expect(page.notices.map((row) => row.type)).toEqual(["回复", "点评", "评分", "系统"]);
    expect(page.notices[0]).toEqual({
      id: "1", content: "示例甲 回复了你的帖子 示例主题一", type: "回复", time: "2001-01-01 09:00",
      from: "示例甲", url: BASE + "forum.php?mod=redirect&goto=findpost&ptid=901&pid=701", unread: false
    });
    expect(page.notices[2]).toMatchObject({ from: "示例丙", url: BASE + "thread-903-1-1.html" });
    expect(page.notices[2].content).toContain("示例理由");
    expect(page.pageInfo.nextUrl).toBe(notices + "&page=2");
  });

  it("marks only unread rows and makes the content cell clickable", () => {
    const doc = fixture("notice-read");
    doc.getElementById("notice_2")!.classList.add("unread");
    const page = parseNotifications(doc, BASE + "home.php?mod=space&do=notice");
    const grid = collectionGrid(page);
    expect(grid.rows[0].cells.map((cell) => cell?.text)).toEqual(["时间", "类型", "内容", "来自"]);
    expect(grid.rows[1].cells[0]?.newMark).toBe(false);
    expect(grid.rows[2].cells.every((cell) => cell?.style?.bold)).toBe(true);
    const host = document.createElement("div");
    const onActivate = vi.fn();
    const handle = renderGrid(host, grid, { onSelect: vi.fn(), onActivate, onNearEnd: vi.fn() });
    expect(host.querySelectorAll(".xl-new-mark")).toHaveLength(1);
    expect(host.querySelector(".xl-new-mark")?.getAttribute("data-c")).toBe("0");
    host.querySelector<HTMLElement>('td.xl-link[data-r="2"][data-c="2"]')!.click();
    expect(onActivate.mock.calls[0][1].url).toBe(BASE + "thread-902-1-1.html");
    handle.destroy();
  });

  it("preserves system messages without exposing unsafe links", () => {
    const doc = fixture("notice-read");
    doc.querySelector(".ntc_body")!.innerHTML = '<a href="javascript:alert(1)">系统提醒</a>';
    const page = parseNotifications(doc, notices.replace("isread=1", "isread=0"));
    expect(page.notices[0]).toMatchObject({ content: "系统提醒", url: null, unread: true });
  });
});

describe("favorites", () => {
  it("links the thread itself and preserves the saved date", () => {
    const page = parsePage(fixture("fav"), favorites);
    if (page.kind !== "fav") throw new Error(page.kind);
    expect(page.favorites).toHaveLength(2);
    expect(page.favorites[0]).toEqual({ tid: "905", title: "示例收藏甲", url: BASE + "thread-905-1-1.html", time: "2001-01-02 07:00" });
    expect(collectionGrid(page).rows[1].cells[0]?.url).toBe(BASE + "thread-905-1-1.html");
  });

  it("ignores destructive links and non-thread favorites", () => {
    const doc = fixture("fav");
    doc.querySelector("#fav_1 a:not(.y)")!.setAttribute("href", "forum.php?mod=viewthread&tid=905&op=delete");
    doc.querySelector("#fav_2 a")!.setAttribute("href", "forum-7-1.html");
    expect(parseFav(doc, favorites).favorites).toEqual([]);
  });
});
