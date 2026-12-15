import { icon } from "./icons";
import { closeMenus, openMenu } from "./overlays";
import { FORUM_INDEX_URL } from "./page-messages";

interface FilterOptions {
  label: string;
  values: Map<string, number>;
  selected?: Set<string>;
  onFilter(values: Set<string> | null): void;
  onSort(dir: "asc" | "desc"): void;
}

export function openFilterMenu(root: HTMLElement, anchor: HTMLElement, opts: FilterOptions): void {
  const numeric = ["回复", "查看", "楼层", "图片", "评分", "点评"].includes(opts.label);
  const values = [...opts.values];
  values.sort(([a, countA], [b, countB]) => numeric
    ? Number(a.replaceAll(",", "")) - Number(b.replaceAll(",", ""))
    : countB - countA || a.localeCompare(b, "zh-CN"));

  const form = document.createElement("form");
  form.setAttribute("aria-label", "筛选" + opts.label);
  const searchBox = document.createElement("div");
  searchBox.className = "af-search";
  const search = document.createElement("input");
  search.placeholder = "搜索";
  search.setAttribute("aria-label", "搜索筛选值");
  searchBox.append(search, icon("search", 12));

  const list = document.createElement("div");
  list.className = "af-list";
  function checkbox(label: string, count?: number) {
    const row = document.createElement("label");
    const input = document.createElement("input");
    input.type = "checkbox";
    const name = document.createElement("span");
    name.textContent = label;
    row.append(input, name);
    if (count !== undefined) {
      row.title = label;
      const total = document.createElement("small");
      total.textContent = String(count);
      row.append(total);
    }
    list.append(row);
    return { row, input };
  }

  // 搜索只控制可见项。值保留原文，避免把空字符串和名为“(空白)”的文本混成一项。
  // 静默刷新后，历史筛选中的值可能已不在本页，不能把它们计入全选状态。
  const chosen = new Set([...opts.values.keys()].filter((value) => !opts.selected || opts.selected.has(value)));
  const all = checkbox("(全选)").input;
  const sync = () => {
    all.checked = chosen.size === values.length;
    all.indeterminate = chosen.size > 0 && chosen.size < values.length;
  };
  const boxes = values.map(([value, count]) => {
    const label = value || "(空白)";
    const { row, input } = checkbox(label, count);
    row.dataset.v = value;
    input.checked = chosen.has(value);
    input.onchange = () => {
      if (input.checked) chosen.add(value);
      else chosen.delete(value);
      sync();
    };
    return { row, input, value, label };
  });
  all.onchange = () => {
    chosen.clear();
    for (const { input, value } of boxes) {
      input.checked = all.checked;
      if (all.checked) chosen.add(value);
    }
    sync();
  };
  sync();
  search.oninput = () => {
    const query = search.value.trim().toLowerCase();
    for (const { row, label } of boxes) row.hidden = !label.toLowerCase().includes(query);
  };

  const actions = document.createElement("div");
  actions.className = "af-btns";
  const ok = document.createElement("button");
  ok.className = "xl-btn xl-btn-primary";
  ok.textContent = "确定";
  const cancel = document.createElement("button");
  cancel.type = "button";
  cancel.className = "xl-btn";
  cancel.textContent = "取消";
  actions.append(ok, cancel);
  form.append(searchBox, list, actions);
  cancel.onclick = () => { closeMenus(root); anchor.focus({ preventScroll: true }); };
  form.onsubmit = (event) => {
    event.preventDefault();
    closeMenus(root);
    opts.onFilter(all.checked ? null : chosen);
  };

  const rect = anchor.getBoundingClientRect();
  openMenu(root, rect.left, rect.bottom + 2, [
    { label: "升序", icon: "sortAsc", run: () => opts.onSort("asc") },
    { label: "降序", icon: "sortDesc", run: () => opts.onSort("desc") },
    { label: "按颜色排序" }, null,
    { label: "从“" + opts.label + "”中清除筛选", icon: "clear", run: opts.selected ? () => opts.onFilter(null) : undefined },
    { label: "按颜色筛选" },
    { label: numeric ? "数字筛选" : "文本筛选" }
  ], form);
}

const VIEWS = [
  ["", "全部", ""],
  ["lastpost", "最新", "&orderby=lastpost"],
  ["heat", "热门", "&orderby=heats"],
  ["hot", "热帖", ""],
  ["digest", "精华", "&digest=1"]
];

export function forumFilterLabel(url: string): string {
  const filter = new URL(url, FORUM_INDEX_URL).searchParams.get("filter");
  return VIEWS.find(([name]) => name === filter)?.[1] ?? "全部";
}

export function openForumFilter(root: HTMLElement, anchor: HTMLElement, fid: string, url: string, onNavigate: (url: string) => void): void {
  const current = forumFilterLabel(url);
  const rect = anchor.getBoundingClientRect();
  openMenu(root, rect.left, rect.bottom + 2, VIEWS.map(([name, label, extra]) => ({
    label, icon: label === current ? "check" : undefined,
    run: () => onNavigate(name
      ? FORUM_INDEX_URL + "?mod=forumdisplay&fid=" + encodeURIComponent(fid) + "&filter=" + name + extra
      : new URL("/forum-" + encodeURIComponent(fid) + "-1.html", FORUM_INDEX_URL).href)
  })));
}
