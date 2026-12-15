import { describe, expect, it } from "vitest";
import { extractBlocks, parseThreadDetail } from "../../src/remake/excel/parse/thread-detail";
import { FIXTURE_BASE as BASE, loadExcelFixture as fixture } from "./helpers/excel-fixtures";

const thread = (name: string) => parseThreadDetail(fixture("thread-" + name), BASE);
const blocks = (html: string) => extractBlocks(new DOMParser().parseFromString(html, "text/html").body, BASE);

describe("M4 Discuz post blocks", () => {
  it("keeps the complete table, 21 inline images and five separate downloads in the first floor", () => {
    const page = thread("table");
    expect(page).toMatchObject({ tid: "2925931", category: "家居", opUid: "454771", reply: null });
    const post = page.posts[0];
    expect(post).toMatchObject({ uid: "454771", group: "力天使", score: 20 });
    expect(post.ratings).toHaveLength(5);
    expect(post.ratings).toContainEqual({ author: "nApoleon", metric: "门户文章", score: 1 });
    const tables = post.blocks.filter((b) => b.kind === "table");
    expect(tables).toHaveLength(1);
    expect(tables[0].rows).toHaveLength(14);
    expect(tables[0].rows.every((row) => row.length === 6)).toBe(true);
    expect(tables[0].rows[0]).toEqual(["序号", "名称", "价格", "木材", "品牌", "渠道"]);
    expect(tables[0].rows[13]).toEqual(["13", "换鞋凳", "300", "樱桃木", "无", "抖音"]);
    const images = post.blocks.filter((b) => b.kind === "image");
    expect(images).toHaveLength(21);
    expect(images[0]).toMatchObject({ width: 980, size: "335.03 KB", name: "微信图片_20261214123806_11_71.jpg" });
    expect(post.blocks.filter((b) => b.kind === "attachment")).toHaveLength(5);
    expect(post.blocks.filter((b) => b.kind === "text").map((b) => b.text).join(" ")).not.toContain("600/㎡");
  });

  it("extracts code lines with indentation, empty lines and repeated spaces intact", () => {
    const all = thread("code").posts.flatMap((p) => p.blocks);
    const lines = all.find((b) => b.kind === "code")!.text.split("\n");
    expect(lines).toHaveLength(31);
    expect(lines.slice(0, 3)).toEqual(["LENOVO P360Ultra", "", "配件              型号/规格      说明"]);
    expect(all.some((b) => b.kind === "link" && b.url.startsWith("https://m.tb.cn/"))).toBe(true);
    expect(blocks("<pre>  a\n\tb\n\n  c</pre>")).toEqual([{ kind: "code", text: "  a\n\tb\n\n  c" }]);
  });

  it("preserves both sides of an inline hide prompt but omits a blocked floor", () => {
    const page = thread("hide");
    const first = page.posts[0];
    expect(first.locked).toBe(false);
    const hidden = first.blocks.findIndex((b) => b.kind === "hidden");
    expect(hidden).toBeGreaterThan(0);
    expect(first.blocks[hidden]).toMatchObject({ text: "本帖含隐藏内容，回复后可见" });
    expect(first.blocks.slice(hidden + 1)).toContainEqual({ kind: "text", text: expect.stringContaining("先看拆解图") });
    expect(page.posts.find((post) => post.floor === 12)).toMatchObject({ locked: true, blocks: [] });
  });

  it("uses the real attachment href and exposes size and download count without menu text", () => {
    const post = thread("attach").posts.find((p) => p.floor === 15)!;
    expect(post.blocks.filter((b) => b.kind === "attachment")).toEqual([{
      kind: "attachment", name: "JD inwin 904.png", size: "48.82 KB", downloads: 0,
      url: "https://static.chiphell.com/forum/202608/09/012527ntathij27tetznht.png"
    }]);
  });

  it("decodes the player aid without executing the script and keeps only scores and comment content", () => {
    const doc = fixture("thread-bili");
    doc.querySelector(".ratl_l td:last-child")!.textContent = "不要输出的理由";
    const { posts } = parseThreadDetail(doc, BASE);
    expect(posts[0].ratings).toHaveLength(7);
    expect(posts[0].score).toBe(70);
    expect(posts[0].ratings?.reduce((total, r) => total + r.score, 0)).toBe(70);
    expect(JSON.stringify(posts)).not.toMatch(/不要输出的理由|document.getElementById|<iframe/);
    expect(posts[1].blocks).toContainEqual({ kind: "video", bvid: "BV1V7411P7AR", url: "https://www.bilibili.com/video/BV1V7411P7AR/" });
    expect(posts[1].score).toBe(5);
    expect(posts[1].comments).toHaveLength(3);
    expect(posts[1].comments?.[0]).toEqual({ author: "alai", text: "大佬抓紧出下期", time: "2020-3-3 21:18" });
    expect(JSON.stringify(posts[1].comments)).not.toContain("回复");
    expect(blocks('<iframe src="//player.bilibili.com/player.html?aid=170001"></iframe>')[0]).toMatchObject({ bvid: "BV17x411w7KC" });
    expect(blocks('<iframe src="//player.bilibili.com/player.html?bvid=BV1GJ411x7h7"></iframe>')[0]).toMatchObject({ bvid: "BV1GJ411x7h7" });
  });

  it("uses the thread owner from #tath, independently of the first visible poster on page two", () => {
    const page = thread("amd-p2");
    expect(page).toMatchObject({ tid: "2925651", category: "主板", opUid: "463385", pageInfo: { page: 2, totalPages: 2 } });
    expect(page.posts.map((p) => p.floor)).toEqual([31, 32, 33, 34]);
    expect(page.posts[0].uid).toBe("465522");
  });

  it("keeps safe links and image dimensions without exposing script or action targets", () => {
    const parsed = blocks('前<a href="thread-1-1-1.html">站内</a>后<a href="https://example.org/">站外</a>' +
      '<img width="800" height="600" src="file.png"><a href="javascript:alert(1)">占位</a>' +
      '<a href="?action=logout&amp;formhash=private">退出</a><script>window.location="private"</script>');
    expect(parsed.slice(0, 5)).toEqual([
      { kind: "text", text: "前" }, { kind: "link", text: "站内", url: BASE + "thread-1-1-1.html" },
      { kind: "text", text: "后" }, { kind: "link", text: "站外", url: "https://example.org/" },
      { kind: "image", src: BASE + "file.png", name: "file.png", width: 800, height: 600 }
    ]);
    expect(JSON.stringify(parsed)).not.toMatch(/javascript:|private/);
    expect(blocks('before <a href="/forum.php">home<script>private</script></a> after')).toEqual([
      { kind: "text", text: "before " }, { kind: "link", url: BASE + "forum.php", text: "home" },
      { kind: "text", text: " after" }
    ]);
  });
});
