import { afterEach, describe, expect, it, vi } from "vitest";
import { openFindDialog, openGotoDialog } from "../../src/remake/excel/app/find-dialog";

const query = <T extends HTMLElement = HTMLElement>(selector: string) => document.querySelector<T>(".xl-dialog " + selector)!;
const enter = (node: HTMLElement, isComposing = false) => node.dispatchEvent(
  new KeyboardEvent("keydown", { key: "Enter", bubbles: true, isComposing })
);
const targets = () => [
  { where: "#1 甲", value: "长文".repeat(100) + "黑胡桃", go: vi.fn() },
  { where: "#1 点评", value: "黑胡桃木", go: vi.fn() },
  { where: "#11 乙", value: "橡木和 <img src=x>Apple", go: vi.fn() }
];

afterEach(() => document.body.replaceChildren());

describe("find and goto dialogs", () => {
  it("searches loaded values, keeps long matches visible, cycles on Enter and lets a row select the floor", () => {
    const rows = targets();
    const submit = vi.fn();
    openFindDialog(document.body, submit, () => rows, true);
    const input = query<HTMLInputElement>("input");
    expect(document.activeElement).toBe(input);
    expect(query<HTMLSelectElement>("select").value).toBe("sheet");
    expect(query(".xl-dialog-hint").textContent).toContain("本帖已加载");
    expect(query<HTMLButtonElement>(".xl-dialog-tabs button").disabled).toBe(true);
    input.value = " 黑胡桃 ";
    query(".xl-dialog-actions button").click();
    expect(document.querySelectorAll(".xl-find-results tbody tr")).toHaveLength(2);
    expect(query("tbody td:nth-child(2)").textContent).toContain("黑胡桃");
    expect(query("tbody tr:last-child").textContent).toContain("#1 点评");
    expect(rows[0].go).not.toHaveBeenCalled();
    enter(input, true);
    expect(rows[0].go).not.toHaveBeenCalled();
    enter(input);
    expect(rows[0].go).toHaveBeenCalledOnce();
    query("tbody tr:last-child td:nth-child(2)").click();
    expect(rows[1].go).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(input);
    enter(input);
    expect(rows[0].go).toHaveBeenCalledTimes(2);
    expect(query("tr.is-on").textContent).toContain("甲");
    expect(submit).not.toHaveBeenCalled();
  });

  it("resets results on edit and reads newly loaded data without treating markup as HTML", () => {
    const rows = targets();
    openFindDialog(document.body, vi.fn(), () => rows);
    const input = query<HTMLInputElement>("input");
    input.value = "apple";
    enter(input);
    expect(query("tbody").textContent).toContain("<img src=x>Apple");
    expect(document.querySelector(".xl-find-results img")).toBeNull();
    input.value = "新内容";
    input.dispatchEvent(new Event("input"));
    expect(query(".xl-find-results").hidden).toBe(true);
    enter(input);
    expect(query('[role="status"]').textContent).toContain("找不到");
    rows.push({ where: "A5", value: "新内容", go: vi.fn() });
    enter(input);
    expect(rows[3].go).toHaveBeenCalledOnce();
  });

  it("switches to workbook scope for a single forum search, skipping blanks and IME confirmation", () => {
    const submit = vi.fn();
    const local = vi.fn(targets);
    openFindDialog(document.body, submit, local);
    const input = query<HTMLInputElement>("input");
    const scope = query<HTMLSelectElement>("select");
    scope.value = "book";
    scope.dispatchEvent(new Event("change"));
    expect(query(".xl-dialog-hint").textContent).toContain("整个论坛");
    enter(input);
    input.value = "  桌面  ";
    enter(input, true);
    expect(submit).not.toHaveBeenCalled();
    enter(input);
    expect(local).not.toHaveBeenCalled();
    expect(submit).toHaveBeenCalledExactlyOnceWith("桌面");
    expect(document.querySelector(".xl-dialog")).toBeNull();
  });

  it("lists each floor once and accepts a selected floor, typed address or floor number", () => {
    const go = vi.fn();
    openGotoDialog(document.body, go, "C4", targets);
    const input = query<HTMLInputElement>("input");
    expect(input.value).toBe("C4");
    expect(input.selectionEnd).toBe(2);
    const list = query<HTMLSelectElement>(".xl-goto-list");
    expect(list.options).toHaveLength(2);
    list.value = "#11";
    list.dispatchEvent(new Event("change"));
    list.dispatchEvent(new MouseEvent("dblclick"));
    expect(go).toHaveBeenCalledWith("#11");
    expect(document.querySelector(".xl-dialog")).toBeNull();
    for (const ref of [" B10 ", " 5 "]) {
      openGotoDialog(document.body, go);
      const field = query<HTMLInputElement>("input");
      field.value = ref;
      enter(field, true);
      expect(document.activeElement).toBe(field);
      enter(field);
      expect(go).toHaveBeenLastCalledWith(ref.trim());
    }
  });

  it("cancels with Escape without navigating, restores focus and keeps at most one dialog", () => {
    const go = vi.fn();
    const trigger = document.createElement("button");
    document.body.append(trigger);
    trigger.focus();
    openGotoDialog(document.body, go);
    query("input").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(document.activeElement).toBe(trigger);
    expect(go).not.toHaveBeenCalled();
    openFindDialog(document.body, go, targets);
    openGotoDialog(document.body, go);
    expect(document.querySelectorAll(".xl-dialog")).toHaveLength(1);
    query(".xl-dialog-actions button:last-child").click();
    expect(document.querySelector(".xl-dialog")).toBeNull();
    expect(go).not.toHaveBeenCalled();
  });
});
