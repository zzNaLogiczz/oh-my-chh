import { afterEach, describe, expect, it, vi } from "vitest";
import { createExcelApp, type ExcelAppHandle } from "../../src/remake/excel/app/app";
import { renderCommentsPane } from "../../src/remake/excel/app/comments";
import { createImageVisibility } from "../../src/remake/excel/app/image-visibility";
import { createWorkbookView } from "../../src/remake/excel/app/workbook-view";
import type { Post, ThreadDetailPage } from "../../src/remake/excel/model";
import { parsePage } from "../../src/remake/excel/parse";
import { DEFAULT_EXCEL_PREFS } from "../../src/remake/excel/prefs";
import type { HostToApp } from "../../src/remake/excel/protocol";
import { FIXTURE_BASE as base, loadExcelFixture as fixture } from "./helpers/excel-fixtures";

/**
 * Chrome 移除含焦点的节点时会同步派发 blur / focusout；处理函数里若再移除同一节点，
 * 外层移除抛 NotFoundError。jsdom 不这样做，这里照 Chrome 补上，菜单和编辑框才测得出来。
 */
function emulateChromeBlurOnRemove() {
  const remove = Element.prototype.remove;
  vi.spyOn(Element.prototype, "remove").mockImplementation(function (this: Element) {
    const parent = this.parentNode;
    const focused = document.activeElement;
    if (parent && focused instanceof HTMLElement && this.contains(focused)) {
      focused.dispatchEvent(new FocusEvent("blur", { relatedTarget: null }));
      focused.dispatchEvent(new FocusEvent("focusout", { bubbles: true, relatedTarget: null }));
      if (this.parentNode !== parent) throw new DOMException("The node to be removed is no longer a child of this node.", "NotFoundError");
    }
    remove.call(this);
  });
}

/** 真实点击：按下时焦点先落到按钮上，再派发 click。 */
function press(button: HTMLElement): void {
  button.focus();
  button.click();
}

let app: ExcelAppHandle | undefined;
afterEach(() => {
  app?.destroy();
  app = undefined;
  vi.restoreAllMocks();
  document.body.replaceChildren();
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

describe("menus and editors survive Chrome's blur-on-remove", () => {
  it("runs grid context-menu commands such as 查看作者资料 and 只看该作者", async () => {
    emulateChromeBlurOnRemove();
    vi.stubGlobal("localStorage", sessionStorage);
    const root = document.createElement("div");
    document.body.append(root);
    const send = vi.fn();
    const port = { postMessage: send } as unknown as MessagePort;
    app = createExcelApp(root, { port, prefs: { ...DEFAULT_EXCEL_PREFS, imagesDefault: "hide" }, workbook: null, openOptions: vi.fn() });
    const url = base + "thread-2925931-1-1.html";
    const page = parsePage(fixture("thread-table"), url) as ThreadDetailPage;
    const data: HostToApp = { type: "page", requestId: 1, url, page, entryId: 1, append: false, canBack: false };
    port.onmessage!(new MessageEvent("message", { data }));
    const author = page.posts[2]; // 第 6 行（r=5）是 3 楼
    const openMenu = () => {
      const td = document.querySelector<HTMLElement>('.xl-view:not([hidden]) td[data-r="5"][data-c="1"]')!;
      td.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, clientX: 80, clientY: 80 }));
      return (label: string) => [...document.querySelectorAll<HTMLElement>(".xl-menu .mi")].find((b) => b.textContent!.startsWith(label))!;
    };
    press(openMenu()("查看作者资料"));
    expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ type: "navigate", url: base + "space-uid-" + author.uid + ".html" }));
    await Promise.resolve();
    expect(document.querySelector(".xl-menu")).toBeNull();
    press(openMenu()("只看该作者"));
    expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ type: "navigate", url: expect.stringContaining("authorid=" + author.uid) }));
  });

  it("runs comment-card menu commands", () => {
    emulateChromeBlurOnRemove();
    const post = (floor: number): Post => ({
      pid: String(floor), uid: String(100 + floor), author: "示例" + floor, avatar: null,
      floor, group: "会员", postedAt: "2026-12-15 10:00", blocks: [{ kind: "text", text: "内容" + floor }], locked: false
    });
    const host = document.createElement("div");
    document.body.append(host);
    const onOpen = vi.fn(), onAuthor = vi.fn();
    renderCommentsPane(host, [post(1), post(2)], createImageVisibility("hide"), { onCardSelect: vi.fn(), onOpen, onAuthor });
    const item = (label: string) => {
      host.querySelector<HTMLElement>('[data-pid="2"] .xl-card-more')!.click();
      return [...host.querySelectorAll<HTMLElement>(".xl-card-menu button")].find((b) => b.textContent!.includes(label))!;
    };
    press(item("查看作者资料"));
    expect(onOpen).toHaveBeenCalledWith(base + "space-uid-102.html", expect.any(MouseEvent));
    press(item("只看该作者"));
    expect(onAuthor).toHaveBeenCalledWith("102");
  });

  it("cancels a workbook cell edit on Escape instead of committing it from the removal blur", () => {
    emulateChromeBlurOnRemove();
    const view = createWorkbookView(null, 0, vi.fn());
    document.body.append(view.element);
    view.ensureRendered();
    const grid = view.element.querySelector<HTMLElement>(".xl-grid")!;
    const selected = () => grid.querySelector<HTMLElement>("td.xl-sel")!;
    grid.dispatchEvent(new KeyboardEvent("keydown", { key: "x", bubbles: true }));
    const editor = view.element.querySelector<HTMLInputElement>(".xl-cell-editor")!;
    expect(document.activeElement).toBe(editor);
    editor.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(view.element.querySelector(".xl-cell-editor")).toBeNull();
    expect(selected().textContent).toBe("");
    grid.dispatchEvent(new KeyboardEvent("keydown", { key: "y", bubbles: true }));
    const again = view.element.querySelector<HTMLInputElement>(".xl-cell-editor")!;
    again.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(selected().textContent).toBe("y");
    expect(document.activeElement).toBe(grid);
  });
});
