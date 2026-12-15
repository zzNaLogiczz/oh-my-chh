import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { forumFilterLabel, openFilterMenu, openForumFilter } from "../../src/remake/excel/app/list-menus";
import { openMenu } from "../../src/remake/excel/app/overlays";

const base = "https://www.chiphell.com/";
const anchor = document.createElement("button");
const root = document.body;
const get = <T extends HTMLElement = HTMLButtonElement>(selector: string) => root.querySelector<T>(selector)!;
const value = (name: string) => get<HTMLInputElement>(`label[data-v="${name}"] input`);
const command = (label: string) => [...root.querySelectorAll<HTMLButtonElement>(".mi")].find((b) => b.textContent === label)!;
const values = new Map([["网络", 7], ["外设", 9], ["CPU", 3], ["", 8], ["<img src=x>", 1]]);
const onFilter = vi.fn(), onSort = vi.fn();
const show = (selected?: Set<string>) => openFilterMenu(root, anchor, { label: "分类", values, selected, onFilter, onSort });

beforeEach(() => root.append(anchor));
afterEach(() => {
  vi.clearAllMocks();
  root.replaceChildren();
});

describe("column filter", () => {
  it("shows counts, blank values and an indeterminate checkbox without interpreting markup", () => {
    const selected = new Set(["网络", "外设"]);
    show(selected);
    expect(root.querySelector("img")).toBeNull();
    expect(get(".af-list [data-v]").textContent).toBe("外设9");
    expect(get('[data-v=""]').textContent).toBe("(空白)8");
    expect(get<HTMLInputElement>(".af-list input").indeterminate).toBe(true);
    expect(command("按颜色排序").disabled).toBe(true);
    expect(command("按颜色筛选").disabled).toBe(true);
    value("").click();
    value("外设").click();
    expect(selected).toEqual(new Set(["网络", "外设"]));
    get(".xl-btn-primary").click();
    expect(onFilter).toHaveBeenCalledExactlyOnceWith(new Set(["网络", ""]));
    expect(get(".xl-filter-menu")).toBeNull();
  });

  it("narrows visible options without resetting the selection or capturing search keystrokes", () => {
    show();
    const search = get<HTMLInputElement>(".af-search input");
    expect(document.activeElement).toBe(search);
    const all = get<HTMLInputElement>(".af-list input");
    expect(all.checked).toBe(true);
    all.click();
    value("网络").click();
    search.value = "cpu";
    search.dispatchEvent(new Event("input"));
    search.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    expect(document.activeElement).toBe(search);
    expect(value("网络").closest("label")?.hidden).toBe(true);
    expect(value("CPU").closest("label")?.hidden).toBe(false);
    value("CPU").click();
    get(".xl-btn-primary").click();
    expect(onFilter).toHaveBeenCalledWith(new Set(["网络", "CPU"]));
  });

  it("can discard edits, clear an existing filter or reset by selecting all", () => {
    show();
    expect(command("从“分类”中清除筛选").disabled).toBe(true);
    value("").click();
    get(".af-btns button:last-child").click();
    expect(document.activeElement).toBe(anchor);
    expect(onFilter).not.toHaveBeenCalled();
    show(new Set(["网络"]));
    command("从“分类”中清除筛选").click();
    expect(onFilter).toHaveBeenCalledExactlyOnceWith(null);
    show(new Set(["网络"]));
    get(".af-list input").click();
    expect(value("外设").checked).toBe(true);
    get(".xl-btn-primary").click();
    expect(onFilter).toHaveBeenNthCalledWith(2, null);
  });

  it("does not count stale values from an earlier page as checked after a refresh", () => {
    show(new Set(["网络", "外设", "CPU", "", "旧分类"]));
    const all = get<HTMLInputElement>(".af-list input");
    expect(all.checked).toBe(false);
    expect(all.indeterminate).toBe(true);
    expect(value("<img src=x>").checked).toBe(false);
  });

  it("sorts numeric options numerically and routes both sort actions without applying pending filters", () => {
    openFilterMenu(root, anchor, { label: "查看", values: new Map([["1,200", 8], ["70", 1]]), onFilter, onSort });
    expect(get(".af-list [data-v]").dataset.v).toBe("70");
    expect(command("数字筛选").disabled).toBe(true);
    command("升序").click();
    show();
    command("降序").click();
    expect(onSort.mock.calls).toEqual([["asc"], ["desc"]]);
    expect(onFilter).not.toHaveBeenCalled();
    expect(get(".xl-menu")).toBeNull();
  });
});

describe("forum menu", () => {
  it("uses the Discuz server views, marking only the currently selected one", () => {
    const navigate = vi.fn();
    for (const [label, path] of [
      ["全部", "forum-146-1.html"],
      ["最新", "forum.php?mod=forumdisplay&fid=146&filter=lastpost&orderby=lastpost"],
      ["热门", "forum.php?mod=forumdisplay&fid=146&filter=heat&orderby=heats"],
      ["热帖", "forum.php?mod=forumdisplay&fid=146&filter=hot"],
      ["精华", "forum.php?mod=forumdisplay&fid=146&filter=digest&digest=1"]
    ]) {
      expect(forumFilterLabel(base + path)).toBe(label);
      openForumFilter(root, anchor, "146", base + path, navigate);
      expect(root.querySelectorAll(".mi svg")).toHaveLength(1);
      expect(command(label).querySelector("svg")).not.toBeNull();
      command(label).click();
      expect(navigate).toHaveBeenLastCalledWith(base + path);
    }
  });

  it("passes modifiers to context menu actions and restricts middle clicks to opted-in commands", async () => {
    const run = vi.fn();
    const showMenu = () => openMenu(root, 0, 0, [{ label: "打开", run, middle: true }, { label: "复制", run }]);
    showMenu();
    const middle = new MouseEvent("auxclick", { button: 1 });
    command("复制").dispatchEvent(middle);
    expect(run).not.toHaveBeenCalled();
    command("打开").dispatchEvent(middle);
    expect(run).toHaveBeenCalledExactlyOnceWith(middle);
    showMenu();
    const modifier = new MouseEvent("click", { ctrlKey: true });
    command("打开").dispatchEvent(modifier);
    expect(run).toHaveBeenNthCalledWith(2, modifier);
    showMenu();
    anchor.focus();
    // 关闭推迟到微任务，避开 Chrome 移除焦点节点时的同步 focusout。
    await Promise.resolve();
    expect(get(".xl-menu")).toBeNull();
  });
});
