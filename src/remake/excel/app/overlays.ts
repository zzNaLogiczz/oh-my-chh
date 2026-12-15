import { icon } from "./icons";
import { enableMiddleClick } from "./shell";

export function toast(root: HTMLElement, message: string): void {
  root.querySelector(".xl-toast")?.remove();
  const note = document.createElement("div");
  note.className = "xl-toast";
  note.setAttribute("role", "status");
  note.textContent = message;
  root.append(note);
  window.setTimeout(() => note.remove(), 2200);
}

export interface MenuItem {
  label: string;
  icon?: string;
  shortcut?: string;
  middle?: boolean;
  run?: (event: MouseEvent) => void;
}

/**
 * 焦点离开浮层时关闭它。Chrome 移除含焦点的节点时会同步派发 focusout，
 * 若在处理函数里立刻再 remove，外层那次移除会抛 NotFoundError，菜单项的动作随之中断；
 * 所以关闭推迟到微任务，此时外层移除已经完成。
 */
export function dismissOnFocusOut(menu: HTMLElement): void {
  menu.addEventListener("focusout", (event) => {
    if (menu.contains(event.relatedTarget as Node | null)) return;
    queueMicrotask(() => menu.remove());
  });
}

export function closeMenus(root: HTMLElement): void {
  root.querySelectorAll(".xl-menu, .xl-card-menu, .xl-filter-menu").forEach((menu) => menu.remove());
}

function place(node: HTMLElement, x: number, y: number): void {
  node.style.left = Math.max(0, Math.min(x, window.innerWidth - node.offsetWidth)) + "px";
  node.style.top = Math.max(0, Math.min(y, window.innerHeight - node.offsetHeight)) + "px";
}

export function openMenu(root: HTMLElement, x: number, y: number, items: (MenuItem | null)[], filter?: HTMLFormElement): void {
  closeMenus(root);
  const menu = document.createElement("div");
  menu.className = filter ? "xl-menu xl-filter-menu" : "xl-menu";
  menu.setAttribute("role", filter ? "dialog" : "menu");
  // 点击复选框的文字或菜单留白时，焦点仍在浮层内，不能提前触发 focusout 关闭。
  menu.tabIndex = -1;
  for (const item of items) {
    if (!item) {
      const sep = document.createElement("div");
      sep.className = "sep";
      menu.append(sep);
      continue;
    }
    const button = document.createElement("button");
    button.className = "mi";
    if (!filter) button.setAttribute("role", "menuitem");
    button.disabled = !item.run;
    const symbol = document.createElement("span");
    symbol.className = "ic";
    if (item.icon) symbol.append(icon(item.icon));
    button.append(symbol, item.label);
    if (item.shortcut) {
      const key = document.createElement("span");
      key.className = "kb";
      key.textContent = item.shortcut;
      button.append(key);
    }
    const run = (event: MouseEvent) => { menu.remove(); item.run?.(event); };
    button.onclick = run;
    if (item.middle) enableMiddleClick(button, run);
    menu.append(button);
  }
  if (filter) {
    menu.setAttribute("aria-label", filter.getAttribute("aria-label") ?? "筛选");
    menu.append(filter);
  }
  root.append(menu);
  place(menu, x, y);
  const enabled = [...menu.querySelectorAll<HTMLButtonElement>(".mi:enabled")];
  (filter?.querySelector("input") ?? enabled[0])?.focus({ preventScroll: true });
  menu.onkeydown = (event) => {
    if (filter?.contains(event.target as Node)) return;
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const index = enabled.indexOf(document.activeElement as HTMLButtonElement);
    enabled[(index + (event.key === "ArrowDown" ? 1 : -1) + enabled.length) % enabled.length]?.focus();
  };
  dismissOnFocusOut(menu);
}

export function openDialog(host: HTMLElement, label: string, width = 420) {
  host.querySelector(".xl-dialog")?.remove();
  const previous = document.activeElement;
  const dialog = document.createElement("div");
  dialog.className = "xl-dialog";
  dialog.style.width = `min(${width}px, 100vw)`;
  dialog.setAttribute("role", "dialog");
  dialog.setAttribute("aria-label", label);
  const title = document.createElement("div");
  title.className = "xl-dialog-title";
  const closeX = document.createElement("button");
  closeX.setAttribute("aria-label", "关闭");
  closeX.append(icon("close"));
  title.append(label, closeX);
  const body = document.createElement("div");
  body.className = "xl-dialog-body";
  dialog.append(title, body);
  (host.querySelector(".xl-body") ?? host).append(dialog);

  const close = () => {
    dialog.remove();
    if (previous instanceof HTMLElement) previous.focus({ preventScroll: true });
  };
  closeX.onclick = close;
  dialog.onkeydown = (event) => {
    if (!event.isComposing && event.key === "Escape") { event.preventDefault(); close(); }
  };
  // 指针捕获跟着标题栏释放，老板键在拖动途中移除对话框也不会留下全局监听。
  title.onpointerdown = (event) => {
    if (event.button !== 0 || closeX.contains(event.target as Node)) return;
    const rect = dialog.getBoundingClientRect();
    const dx = event.clientX - rect.left, dy = event.clientY - rect.top;
    title.setPointerCapture(event.pointerId);
    title.onpointermove = (move) => {
      dialog.style.position = "fixed";
      dialog.style.right = "auto";
      place(dialog, move.clientX - dx, move.clientY - dy);
    };
    title.onlostpointercapture = () => { title.onpointermove = null; };
  };
  return { body, close };
}
