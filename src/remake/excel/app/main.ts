// iframe 入口：等待宿主握手拿到私有端口，再读取本机偏好与工作簿启动 Excel 应用
import { excelWindowTitle, loadExcelPrefs } from "../prefs";
import { APP_CONNECT, ORIGINAL_CONNECT } from "../protocol";
import { loadWorkbook } from "../workbook/store";
import { createExcelApp } from "./app";

let connected = false;

window.addEventListener("message", (event: MessageEvent) => {
  // 只认第一条握手：之后页面脚本再发的消息一律忽略
  const original = event.data === ORIGINAL_CONNECT;
  if (connected || (!original && event.data !== APP_CONNECT) || event.ports.length !== 1) return;
  connected = true;
  const port = event.ports[0];
  void (async () => {
    const [prefs, workbook] = await Promise.all([loadExcelPrefs(), loadWorkbook()]);
    const root = document.getElementById("root");
    if (!root) return;
    createExcelApp(root, {
      port,
      original,
      prefs,
      workbook,
      openOptions: () => { void chrome.runtime.openOptionsPage(); }
    });
    // 原网页可能在前一次遮盖期间导入过工作簿，宿主的轻量监听仍持有旧文件名。
    if (original) port.postMessage({ type: "title", title: excelWindowTitle(prefs) });
    port.postMessage({ type: "ready" });
  })();
});
