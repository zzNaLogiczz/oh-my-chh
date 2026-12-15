import { afterEach, describe, expect, it, vi } from "vitest";
import type { Post } from "../../src/remake/excel/model";
import { renderCommentsPane, type PaneHandlers } from "../../src/remake/excel/app/comments";
import { createImageVisibility } from "../../src/remake/excel/app/image-visibility";
import { parseThreadDetail } from "../../src/remake/excel/parse/thread-detail";
import { FIXTURE_BASE, loadExcelFixture } from "./helpers/excel-fixtures";

const post = (floor: number): Post => ({
  pid: String(floor), uid: String(100 + floor), author: "示例" + floor, avatar: null,
  floor, group: "会员", postedAt: "2026-12-15 10:00", blocks: [{ kind: "text", text: "内容" + floor }], locked: false
});

function mount(posts: Post[], options: Partial<PaneHandlers> = {}) {
  const host = document.createElement("div");
  document.body.append(host);
  const pane = renderCommentsPane(host, posts, createImageVisibility("hide"), { onCardSelect: vi.fn(), ...options });
  const get = <T extends HTMLElement = HTMLElement>(selector: string) => host.querySelector<T>(selector)!;
  return { host, pane, get };
}

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

describe("M4 reader", () => {
  it("preserves source links and whitespace, and delegates safe navigation and attachments", () => {
    const onOpen = vi.fn(), onDownload = vi.fn();
    const row = post(1);
    row.blocks = [
      { kind: "text", text: "查看" }, { kind: "link", text: "本帖", url: FIXTURE_BASE + "thread-5-1-1.html" },
      { kind: "text", text: "和" }, { kind: "link", text: "外链", url: "https://example.org/test" },
      { kind: "link", url: "javascript:alert(1)", text: "无效链接" },
      { kind: "code", text: "例子\n  <script>不执行</script>" },
      { kind: "hidden", text: "回复后可见" },
      { kind: "attachment", url: FIXTURE_BASE + "forum.php?mod=attachment&aid=12", name: "测试.zip", size: "20 KB", downloads: 11 }
    ];
    const { host, get } = mount([row], { onOpen, onDownload });
    expect(get(".rd p").textContent).toContain("查看本帖和外链 ↗");
    expect(host.querySelectorAll(".rd a[href]")).toHaveLength(2);
    get(".rd a").click();
    expect(onOpen).toHaveBeenCalledWith(FIXTURE_BASE + "thread-5-1-1.html", expect.any(MouseEvent));
    get(".rd a.is-ext").click();
    expect(onOpen).toHaveBeenCalledWith("https://example.org/test", expect.any(MouseEvent));
    expect(get("pre").textContent).toBe("例子\n  <script>不执行</script>");
    expect(get(".rd-hide").textContent).toBe("回复后可见");
    expect(host.querySelector("script")).toBeNull();
    expect(get(".rd-att").textContent).toContain("20 KB　下载 11 次");
    get(".rd-att button").click();
    expect(onDownload).toHaveBeenCalledWith(FIXTURE_BASE + "forum.php?mod=attachment&aid=12");
  });

  it("renders real post tables with headers, TSV, sheet actions and separate rating metrics", () => {
    const page = parseThreadDetail(loadExcelFixture("thread-table"), FIXTURE_BASE + "thread-2925931-1-1.html");
    const onTable = vi.fn(), onCopy = vi.fn();
    const { get, host } = mount([page.posts[0]], { onTable, onCopy });
    expect(get(".rd-table .ta").textContent).toContain("14 行 × 6 列");
    expect(get(".rd-table thead").textContent).toBe("ABCDEF");
    expect(host.querySelectorAll(".rd-table tbody tr")).toHaveLength(14);
    expect(get(".rd-table tbody .rn").textContent).toBe("1");
    get(".ta button").click();
    get(".ta button:last-child").click();
    expect(onTable.mock.calls[0][0][0]).toEqual(["序号", "名称", "价格", "木材", "品牌", "渠道"]);
    expect(onCopy.mock.calls[0][0].split("\n")).toHaveLength(14);
    expect(onCopy.mock.calls[0][0]).toContain("序号\t名称\t价格\t木材\t品牌\t渠道");
    expect(get<HTMLDetailsElement>("details").open).toBe(false);
    expect(get("summary").textContent).toContain("5 人");
    expect(get("summary").textContent).toContain("邪恶指数+20");
    expect(get("summary").textContent).toContain("门户文章+1");
    expect(get(".rate-t").textContent).not.toContain("理由");
    expect(host.querySelectorAll(".rate-t tbody tr")).toHaveLength(5);
  });

  it("renders videos as text links without a player and keeps comments separate", () => {
    const page = parseThreadDetail(loadExcelFixture("thread-bili"), FIXTURE_BASE + "thread-2192109-1-1.html");
    const onOriginal = vi.fn();
    const { get, host } = mount(page.posts.slice(0, 2), { onOriginal });
    expect(host.querySelector("iframe, embed, video, object")).toBeNull();
    expect(get(".rd-video").textContent).toContain("哔哩哔哩视频");
    get(".rd-video button").click();
    expect(onOriginal).toHaveBeenCalledWith(expect.stringMatching(/^https:\/\/www\.bilibili\.com\/video\/BV/), expect.any(MouseEvent));
    expect(get("summary").textContent).toContain("+70");
    expect(host.querySelectorAll(".dp-item")).toHaveLength(3);
    expect(get(".dp-h").textContent).toContain("2020");
    expect(get(".dp-b").textContent).not.toMatch(/回复$/);
  });

  it("resizes with bounds, stores the percentage, toggles authors and removes the splitter", () => {
    vi.stubGlobal("localStorage", sessionStorage);
    const onAuthor = vi.fn(), onTogglePane = vi.fn();
    const { host, get, pane } = mount([post(1), post(2)], { opUid: "101", onAuthor, onTogglePane });
    expect(host.style.width).toBe("44%");
    expect(get(".xl-avatar").textContent).toBe("示");
    expect(get(".cc-floor").textContent).toContain("楼主");
    get(".cp-hb").click();
    expect(onAuthor).toHaveBeenCalledWith("101");
    get('[data-pid="2"] .xl-card-more').click();
    get('[data-pid="2"] .xl-card-menu button:nth-child(2)').click();
    expect(onAuthor).toHaveBeenLastCalledWith("102");
    get('[title^="关闭批注窗格"]').click();
    expect(onTogglePane).toHaveBeenCalledOnce();
    const split = document.querySelector<HTMLDivElement>(".xl-pane-split")!;
    for (let i = 0; i < 20; i++) split.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft" }));
    expect(host.style.width).toBe("70%");
    pane.destroy();
    expect(split.isConnected).toBe(false);
    expect(mount([post(1)]).host.style.width).toBe("70%");
    sessionStorage.removeItem("omchhExcel:paneWidth");
  });

  it("keeps a per-floor reading anchor and does not scroll back or steal focus during synchronization", () => {
    const onScrollPost = vi.fn();
    const { get, pane } = mount([post(1), post(2)], { onScrollPost });
    const list = get(".xl-comments-list");
    Object.defineProperties(get(".xl-card"), { offsetHeight: { value: 300 }, offsetTop: { value: 8 } });
    let start = 320;
    Object.defineProperties(get('[data-pid="2"]'), { offsetTop: { get: () => start }, offsetHeight: { value: 900 } });
    onScrollPost.mockImplementation((pid) => pane.focusPost(pid));
    pane.focusPost("1");
    const button = get(".xl-card-more");
    button.focus();
    list.scrollTop = 530;
    list.dispatchEvent(new Event("scroll"));
    expect(onScrollPost).toHaveBeenCalledExactlyOnceWith("2");
    expect(document.activeElement).toBe(button);
    const snapshot = pane.snapshot();
    expect(snapshot).toEqual({ pid: "2", top: 530, offset: 210 });
    start = 420;
    pane.restore(snapshot);
    expect(list.scrollTop).toBe(630);
    list.dispatchEvent(new Event("scroll"));
    expect(onScrollPost).toHaveBeenCalledOnce();
    pane.focusPost("2");
    expect(list.scrollTop).toBe(412);
  });

  it.each([false, true])("loads more, prefetches once and appends only distinct floors in layout=%s", (layout) => {
    const onMore = vi.fn(), onPrefetch = vi.fn();
    const { host, get, pane } = mount([post(1), post(2)], {
      layout, fileName: "工作簿.xlsx", title: "页面标题", page: 1, totalPages: 2, onMore, onPrefetch
    });
    const list = layout ? host : get(".xl-comments-list");
    Object.defineProperties(list, { scrollHeight: { value: 2500 }, clientHeight: { value: 500 } });
    list.scrollTop = 1300;
    list.dispatchEvent(new Event("scroll"));
    list.dispatchEvent(new Event("scroll"));
    expect(onPrefetch).toHaveBeenCalledOnce();
    expect(onMore).not.toHaveBeenCalled();
    list.scrollTop = 1650;
    list.dispatchEvent(new Event("scroll"));
    expect(onMore).toHaveBeenCalledOnce();
    pane.appendPosts([post(2), post(3)], 2, 2);
    expect(host.querySelectorAll(".xl-card")).toHaveLength(3);
    expect(list.scrollTop).toBe(1650);
    if (layout) {
      expect(host.querySelectorAll(".pl-page")).toHaveLength(2);
      expect(get(".pl-hf").textContent).toBe("工作簿.xlsx　第 1 页");
      expect(get(".pl-title").textContent).toBe("页面标题");
      expect(get(".pl-cols").textContent).toBe("ABCDEFGH");
      expect(get('[data-page="2"] .is-foot').textContent).toBe("第 2 页，共 2 页");
    } else expect(get(".cp-meta").textContent).toBe("3 楼　第 1–2 / 2 页");
    expect(host.textContent).toContain("已到最后一页");
  });

  it.each([false, true])("keeps a distant reply in page order without skipping intermediate pages in layout=%s", (layout) => {
    const { host, get, pane } = mount([post(1)], { layout, page: 1, totalPages: 3 });
    pane.appendPosts([post(62)], 3, 3);
    pane.focusPost("62");
    expect(get(".is-current").dataset.pid).toBe("62");
    expect(host.textContent).toContain("接上第 2 页");
    pane.appendPosts([post(31)], 2, 3);
    expect(host.textContent).toContain("接上第 3 页");
    pane.appendPosts([post(61), post(62)], 3, 3);
    expect([...host.querySelectorAll<HTMLElement>(".xl-card")].map((row) => row.dataset.pid)).toEqual(["1", "31", "61", "62"]);
    if (layout) expect([...host.querySelectorAll<HTMLElement>(".pl-page")].map((paper) => paper.dataset.page)).toEqual(["1", "2", "3"]);
    expect(get(".is-current").dataset.pid).toBe("62");
    expect(host.textContent).toContain("已到最后一页");
  });
});
