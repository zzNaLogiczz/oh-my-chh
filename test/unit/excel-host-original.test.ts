import { afterEach, expect, it, vi } from "vitest";
import { setExcelBypass } from "../../src/remake/excel/host/bypass";
import { EXCEL_FAVICON } from "../../src/remake/excel/host/cover";
import { ORIGINAL_CONNECT, type HostToApp } from "../../src/remake/excel/protocol";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

// jsdom 不加载扩展页，截取真实握手端口，模拟 iframe 内的按键和切表。
function connect() {
  const frame = document.querySelector("iframe")!;
  const handshake = vi.spyOn(frame.contentWindow!, "postMessage").mockImplementation(() => undefined);
  frame.dispatchEvent(new Event("load"));
  const [message, options] = handshake.mock.calls[0];
  expect(message).toBe(ORIGINAL_CONNECT);
  const port = options!.transfer![0] as MessagePort;
  const received: HostToApp[] = [];
  port.onmessage = (event) => received.push(event.data);
  port.postMessage({ type: "ready" });
  return { port, received };
}

it("covers a bypassed page on demand, restores it intact and can adopt it as a forum sheet", async () => {
  vi.stubGlobal("chrome", {
    runtime: { getURL: (path: string) => `chrome-extension://test/${path}` },
    storage: {
      sync: { get: async () => ({ skin: "excel" }) },
      local: { get: async () => ({ "omchhExcel:prefs": { displayName: "报告.xlsx", bossKey: "Alt+Digit3" } }) },
      onChanged: { addListener: vi.fn() }
    }
  });
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("unexpected fetch")));
  window.history.pushState({}, "", "/forum.php");
  setExcelBypass(window.location.href);
  document.head.innerHTML = '<title>原网页</title><link rel="icon" href="one.ico"><link rel="shortcut icon" href="two.ico">';
  const icons = [...document.querySelectorAll('link[rel~="icon"]')];
  document.body.innerHTML = "<textarea></textarea>";
  const input = document.querySelector("textarea")!;
  input.value = "未发送的内容";
  input.focus();
  await import("../../src/platform/bootstrap");
  await vi.waitFor(() => expect(document.documentElement.dataset.omchhPaintReady).toBe("1"));
  const press = (code = "Digit3", isComposing = false) =>
    input.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, code, altKey: true, isComposing }));
  press("Digit1");
  press("Digit3", true);
  expect(document.querySelector("iframe")).toBeNull();
  expect(document.documentElement.dataset.omchhExcel).toBeUndefined();

  press();
  expect(document.getElementById("omchh-excel-skeleton")).not.toBeNull();
  expect(document.documentElement.dataset.omchhExcel).toBe("1");
  expect(document.title).toBe("报告.xlsx - Excel");
  expect(document.querySelector("link")!.href).toBe(EXCEL_FAVICON);
  // 首次启动慢时，再按一次也不必等握手结束。
  press();
  expect(document.querySelector("iframe")).toBeNull();
  expect(document.title).toBe("原网页");

  press();
  const first = connect();
  await vi.waitFor(() => expect(document.getElementById("omchh-excel-skeleton")).toBeNull());
  expect(first.received).toEqual([]);
  first.port.postMessage({ type: "title", title: "新文件.xlsx - Excel" });
  await vi.waitFor(() => expect(document.title).toBe("新文件.xlsx - Excel"));
  first.port.postMessage({ type: "restore-original" });
  await vi.waitFor(() => expect(document.querySelector("iframe")).toBeNull());
  first.port.close();
  expect(document.documentElement.dataset.omchhExcel).toBeUndefined();
  expect(document.getElementById("omchh-excel-cover")).toBeNull();
  expect(document.title).toBe("原网页");
  expect([...document.querySelectorAll('link[rel~="icon"]')]).toEqual(icons);
  expect(document.activeElement).toBe(input);
  expect(input.value).toBe("未发送的内容");

  press();
  const second = connect();
  second.port.postMessage({ type: "enter-forum" });
  await vi.waitFor(() => expect(second.received[1]).toMatchObject({
    type: "page", sheetId: 0, url: window.location.href, page: { kind: "forum-index" }
  }));
  expect(fetch).not.toHaveBeenCalled();
  press();
  await vi.waitFor(() => expect(second.received[2]).toEqual({ type: "hotkey", action: "boss" }));
  expect(document.querySelector("iframe")).not.toBeNull();
  second.port.close();
});
