import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";

const root = dirname(fileURLToPath(import.meta.url));
const projectRoot = join(root, "..");
const dist = join(projectRoot, "dist");
const sourcemap = process.env.BUILD_SOURCEMAP === "1";

async function copyFile(from, to) {
  await mkdir(dirname(to), { recursive: true });
  await cp(join(projectRoot, from), to, { recursive: true });
}

/** content script 必须是自包含的经典脚本（iife），扩展页面用 ES module */
async function bundle(input, output, format, name) {
  await build({
    configFile: false,
    root: projectRoot,
    publicDir: false,
    logLevel: "warn",
    build: {
      outDir: dist,
      emptyOutDir: false,
      sourcemap,
      minify: true,
      rollupOptions: {
        input: typeof input === "string" ? join(projectRoot, input) : input,
        output: { format, name, entryFileNames: output, assetFileNames: "assets/[name]-[hash][extname]" }
      }
    }
  });
}

await rm(dist, { recursive: true, force: true });
// 内容脚本：document_start 读取皮肤，Excel 皮肤接管整页
await bundle("src/platform/bootstrap.ts", "content/main.js", "iife", "OhMyChhContent");
await bundle("src/platform/excel-start.ts", "content/excel-start.js", "iife", "OhMyChhExcelStart");
await bundle("src/platform/skin-worker.ts", "skin-worker.js", "iife", "OhMyChhSkinWorker");
// 工具栏弹窗：皮肤选择 + 当前皮肤的设置
await bundle("src/preferences/popup/popup.ts", "popup/popup.js", "es");
// 共用导入模块，ExcelJS 只在打开设置页或用户选定文件后加载。
await bundle({
  app: join(projectRoot, "src/remake/excel/app/main.ts"),
  options: join(projectRoot, "src/remake/excel/options/options-main.ts")
}, "excel/[name].js", "es");

await copyFile("manifest.json", join(dist, "manifest.json"));
await copyFile("icons", join(dist, "icons"));
await copyFile("src/platform/preflight.css", join(dist, "content/preflight.css"));
await copyFile("src/preferences/popup/index.html", join(dist, "popup/index.html"));
await copyFile("src/preferences/popup/popup.css", join(dist, "popup/popup.css"));
await copyFile("src/remake/excel/app/app.html", join(dist, "excel/app.html"));
// 合成单个样式文件，避免首屏再请求各组件的样式。
const appStyles = await Promise.all(["app", "grid", "reader", "picture", "overlays", "backstage"].map(
  (name) => readFile(join(projectRoot, "src/remake/excel/app", name + ".css"), "utf8")
));
await writeFile(join(dist, "excel/app.css"), appStyles.join("\n"));
await copyFile("src/remake/excel/options/options.html", join(dist, "excel/options.html"));
await copyFile("src/remake/excel/options/options.css", join(dist, "excel/options.css"));

const contentScript = await readFile(join(dist, "content/main.js"), "utf8");
if (/^\s*(?:import|export)\s/m.test(contentScript) || contentScript.includes("../assets/")) {
  throw new Error("content/main.js must be a self-contained classic script for manifest content_scripts.");
}

const manifestPath = join(dist, "manifest.json");
const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
