import { openDialog } from "./overlays";
import { scrollToReveal } from "./scroll";

export interface FindTarget {
  where: string;
  value: string;
  go(): void;
}

export function searchUrl(keyword: string): string {
  return `https://www.chiphell.com/search.php?mod=forum&srchtxt=${encodeURIComponent(keyword)}&searchsubmit=yes`;
}

function row(label: string, control: HTMLInputElement | HTMLSelectElement): HTMLLabelElement {
  const wrapper = document.createElement("label");
  wrapper.className = "xl-dialog-row";
  wrapper.append(label, control);
  return wrapper;
}

function button(label: string, run?: () => void, primary = false): HTMLButtonElement {
  const node = document.createElement("button");
  node.className = primary ? "xl-btn xl-btn-primary" : "xl-btn";
  node.textContent = label;
  if (run) node.onclick = run;
  else node.disabled = true;
  return node;
}

function onEnter(input: HTMLElement, run: () => void): void {
  input.onkeydown = (event) => {
    if (event.key !== "Enter" || event.isComposing) return;
    event.preventDefault();
    run();
  };
}

export function openFindDialog(
  host: HTMLElement, onSubmit: (keyword: string) => void, targets?: () => FindTarget[], isThread = false
): () => void {
  const { body, close } = openDialog(host, "查找和替换", 500);
  const tabs = document.createElement("div");
  tabs.className = "xl-dialog-tabs";
  const find = document.createElement("span");
  find.textContent = "查找(D)";
  tabs.append(find, button("替换(P)"));

  const input = document.createElement("input");
  input.autocomplete = "off";
  const scope = document.createElement("select");
  scope.add(new Option("工作表", "sheet"));
  scope.add(new Option("工作簿", "book"));
  scope.options[0].disabled = !targets;
  if (!targets) scope.value = "book";

  const hint = document.createElement("div");
  hint.className = "xl-dialog-hint";
  const results = document.createElement("div");
  results.className = "xl-find-results";
  const footer = document.createElement("div");
  footer.className = "xl-dialog-foot";
  footer.setAttribute("role", "status");
  let hits: FindTarget[] = [];
  let index = -1;
  let query = "";

  function reset(): void {
    hint.textContent = scope.value === "book" ? "工作簿：搜索整个论坛（等同标题栏搜索框）"
      : isThread ? "工作表：在本帖已加载的楼层里找" : "工作表：在当前表格里找";
    query = "";
    hits = [];
    index = -1;
    results.hidden = true;
    results.replaceChildren();
    footer.textContent = "";
  }

  function activate(i: number): void {
    const rows = results.querySelector("tbody")!.rows;
    rows[index]?.classList.remove("is-on");
    index = i;
    const hit = rows[i];
    hit.classList.add("is-on");
    results.scrollTop = scrollToReveal(hit.offsetTop, hit.offsetHeight, results.scrollTop,
      results.clientHeight, results.querySelector("thead")!.offsetHeight);
    hits[i].go();
    footer.textContent = `第 ${i + 1} / ${hits.length} 个`;
    input.focus({ preventScroll: true });
  }

  function findAll(keyword: string): void {
    reset();
    query = keyword.toLowerCase();
    const table = document.createElement("table");
    const head = table.createTHead().insertRow();
    for (const label of ["位置", "值"]) {
      const th = document.createElement("th");
      th.textContent = label;
      head.append(th);
    }
    const tbody = table.createTBody();
    for (const target of targets?.() ?? []) {
      const pos = target.value.toLowerCase().indexOf(query);
      if (pos < 0) continue;
      const i = hits.push(target) - 1;
      const tr = tbody.insertRow();
      const location = document.createElement("button");
      location.textContent = target.where;
      tr.insertCell().append(location);
      // 正文可能有几千字，命中在段尾时也要能在结果表里看到关键词。
      const start = Math.max(0, pos - 12);
      tr.insertCell().textContent = (start ? "…" : "") + target.value.slice(start, pos + query.length + 40);
      tr.onclick = () => activate(i);
    }
    if (hits.length) {
      results.replaceChildren(table);
      results.hidden = false;
      results.scrollTop = 0;
    }
    footer.textContent = hits.length ? `${hits.length} 个单元格被找到` : "找不到正在搜索的数据";
  }

  function run(next: boolean): void {
    const keyword = input.value.trim();
    if (!keyword) { reset(); input.focus(); return; }
    if (scope.value === "book") { close(); onSubmit(keyword); return; }
    if (!next || !hits.length || query !== keyword.toLowerCase()) findAll(keyword);
    if (next && hits.length) activate((index + 1) % hits.length);
    else input.focus();
  }

  const actions = document.createElement("div");
  actions.className = "xl-dialog-actions";
  actions.append(button("查找全部(I)", () => run(false)), button("查找下一个(F)", () => run(true), true), button("关闭", close));
  body.append(tabs, row("查找内容(N):", input), row("范围(H):", scope), hint, actions, results, footer);
  scope.onchange = input.oninput = reset;
  onEnter(input, () => run(true));
  reset();
  input.focus();
  return close;
}

export function openGotoDialog(
  host: HTMLElement, goto: (ref: string) => void, current = "", targets?: () => FindTarget[]
): () => void {
  const { body, close } = openDialog(host, "定位", 380);
  const input = document.createElement("input");
  input.placeholder = "楼层号或单元格地址，如 12 或 C20";
  input.value = current;
  const submit = () => {
    const ref = input.value.trim();
    if (!ref) { input.focus(); return; }
    close();
    goto(ref);
  };

  const list = document.createElement("select");
  list.className = "xl-goto-list";
  list.setAttribute("aria-label", "定位");
  list.size = 8;
  const seen = new Set<string>();
  for (const target of targets?.() ?? []) {
    const ref = target.where.match(/^(?:#\d+|[A-Z]+\d+)/i)?.[0];
    if (!ref || seen.has(ref)) continue;
    seen.add(ref);
    list.add(new Option(target.where + "　" + target.value.slice(0, 40), ref));
  }
  if (list.length) {
    list.onchange = () => { input.value = list.value; };
    list.ondblclick = submit;
    onEnter(list, submit);
    body.append("定位:", list);
  }
  const actions = document.createElement("div");
  actions.className = "xl-dialog-actions";
  actions.append(button("定位条件(S)…"), button("确定", submit, true), button("取消", close));
  body.append(row("引用位置(R):", input), actions);
  onEnter(input, submit);
  input.focus();
  input.select();
  return close;
}
