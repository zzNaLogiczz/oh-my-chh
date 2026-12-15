import ExcelJS from "exceljs";
import { loadExcelPrefs } from "../prefs";
import { MAX_COLS, MAX_ROWS, WorkbookTooLargeError, type WorkbookModel } from "../workbook/model";
import { normalizeWorkbook } from "../workbook/normalize";
import { saveWorkbook } from "../workbook/store";
import { normalizeXlsxPackage, NotXlsxError } from "./ooxml";

// 导入失败时给用户看的中文原因；技术细节只写进控制台
const READ_FAILED = "无法读取该文件，请重试";
const NOT_XLSX = "这不是 .xlsx 文件，请在 Excel 中另存为 .xlsx 后再导入";
const UNSUPPORTED_FORMAT = "文件含有不支持的格式，请不要上传包含复杂格式的 Excel";
const SAVE_FAILED = "保存失败，请重试";

export interface OptionsDeps {
  readFile?: (file: File) => Promise<ArrayBuffer>;
  loadWorkbookFile?: (buffer: ArrayBuffer, fileName: string) => Promise<WorkbookModel>;
}

async function parseXlsx(buffer: ArrayBuffer, fileName: string): Promise<WorkbookModel> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await normalizeXlsxPackage(buffer));
  return normalizeWorkbook(wb, fileName);
}

// CSV 按文本导入，保留编号前导零、双引号转义和引号中的换行；不执行公式。
// 只多读一行一列，让规范化管线沿用现有的截断提示。
export async function parseCsv(buffer: ArrayBuffer, fileName: string): Promise<WorkbookModel> {
  let text: string;
  try { text = new TextDecoder("utf-8", { fatal: true }).decode(buffer); }
  catch { text = new TextDecoder("gb18030", { fatal: true }).decode(buffer); }
  if (!text || text.includes("\0")) throw new Error("无效的 CSV 文件");
  const wb = new ExcelJS.Workbook();
  const sheet = wb.addWorksheet("Sheet1");
  const field = /(?:"((?:[^"]|"")*)"|([^",\r\n]*))(,|\r\n?|\n|$)/y;
  let row: string[] = [];
  while (field.lastIndex < text.length && sheet.rowCount <= MAX_ROWS) {
    const cell = field.exec(text);
    if (!cell) throw new Error("CSV 引号格式错误");
    if (row.length <= MAX_COLS) row.push(cell[1]?.replaceAll('""', '"') ?? cell[2]);
    if (cell[3] === "," && field.lastIndex < text.length) continue;
    if (cell[3] === "," && row.length <= MAX_COLS) row.push("");
    sheet.addRow(row);
    row = [];
  }
  return normalizeWorkbook(wb, fileName);
}

export async function importWorkbook(file: File, deps: OptionsDeps = {}): Promise<WorkbookModel> {
  const readFile = deps.readFile ?? ((source: File) => source.arrayBuffer());
  const loadFile = deps.loadWorkbookFile ?? parseXlsx;
  let buffer: ArrayBuffer;
  try {
    buffer = await readFile(file);
  } catch (error) {
    throw new Error(READ_FAILED, { cause: error });
  }
  let model: WorkbookModel;
  try {
    model = await loadFile(buffer, file.name);
    if (!model.sheets.length) throw new Error("没有可见的工作表");
  } catch (error) {
    const message = loadFile === parseCsv ? "不支持的 CSV 格式，请检查文件编码和引号" : UNSUPPORTED_FORMAT;
    throw new Error(error instanceof NotXlsxError ? NOT_XLSX : message, { cause: error });
  }
  try {
    await saveWorkbook(model, { ...(await loadExcelPrefs()), displayName: file.name });
    return model;
  } catch (error) {
    throw new Error(error instanceof WorkbookTooLargeError ? `文件过大：${error.message}` : SAVE_FAILED, { cause: error });
  }
}
