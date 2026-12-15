import { describe, expect, it } from "vitest";
import { genericGrid } from "../../src/remake/excel/app/generic-grid";
import { parseGeneric } from "../../src/remake/excel/parse/generic";
import { FIXTURE_BASE as BASE, loadExcelFixture } from "./helpers/excel-fixtures";

const doc = (body: string) => new DOMParser().parseFromString(body, "text/html");
const generic = (html: string) => parseGeneric(doc(html), BASE + "misc.php?mod=ranklist", "generic");

describe("Excel generic and protected views", () => {
  it("keeps the space profile labels, signature, statistics and safe links", () => {
    const page = parseGeneric(loadExcelFixture("space-uid-2"), BASE + "space-uid-2.html", "space");
    expect(page.kind).toBe("space");
    const flat = parseGeneric(doc("<p>上次发表时间 2026-01-12 12:45</p>"), BASE + "home.php?mod=space&uid=2", "space");
    expect(flat.fields).toContainEqual({ label: "上次发表时间", value: "2026-01-12 12:45" });
    expect(page.title).toContain("的个人资料");
    expect(page.heads[0]).toContain("(UID: 2)");
    expect(page.fields).toContainEqual({ label: "邮箱状态", value: "已验证" });
    expect(page.fields.find((field) => field.label === "注册时间")?.value).toMatch(/^2007-/);
    expect(page.fields.find((field) => field.label === "个人签名")?.value.length).toBeGreaterThan(100);
    expect(page.fields.find((field) => field.label === "统计信息")?.value).toContain("主题数");
    const grid = genericGrid(page);
    expect(grid.columns.map((col) => col.width)).toEqual([110, 360, 420]);
    expect(grid.rows[4].cells.map((cell) => cell?.text)).toEqual(["邮箱状态", "已验证"]);
    expect(grid.rows.some((row) => row.cells[1]?.url?.includes("thread-"))).toBe(true);
  });

  it("retains ranklist content and deduplicates URLs while excluding Discuz site and sidebar navigation", () => {
    const page = parseGeneric(loadExcelFixture("ranklist"), BASE + "misc.php?mod=ranklist", "generic");
    expect(page.title).toBe("排行榜");
    expect(page.heads).toContain("帖子排行");
    expect(page.links.filter((link) => link.url.includes("thread-"))).toHaveLength(10);
    expect(page.links.filter((link) => link.url.endsWith("space-uid-2.html"))).toHaveLength(1);
    expect(page.links.some((link) => ["提醒", "全部", "用户", "投票", "活动", "版块"].includes(link.name))).toBe(false);
  });

  it("keeps unstructured copy, multiple field formats, link targets and the external indicator without mutating the document", () => {
    const source = doc(`<header><div class="wp"><a href="/header">页头</a></div></header>
      <div class="wp"><h1>简介</h1>散文<br>说明：字<strong>段</strong>
      <dl><dt>甲</dt><dd>乙</dd></dl><table><tr><th>丙</th><td>丁</td><th>戊</th><td>己</td></tr></table>
      <p>包含<a href="forum.php">站内链接</a>和<a href="https://example.org/path">外部链接</a>。</p>
      <a href="/forum.php">重复</a><a href="javascript:void(0)">无效</a>
      <a href="home.php?mod=spacecp&amp;formhash=private">操作</a><a href="?action=logout">退出</a>
      <script>private</script><nav><a href="/menu">导航</a></nav><footer><a href="/foo">页脚</a></footer></div>`);
    const before = source.body.innerHTML;
    const page = parseGeneric(source, BASE + "other.php?auth=private", "generic");
    expect(source.body.innerHTML).toBe(before);
    expect(JSON.stringify(page)).not.toContain("private");
    expect(page.title).toBe("简介");
    expect(page.fields).toEqual(expect.arrayContaining([
      { label: "", value: "散文" }, { label: "说明", value: "字段" }, { label: "甲", value: "乙" },
      { label: "丙", value: "丁" }, { label: "戊", value: "己" }, { label: "", value: "包含站内链接和外部链接。" }
    ]));
    expect(page.links).toEqual([{ name: "站内链接", url: BASE + "forum.php" }, { name: "外部链接", url: "https://example.org/path" }]);
    const links = genericGrid(page).rows.filter((row) => row.url);
    expect(links[0].cells[1]).toMatchObject({ text: "站内链接", url: BASE + "forum.php" });
    expect(links[1].cells[1]).toMatchObject({ text: "外部链接 ↗", url: "https://example.org/path" });
  });

  it("counts omitted data, not headings or spacer rows, within a 300-row budget", () => {
    const page = generic(Array.from({ length: 402 }, (_, i) => "<p>段落 " + i + "</p>").join(""));
    const grid = genericGrid(page);
    expect(grid.rows).toHaveLength(300);
    expect(grid.rows[298].cells[1]?.text).toBe("段落 295");
    expect(grid.rows[299].cells[0]).toEqual({ text: "…还有 106 项，在浏览器中打开查看全部", action: "original" });
    expect(genericGrid(generic("")).rows[0].cells[0]?.text).toBeTruthy();
  });

  it("keeps links clickable on link-only pages without counting duplicate link text as paragraphs", () => {
    const page = generic(Array.from({ length: 350 }, (_, i) => '<p><a href="forum-' + (i + 1) + '-1.html">版块</a></p>').join(""));
    const grid = genericGrid(page);
    expect(grid.rows.filter((row) => row.url)).toHaveLength(294);
    expect(grid.rows[299].cells[0]?.text).toContain("还有 56 项");
  });

  it("describes the new thread editor using only page and board metadata", () => {
    const source = loadExcelFixture("newthread");
    source.querySelector("textarea")!.textContent = "私有草稿";
    source.querySelector("input[name=subject]")!.setAttribute("value", "私有标题");
    source.querySelector("#editorbox")!.insertAdjacentHTML("beforeend", '<a href="/private">私有附件</a>');
    const page = parseGeneric(source, BASE + "forum.php?mod=post&action=newthread&fid=146", "post");
    expect(page.title).toBe("发表新主题");
    expect(page.parent).toEqual({ name: "电脑讨论(新)", url: BASE + "forum-146-1.html" });
    expect(JSON.stringify(page)).not.toMatch(/私有|private|选择主题分类/);
    const grid = genericGrid(page);
    expect(grid.rows[1].cells[0]?.text).toBe("版块：电脑讨论(新)");
    expect(grid.rows[4].cells[0]?.text).toBe("主题分类");
    expect(grid.rows[4].cells[1]?.text).toContain("CPU、内存、主板");
    expect(grid.rows[4].cells[1]?.text).toContain("AI");
    expect(grid.columns.map((col) => col.width)).toEqual([110, 520, 120]);
  });

  it("protects generic editor and account settings pages without disclosing their body", () => {
    const editor = generic("<div id=ct><textarea>私有</textarea><p>私有</p></div>");
    const settings = parseGeneric(doc("<title>设置</title><p>私有</p>"), BASE + "home.php?mod=spacecp&ac=profile", "generic");
    expect(editor.kind).toBe("post");
    expect(settings.kind).toBe("post");
    expect(settings.title).toBe("设置");
    expect(JSON.stringify([editor, settings])).not.toContain("私有");
  });
});
