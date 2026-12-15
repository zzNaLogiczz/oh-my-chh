import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderShell, type NavState } from "../../src/remake/excel/app/shell";

function setup() {
  const host = document.createElement("div");
  document.body.append(host);
  const opts = {
    title: "预算.xlsx", onRibbonTab: vi.fn(), onFileCommand: vi.fn(), onImagesToggle: vi.fn(),
    onSheetSelect: vi.fn(), onSearch: vi.fn(), onGoto: vi.fn(), onAction: vi.fn(), onNewSheet: vi.fn()
  };
  const shell = renderShell(host, opts);
  const get = <T extends HTMLElement = HTMLButtonElement>(selector: string) => host.querySelector<T>(selector)!;
  return { host, shell, opts, get };
}

const thread: NavState = {
  canBack: true, canForward: false, parent: null, isThread: true, unread: 3,
  page: 2, lastPage: 4, totalPages: 8
};

beforeEach(() => {
  // Node 25 的全局 localStorage 会遮住 jsdom 的实现。
  vi.stubGlobal("localStorage", sessionStorage);
});

afterEach(() => {
  document.body.replaceChildren();
  sessionStorage.removeItem("omchhExcel:zoom");
  vi.unstubAllGlobals();
});

describe("Excel v2 shell", () => {
  it("passes modifier clicks and middle clicks only to browser actions", () => {
    const { shell, get } = setup();
    const original = vi.fn(), back = vi.fn();
    shell.setMessage({ type: "protected", title: "受保护的视图", text: "", buttons: [
      { label: "在浏览器中打开", fn: original, middle: true }, { label: "返回", fn: back }
    ] });
    const button = get(".mb-btn");
    button.dispatchEvent(new MouseEvent("click", { ctrlKey: true }));
    button.dispatchEvent(new MouseEvent("auxclick", { button: 1 }));
    button.dispatchEvent(new MouseEvent("auxclick", { button: 2 }));
    get(".mb-btn + .mb-btn").dispatchEvent(new MouseEvent("auxclick", { button: 1 }));
    expect(original).toHaveBeenCalledTimes(2);
    expect(original.mock.calls[0][0].ctrlKey).toBe(true);
    expect(original.mock.calls[1][0].button).toBe(1);
    expect(back).not.toHaveBeenCalled();
  });

  it("uses contextual SVG commands and only displays forum state on forum sheets", () => {
    const { shell, get, opts } = setup();
    shell.setNav(thread);
    expect(get(".sb-remind").hidden).toBe(false);
    expect(get(".sb-remind").textContent).toBe("提醒：3 条未读");
    expect(get<HTMLInputElement>("#pgInput").value).toBe("2–4");
    get('[data-tab="review"]').click();
    expect(get('[data-act="onlyAuthor"]').closest<HTMLElement>(".rg")!.hidden).toBe(false);
    expect(get('[data-act="onlyAuthor"]').disabled).toBe(false);
    shell.setPicture({ index: 0, count: 3, mode: "auto" });
    expect(get('[data-act="picFit"]').getAttribute("aria-pressed")).toBe("false");
    expect(get(".is-ctx").classList.contains("is-active")).toBe(true);
    expect(get('[data-act="picPrev"]').disabled).toBe(true);
    const next = get('[data-act="picNext"]');
    expect(next.querySelector("svg path")?.getAttribute("vector-effect")).toBe("non-scaling-stroke");
    next.click();
    expect(opts.onAction).toHaveBeenCalledWith("picNext", next);
    shell.setPicture({ index: 2, count: 3, mode: "fit" });
    expect(get('[data-act="picFit"]').getAttribute("aria-pressed")).toBe("true");
    expect(next.disabled).toBe(true);
    shell.setPicture(null);
    expect(get(".is-ctx").hidden).toBe(true);
    expect(get(".tab.is-active").dataset.tab).toBe("review");
    shell.setNav(null);
    expect(get(".sb-remind").hidden).toBe(true);
    expect(get('[data-act="onlyAuthor"]').closest<HTMLElement>(".rg")!.hidden).toBe(true);
    expect(get('[data-act="newComment"]').disabled).toBe(true);
  });

  it("uses the title-bar 批注 button only for the reading pane, like Excel, and moves reminders to the status bar", () => {
    const { shell, get, opts } = setup();
    const btn = get("#commentsBtn");
    shell.setNav({ ...thread, isThread: false });
    expect(btn.disabled).toBe(true);
    btn.click();
    expect(opts.onAction).not.toHaveBeenCalled();
    shell.setNav(thread);
    shell.setReading(false, false);
    expect(btn.disabled).toBe(false);
    expect(btn.getAttribute("aria-pressed")).toBe("false");
    expect(btn.title).toBe("显示批注窗格");
    btn.click();
    expect(opts.onAction).toHaveBeenLastCalledWith("togglePane", btn);
    shell.setReading(false, true);
    expect(btn.getAttribute("aria-pressed")).toBe("true");
    // 页面布局里没有窗格：回到普通视图，窗格随之打开。
    shell.setReading(true, true);
    btn.click();
    expect(opts.onAction).toHaveBeenLastCalledWith("viewNormal", btn);
    expect(opts.onAction).not.toHaveBeenCalledWith("notice", expect.anything());
    const remind = get(".sb-remind");
    remind.click();
    expect(opts.onAction).toHaveBeenLastCalledWith("notice", remind);
    shell.setNav(null);
    expect(remind.hidden).toBe(true);
    expect(btn.disabled).toBe(false);
  });

  it("updates the view toggles and delegates grid layout changes", () => {
    const { shell, get, opts } = setup();
    shell.setActiveTab("view");
    get('[data-pref="formulaBar"]').click();
    expect(shell.root.classList.contains("no-fbar")).toBe(true);
    get('[data-pref="headings"]').click();
    expect(shell.root.classList.contains("no-heads")).toBe(true);
    const freeze = get('[data-act="freeze"]');
    freeze.click();
    expect(shell.root.classList.contains("no-freeze")).toBe(true);
    expect(opts.onAction).toHaveBeenCalledWith("freeze", freeze);
    shell.setActiveTab("layout");
    expect(get<HTMLInputElement>('[data-pref="headings"]').checked).toBe(false);
  });

  it.each(["protected", "warn", "info", "error"] as const)("renders and closes a %s message safely", (type) => {
    const { shell, get } = setup();
    const fn = vi.fn(), onClose = vi.fn();
    shell.setMessage({ type, title: "提示", text: "<img src=x>", buttons: [{ label: "操作", fn, primary: true }], onClose });
    expect(get("#msgbar .mb-" + type).textContent).toContain("<img src=x>");
    expect(get("#msgbar svg")).not.toBeNull();
    expect(get("#msgbar img")).toBeNull();
    get("#msgbar .is-primary").click();
    expect(fn).toHaveBeenCalledOnce();
    get("#msgbar .mb-x").click();
    expect(onClose).toHaveBeenCalledOnce();
    expect(get("#msgbar").childElementCount).toBe(0);
  });

  it("keeps query and reference input independent, including IME submission and switching sheets", () => {
    const { shell, get, opts } = setup();
    shell.focusSearch();
    const query = get<HTMLInputElement>("#q");
    expect(document.activeElement).toBe(query);
    query.value = "  示例  ";
    query.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", isComposing: true }));
    expect(opts.onSearch).not.toHaveBeenCalled();
    query.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    expect(opts.onSearch).toHaveBeenCalledWith("示例");
    const draft = shell.getSearch();
    shell.setSheets(["汇总", "Sheet1"], 0);
    expect(query.value).toBe("");
    shell.setSearch(draft);
    expect(query.value).toBe("  示例  ");
    get(".st-add").click();
    expect(opts.onNewSheet).toHaveBeenCalledOnce();
    shell.setFormula("A3", "1,234.50");
    expect(get(".sb-agg").textContent).toContain("1,234.50");
    const ref = get<HTMLInputElement>("#nameBox");
    ref.value = "#21";
    ref.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    expect(opts.onGoto).toHaveBeenCalledWith("#21");
    shell.setFormula("A4", "正文");
    expect(get(".sb-agg").textContent).toBe("");
  });

  it("keeps the sheet available while busy and persists zoom across app instances", () => {
    const { shell, get, opts } = setup();
    const sheet = document.createElement("div");
    shell.body.append(sheet);
    shell.setBusy("预算");
    expect(shell.root.classList.contains("is-busy")).toBe(true);
    expect(get(".sb-mode").textContent).toContain("正在打开");
    expect(sheet.isConnected).toBe(true);
    shell.setBusy(null);
    expect(get(".sb-mode").textContent).toBe("就绪");
    const zoom = get<HTMLInputElement>(".sb-zoom input");
    zoom.value = "130";
    zoom.dispatchEvent(new Event("input"));
    expect(opts.onAction).toHaveBeenCalledWith("zoom", zoom);
    expect(shell.root.style.getPropertyValue("--z")).toBe("1.3");
    expect(setup().get(".sb-zoom span").textContent).toBe("130%");
  });
});
