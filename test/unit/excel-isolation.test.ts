import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { consumeExcelBypass, setExcelBypass } from "../../src/remake/excel/host/bypass";
import { ISOLATION_CSP, isolateExcelDocument, reloadWithSkin, resumeIsolation, SYNC_ISOLATION } from "../../src/remake/excel/host/isolation";

// 只测两段 document_start 脚本的先后顺序，宿主守卫会监听文档直到真正的标签页卸载。
const host = vi.hoisted(() => ({ startExcelHost: vi.fn(async () => {}), bindOriginalBoss: vi.fn(async () => {}) }));
vi.mock("../../src/remake/excel/host/controller", () => host);

afterEach(() => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.resetModules();
  sessionStorage.clear();
  window.history.replaceState(null, "", "/");
  document.documentElement.replaceChildren(document.createElement("head"), document.createElement("body"));
  delete document.documentElement.dataset.omchhPaintReady;
  delete document.documentElement.dataset.omchhExcel;
});

function settings(get: () => Promise<{ skin: string }>) {
  vi.stubGlobal("chrome", {
    runtime: { getURL: (path: string) => "chrome-extension://test/" + path },
    storage: { sync: { get }, local: { get: async () => ({}) }, onChanged: { addListener: vi.fn() } }
  });
}

describe("Excel parser isolation", () => {
  it("blocks site scripts with a head CSP synchronously, without stopping the parser, while skin storage is still pending", async () => {
    const stopped = vi.spyOn(window, "stop");
    let finish!: (value: { skin: string }) => void;
    settings(() => new Promise((resolve) => { finish = resolve; }));
    document.head.innerHTML = '<meta http-equiv="refresh" content="3; url=/other"><script>setTimeout("redirect",3000)</script>';
    document.body.innerHTML = '<div id="ct"><script src="/ad.js"></script></div>';
    await import("../../src/platform/bootstrap");
    await import("../../src/platform/excel-start");
    // window.stop() 会让 Chrome 永远等不到 <body>，整页不渲染。
    expect(stopped).not.toHaveBeenCalled();
    const csp = document.head.firstElementChild as HTMLMetaElement;
    expect(csp.httpEquiv).toBe("Content-Security-Policy");
    expect(csp.content).toBe(ISOLATION_CSP);
    expect(ISOLATION_CSP).toMatch(/script-src 'none'.*img-src data:.*frame-src 'none'/);
    // 内联事件属性只放开属性本身：否则 DOMParser 解析每个抓来的页面都会按页面 CSP 报几百条违规，记在扩展名下。
    // <script> 和 javascript: 链接仍归 script-src / script-src-elem 管。
    expect(ISOLATION_CSP).toContain("script-src-attr 'unsafe-inline'");
    expect(ISOLATION_CSP).not.toMatch(/script-src-elem|script-src [^;]*unsafe/);
    expect(document.getElementById("ct")).not.toBeNull();
    expect(document.getElementById("omchh-excel-skeleton")).not.toBeNull();
    finish({ skin: "excel" });
    await vi.waitFor(() => expect(host.startExcelHost).toHaveBeenCalledOnce());
    expect(document.documentElement.dataset.omchhPaintReady).toBeUndefined();
  });

  it.each([true, false])("preserves bypass scripts, meta refresh and the source DOM with dynamic script first = %s", async (first) => {
    const stopped = vi.spyOn(window, "stop");
    settings(async () => ({ skin: "excel" }));
    setExcelBypass(window.location.href);
    document.head.innerHTML = '<meta http-equiv="refresh" content="3; url=/other"><script>/* original */</script>';
    document.body.innerHTML = '<div id="ct">保留</div>';
    const head = document.head.innerHTML;
    if (first) isolateExcelDocument(window);
    await import("../../src/platform/bootstrap");
    if (!first) isolateExcelDocument(window);
    await vi.waitFor(() => expect(host.bindOriginalBoss).toHaveBeenCalledOnce());
    expect(host.startExcelHost).not.toHaveBeenCalled();
    expect(stopped).not.toHaveBeenCalled();
    expect(document.head.innerHTML).toBe(head);
    expect(document.body.textContent).toBe("保留");
    expect(document.documentElement.dataset.omchhPaintReady).toBe("1");
    expect(sessionStorage.getItem("omchh-excel-bypass")).toBeNull();
  });

  it("creates the first head at document_start so the parser's head cannot take precedence", () => {
    document.documentElement.replaceChildren();
    isolateExcelDocument(window);
    expect(document.head).toBe(document.documentElement.firstElementChild);
    expect((document.head?.firstElementChild as HTMLMetaElement).content).toBe(ISOLATION_CSP);
  });

  it("allows original mode to recover even while the previous registration is still active", async () => {
    vi.stubGlobal("chrome", { runtime: { sendMessage: vi.fn().mockResolvedValue(true) } });
    const reload = vi.fn();
    await reloadWithSkin({ sessionStorage, location: { href: location.href, reload } } as unknown as Window, false);
    expect(reload).toHaveBeenCalledOnce();
    const stop = vi.spyOn(window, "stop");
    isolateExcelDocument(window);
    expect(stop).not.toHaveBeenCalled();
    expect(consumeExcelBypass(location.href)).toBe(true);
  });

  it("waits for registration before reload and consumes the synchronous fallback only once", async () => {
    let done!: () => void;
    const sendMessage = vi.fn(() => new Promise<void>((resolve) => { done = resolve; }));
    vi.stubGlobal("chrome", { runtime: { sendMessage } });
    const reload = vi.fn();
    const win = { history, location: { href: location.href, reload } } as unknown as Window;
    history.replaceState({ omchhExcelDepth: 2 }, "");
    const pending = reloadWithSkin(win, true);
    expect(sendMessage).toHaveBeenCalledWith(SYNC_ISOLATION);
    expect(reload).not.toHaveBeenCalled();
    done();
    await pending;
    expect(reload).toHaveBeenCalledOnce();
    const stop = vi.spyOn(window, "stop");
    resumeIsolation(window);
    expect(stop).not.toHaveBeenCalled();
    expect((document.head.firstElementChild as HTMLMetaElement).content).toBe(ISOLATION_CSP);
    expect(history.state).toEqual({ omchhExcelDepth: 2 });
    expect(document.documentElement.dataset.omchhExcel).toBe("1");
  });
});

