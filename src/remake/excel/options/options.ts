// Excel 伪装皮肤的工作簿导入页：拖入 / 选择 .xlsx、查看当前工作簿、移除（快捷键与显示设置在工具栏弹窗里）
import { deleteWorkbook, loadWorkbookInfo, type WorkbookInfo } from "../workbook/store";
import { importWorkbook, type OptionsDeps } from "./importer";
export type { OptionsDeps } from "./importer";

const TEMPLATE = `
  <main class="opt">
    <h1 class="opt-title"><img class="opt-logo" src="../icons/chh-icon-48.png" alt="" width="24" height="24">导入工作簿</h1>
    <label class="opt-drop" id="drop-zone" for="excel-file">
      <span class="opt-drop-icon" aria-hidden="true"></span>
      <span class="opt-drop-main">拖入 .xlsx 或点击选择</span>
      <input id="excel-file" type="file" accept=".xlsx">
    </label>
    <section class="opt-current" id="workbook" hidden>
      <span class="opt-file-icon" aria-hidden="true">XLSX</span>
      <span class="opt-file">
        <span class="opt-file-name" id="workbook-name"></span>
        <span class="opt-file-meta" id="workbook-meta"></span>
      </span>
      <button id="delete-workbook" type="button" class="opt-remove">移除</button>
    </section>
    <div id="status" class="opt-status" role="status" aria-live="polite"></div>
  </main>`;

function renderWorkbook(root: HTMLElement, info: WorkbookInfo | null): void {
  const box = root.querySelector<HTMLElement>("#workbook")!;
  box.hidden = !info;
  if (!info) return;
  root.querySelector(".opt-file-icon")!.textContent = /\.csv$/i.test(info.fileName) ? "CSV" : "XLSX";
  root.querySelector("#workbook-name")!.textContent = info.fileName;
  const date = new Date(info.importedAt).toLocaleDateString("zh-CN");
  root.querySelector("#workbook-meta")!.textContent = `${info.sheetCount} 个工作表 · ${date}${info.truncated ? " · 超出 1000 行 × 100 列的部分已截断" : ""}`;
}

export async function mountOptionsPage(root: HTMLElement, deps: OptionsDeps = {}): Promise<void> {
  root.innerHTML = TEMPLATE;
  const status = (message: string, failed = false) => {
    const node = root.querySelector<HTMLElement>("#status")!;
    node.textContent = message;
    node.classList.toggle("is-error", failed);
  };
  renderWorkbook(root, await loadWorkbookInfo());

  const importFile = async (file: File) => {
    status(`正在读取 ${file.name}…`);
    try {
      await importWorkbook(file, deps);
    } catch (error) {
      console.warn("[oh-my-chh] 导入工作簿失败：", error);
      status(error instanceof Error ? error.message : "导入失败，请重试", true);
      return;
    }
    renderWorkbook(root, await loadWorkbookInfo());
    status(`已导入 ${file.name}`);
  };

  const input = root.querySelector<HTMLInputElement>("#excel-file")!;
  input.addEventListener("change", () => {
    const file = input.files?.[0];
    if (file) void importFile(file);
    input.value = "";
  });

  // 拖放：进入时高亮，放下即导入
  const zone = root.querySelector<HTMLElement>("#drop-zone")!;
  zone.addEventListener("dragover", (event) => { event.preventDefault(); zone.classList.add("is-over"); });
  zone.addEventListener("dragleave", () => zone.classList.remove("is-over"));
  zone.addEventListener("drop", (event) => {
    event.preventDefault();
    zone.classList.remove("is-over");
    const file = (event as DragEvent).dataTransfer?.files?.[0];
    if (file) void importFile(file);
  });

  root.querySelector<HTMLButtonElement>("#delete-workbook")!.addEventListener("click", () => {
    void deleteWorkbook().then(() => {
      renderWorkbook(root, null);
      status("已移除工作簿");
    });
  });
}
