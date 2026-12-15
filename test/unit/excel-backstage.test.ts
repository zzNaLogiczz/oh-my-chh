import ExcelJS from "exceljs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openBackstage } from "../../src/remake/excel/app/backstage";
import { parseCsv } from "../../src/remake/excel/options/importer";
import { mountOptionsPage } from "../../src/remake/excel/options/options";
import { EXCEL_PREFS_KEY, EXCEL_WORKBOOK_KEY } from "../../src/remake/excel/prefs";
import type { WorkbookModel } from "../../src/remake/excel/workbook/model";
import { EXCEL_WORKBOOK_INFO_KEY } from "../../src/remake/excel/workbook/store";

const visit = { title: "示例版块", kind: "thread-list", url: "https://example.test/forum" };
let storage: Record<string, unknown>;
const onWorkbook = vi.fn();
const onOriginal = vi.fn();
const onOptions = vi.fn();
const onNavigate = vi.fn();
function open(page: "info" | "open", workbook: WorkbookModel | null = null) {
  openBackstage(document.body, {
    page, workbook, displayName: "周报.xlsx", bossKey: "Ctrl+KeyK", recent: [visit],
    onWorkbook, onNavigate, onOriginal, onOptions
  });
}

function select(name: string, contents: ArrayBuffer) {
  const input = document.querySelector<HTMLInputElement>(".xl-backstage input")!;
  const file = new File([contents], name);
  Object.defineProperty(file, "arrayBuffer", { value: async () => contents });
  Object.defineProperty(input, "files", { value: [file], configurable: true });
  input.dispatchEvent(new Event("change"));
}

const encode = (s: string) => new TextEncoder().encode(s).buffer as ArrayBuffer;

beforeEach(() => {
  storage = {};
  vi.stubGlobal("chrome", { storage: { local: {
    get: async (key: string) => ({ [key]: storage[key] }),
    set: vi.fn(async (items: Record<string, unknown>) => Object.assign(storage, items)),
    remove: async (keys: string[]) => { for (const key of keys) delete storage[key]; }
  } } });
});
afterEach(() => {
  document.body.replaceChildren();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe("Excel Backstage", () => {
  it("forwards middle clicks and modifier keys from the original-page command", () => {
    for (const event of [new MouseEvent("auxclick", { button: 1 }), new MouseEvent("click", { metaKey: true })]) {
      open("info");
      document.querySelector('[data-command="open-original"]')!.dispatchEvent(event);
      expect(onOriginal).toHaveBeenLastCalledWith(event);
      expect(document.querySelector(".xl-backstage")).toBeNull();
    }
  });

  it("shows file properties, opens options and forwards the original-page command", () => {
    open("info");
    const buttons = [...document.querySelectorAll<HTMLButtonElement>(".bs-nav .bi")];
    expect(buttons.map((b) => b.textContent)).toEqual(["信息", "新建", "打开", "另存为", "打印", "共享", "导出", "关闭", "账户", "选项"]);
    expect(document.body.textContent).toContain("周报.xlsx");
    expect(document.body.textContent).toContain("Ctrl+K");
    buttons.at(-1)!.click();
    expect(onOptions).toHaveBeenCalledOnce();
    document.querySelector<HTMLButtonElement>('[data-command="open-original"]')!.click();
    expect(onOriginal).toHaveBeenCalledOnce();
    expect(document.querySelector(".xl-backstage")).toBeNull();
  });

  it("switches to Open and navigates to the selected recent page", () => {
    open("info");
    [...document.querySelectorAll<HTMLButtonElement>(".bs-nav .bi")].find((b) => b.textContent === "打开")!.click();
    const button = document.querySelector<HTMLButtonElement>(".bs-recent button")!;
    expect(button.textContent).toContain(visit.title);
    button.click();
    expect(onNavigate).toHaveBeenCalledWith(visit.url);
    expect(document.querySelector(".xl-backstage")).toBeNull();
  });

  it("imports an actual xlsx through the same pipeline as options and removes it", async () => {
    const wb = new ExcelJS.Workbook();
    wb.addWorksheet("本周").getCell("A1").value = "周一";
    open("open");
    select("数据.xlsx", await wb.xlsx.writeBuffer() as ArrayBuffer);
    await vi.waitFor(() => expect(onWorkbook).toHaveBeenCalledOnce());
    const model = storage[EXCEL_WORKBOOK_KEY] as WorkbookModel;
    expect(model.sheets[0].cells[0].text).toBe("周一");
    expect(chrome.storage.local.set).toHaveBeenCalledOnce();
    expect(storage[EXCEL_PREFS_KEY]).toMatchObject({ displayName: "数据.xlsx" });
    expect(onWorkbook).toHaveBeenCalledWith(model, "数据.xlsx");
    open("open", model);
    document.querySelector<HTMLButtonElement>(".bs-remove")!.click();
    await vi.waitFor(() => expect(onWorkbook).toHaveBeenLastCalledWith(null, "周报.xlsx"));
    expect(storage[EXCEL_WORKBOOK_KEY]).toBeUndefined();
    expect(storage[EXCEL_WORKBOOK_INFO_KEY]).toBeUndefined();
  });

  it("rejects malformed CSV without replacing the workbook and lets the user try again", async () => {
    storage[EXCEL_WORKBOOK_KEY] = "original";
    open("open");
    select("broken.csv", encode('"未闭合'));
    await vi.waitFor(() => expect(document.querySelector(".bs-status")?.textContent).toContain("不支持"));
    expect(storage[EXCEL_WORKBOOK_KEY]).toBe("original");
    expect(onWorkbook).not.toHaveBeenCalled();
    select("明细.CSV", encode('\uFEFF编号,备注,金额\r\n001,"引号""和,\n换行",=A1\r\n'));
    await vi.waitFor(() => expect(onWorkbook).toHaveBeenCalledOnce());
    const sheet = (storage[EXCEL_WORKBOOK_KEY] as WorkbookModel).sheets[0];
    expect(sheet.cells.map((c) => c.text)).toEqual(["编号", "备注", "金额", "001", '引号"和,\n换行', "=A1"]);
    expect(sheet.cells.at(-1)?.formula).toBeUndefined();
    await mountOptionsPage(document.body);
    expect(document.querySelector(".opt-file-icon")?.textContent).toBe("CSV");
  });

  it("uses the workbook row and column limits for CSV too", async () => {
    const csv = Array(101).fill("列").join(",") + "\n值".repeat(1001);
    const model = await parseCsv(encode(csv), "大表.csv");
    expect(model.sheets[0]).toMatchObject({ truncated: true, rowCount: 1000, colCount: 100 });
  });
});