describe("persistent document_start registration", () => {
  it("registers on upgrade for migrated Excel users, deduplicates startup and unregisters on switching back", async () => {
    const manifest = JSON.parse(readFileSync("manifest.json", "utf8"));
    expect(manifest.permissions).toContain("scripting");
    expect(manifest.host_permissions).toEqual(["https://www.chiphell.com/*"]);
    expect(manifest.background.service_worker).toBe("skin-worker.js");
    const installed = vi.fn(), startup = vi.fn(), changed = vi.fn(), messages = vi.fn();
    let sync: Record<string, string> = { displayMode: "excel" };
    let registered: chrome.scripting.RegisteredContentScript[] = [];
    const register = vi.fn(async (scripts: chrome.scripting.RegisteredContentScript[]) => { registered = scripts; });
    const unregister = vi.fn(async () => { registered = []; });
    vi.stubGlobal("chrome", {
      runtime: {
        onInstalled: { addListener: installed }, onStartup: { addListener: startup }, onMessage: { addListener: messages }
      },
      storage: { sync: { get: async () => sync }, onChanged: { addListener: changed } },
      scripting: {
        getRegisteredContentScripts: async () => registered,
        registerContentScripts: register, unregisterContentScripts: unregister
      }
    });
    await import("../../src/platform/skin-worker");
    await Promise.all([installed.mock.calls[0][0](), startup.mock.calls[0][0]()]);
    expect(register).toHaveBeenCalledExactlyOnceWith([{
      id: "omchh-excel-isolate", matches: ["https://www.chiphell.com/*"], js: ["content/excel-start.js"],
      runAt: "document_start", persistAcrossSessions: true
    }]);
    sync = { skin: "original" };
    changed.mock.calls[0][0]({ skin: {} }, "sync");
    const reply = vi.fn();
    expect(messages.mock.calls[0][0](SYNC_ISOLATION, {}, reply)).toBe(true);
    await vi.waitFor(() => expect(reply).toHaveBeenCalledWith(true));
    expect(unregister).toHaveBeenCalledExactlyOnceWith({ ids: ["omchh-excel-isolate"] });
    expect(registered).toEqual([]);
  });
});
