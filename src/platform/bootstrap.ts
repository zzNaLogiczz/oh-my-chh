// 内容脚本入口：读取皮肤设置。原版皮肤不改动页面；Excel 伪装皮肤整页交给扩展 iframe 应用（原站一帧不露）
import { recordMonitoringEvent, setMonitoringEnabled } from "../preferences/monitoring-log";
import { loadSettings, onSettingsChanged } from "../preferences/settings";
import { consumeExcelBypass } from "../remake/excel/host/bypass";
import { isolateExcelDocument, reloadWithSkin, resumeIsolation } from "../remake/excel/host/isolation";
import { bindOriginalBoss, startExcelHost } from "../remake/excel/host/controller";
import { warnForUnexpectedExtensionError } from "./extension-context";

const ALLOWED_HOST = "www.chiphell.com";

/** preflight.css 在 document_start 先隐藏 body；原版皮肤读完设置就放行 */
function markPaintReady(): void {
  document.documentElement.dataset.omchhPaintReady = "1";
}

function recordError(source: string, message: string, error: unknown): void {
  warnForUnexpectedExtensionError(`[oh-my-chh] ${message}`, error);
  void recordMonitoringEvent({ level: "error", source, message, fields: { error: error instanceof Error ? error.message : String(error) } });
}

async function initialize(): Promise<void> {
  if (window.location.hostname !== ALLOWED_HOST) {
    markPaintReady();
    return;
  }
  const bypass = consumeExcelBypass(window.location.href);
  if (bypass) markPaintReady();
  else resumeIsolation(window);
  const settings = await loadSettings();
  setMonitoringEnabled(settings.debugLog);
  onSettingsChanged((next) => {
    setMonitoringEnabled(next.debugLog);
    // 换皮肤整页重载，由新皮肤重新接管；其他设置变化不打断当前页面
    if (next.skin !== settings.skin) void reloadWithSkin(window, next.skin === "excel");
  });

  // 「在浏览器中打开原网页」只对目标地址的下一次加载放行一次
  if (settings.skin === "excel") {
    if (bypass) {
      await bindOriginalBoss(window);
      return;
    }
    if (!document.documentElement.dataset.omchhExcel) {
      // 在注册落后于冷启动时丢弃可能已经带有计时器的文档，不在它上面挂 Excel。
      isolateExcelDocument(window);
      await reloadWithSkin(window, true);
      return;
    }
    // Excel 接管失败时宁可保持遮罩也不露出原站
    await startExcelHost(window).catch((error: unknown) => recordError("excel", "Failed to start Excel skin", error));
    return;
  }
  if (!bypass && document.documentElement.dataset.omchhExcel) {
    // 同步设置刚切回原版，但本次导航已经被旧注册拦截。
    await reloadWithSkin(window, false);
    return;
  }
  markPaintReady();
}

void initialize().catch((error: unknown) => {
  recordError("initialize", "Failed to initialize content script.", error);
  if (!document.documentElement.dataset.omchhExcel) markPaintReady();
});
