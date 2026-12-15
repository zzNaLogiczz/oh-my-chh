import { afterEach, describe, expect, it, vi } from "vitest";
import { createExcelApp } from "../../src/remake/excel/app/app";
import { renderCommentsPane } from "../../src/remake/excel/app/comments";
import { createImageVisibility } from "../../src/remake/excel/app/image-visibility";
import { releaseImages } from "../../src/remake/excel/app/image-loader";
import { closeLightbox, openLightbox, pictureAction, onPictureChange } from "../../src/remake/excel/app/lightbox";
import { DEFAULT_EXCEL_PREFS } from "../../src/remake/excel/prefs";
import { parseThreadDetail } from "../../src/remake/excel/parse/thread-detail";
import type { HostToApp } from "../../src/remake/excel/protocol";
import { FIXTURE_BASE, loadExcelFixture } from "./helpers/excel-fixtures";

const page = parseThreadDetail(loadExcelFixture("thread-2904948"), FIXTURE_BASE);
const images = page.posts.flatMap((post) => post.blocks.filter((block) => block.kind === "image"));

function mount(initial: "show" | "hide" = "show") {
  const host = document.createElement("div");
  document.body.append(host);
  const vis = createImageVisibility(initial);
  renderCommentsPane(host, page.posts, vis, { onCardSelect: vi.fn() });
  return { host, vis };
}
const lightbox = () => document.querySelector<HTMLElement>(".xl-lightbox");
const dbl = (el: Element) => el.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
const key = (code: string) => lightbox()!.dispatchEvent(new KeyboardEvent("keydown", { key: code, bubbles: true }));

afterEach(() => {
  closeLightbox();
  releaseImages(document.body);
  document.body.innerHTML = "";
});

describe("image lightbox", () => {
  it("opens the double-clicked thumbnail in the middle of the page", () => {
    const { host } = mount();
    dbl(host.querySelectorAll("img.xl-thumb")[1]);
    const box = lightbox()!;
    expect(box.getAttribute("role")).toBe("group");
    expect(box.querySelectorAll(".po-h")).toHaveLength(8);
    expect(box.querySelector(".po-rot")).toBeTruthy();
    expect(box.querySelector(".po-tag")!.textContent).toContain("#1 楼");
    expect(box.querySelector<HTMLImageElement>(".xl-lb-img")!.src).toBe(images[1].src);
    expect(box.querySelector(".xl-lb-name")!.textContent).toBe(images[1].name);
    expect(box.querySelector(".xl-lb-count")!.textContent).toBe(`2 / ${images.length}`);
    expect(document.activeElement).toBe(box);
  });

  it("flips through every visible image of the thread with the arrow keys and buttons", () => {
    const { host } = mount();
    dbl(host.querySelectorAll("img.xl-thumb")[0]);
    key("ArrowRight");
    expect(lightbox()!.querySelector<HTMLImageElement>(".xl-lb-img")!.src).toBe(images[1].src);
    key("ArrowLeft");
    key("ArrowLeft");
    // 快捷键与功能区的上一张、下一张共用相同边界。
    expect(lightbox()!.querySelector(".xl-lb-count")!.textContent).toBe(`1 / ${images.length}`);
    for (let i = 1; i < images.length; i++) {
      pictureAction("picNext");
      expect(lightbox()!.querySelector<HTMLImageElement>(".xl-lb-img")!.src).toBe(images[i].src);
    }
    key("ArrowRight");
    expect(lightbox()!.querySelector(".xl-lb-count")!.textContent).toBe(`${images.length} / ${images.length}`);
    pictureAction("picPrev");
    expect(lightbox()!.querySelector(".xl-lb-count")!.textContent).toBe(`${images.length - 1} / ${images.length}`);
  });

  it("closes on Escape, the ribbon command or a click outside the object, and restores focus", () => {
    const { host } = mount();
    const thumb = host.querySelectorAll<HTMLElement>("img.xl-thumb")[0];
    const before = document.createElement("button");
    document.body.append(before);
    before.focus();
    dbl(thumb);
    key("Escape");
    expect(lightbox()).toBeNull();
    expect(document.activeElement).toBe(before);
    dbl(thumb);
    pictureAction("picClose");
    expect(lightbox()).toBeNull();
    dbl(thumb);
    document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    expect(lightbox()).toBeNull();
  });

  it("toggles between fit-to-window and actual size by clicking the picture", () => {
    const { host } = mount();
    dbl(host.querySelectorAll("img.xl-thumb")[0]);
    const img = lightbox()!.querySelector<HTMLElement>(".xl-lb-img")!;
    img.click();
    expect(lightbox()!.classList.contains("is-actual")).toBe(true);
    expect(lightbox()).not.toBeNull();
    img.click();
    expect(lightbox()!.classList.contains("is-actual")).toBe(false);
  });

  it("only enlarges a small picture on explicit Fit, resetting the choice on navigation", () => {
    const small = { src: "https://example.invalid/small.png", name: "小图" };
    openLightbox([small, { src: "https://example.invalid/second.png", name: "第二张", width: 347, height: 336 }], 0);
    const box = lightbox()!;
    const img = box.querySelector<HTMLImageElement>(".xl-lb-img")!;
    Object.defineProperties(box, { clientWidth: { value: 1000 }, clientHeight: { value: 700 } });
    Object.defineProperties(img, { naturalWidth: { value: 230 }, naturalHeight: { value: 69 } });
    img.dispatchEvent(new Event("load"));
    const size = () => [img.style.width, img.style.height];
    expect(size()).toEqual(["230px", "69px"]);
    img.click();
    img.click();
    expect(size()).toEqual(["230px", "69px"]);
    pictureAction("picFit");
    expect(size()).toEqual(["920px", "276px"]);
    pictureAction("picOrig");
    expect(size()).toEqual(["230px", "69px"]);
    pictureAction("picFit");
    pictureAction("picNext");
    expect(size()).toEqual(["347px", "336px"]);
    pictureAction("picPrev");
    expect(size()).toEqual(["230px", "69px"]);
    closeLightbox();
    openLightbox([small], 0);
    const cached = lightbox()!.querySelector<HTMLImageElement>(".xl-lb-img")!;
    expect([cached.style.width, cached.style.height]).toEqual(["230px", "69px"]);
  });

  it("leaves images of cards hidden by the user out of the slideshow", () => {
    const { host } = mount("hide");
    const withImages = page.posts.filter((post) => post.blocks.some((block) => block.kind === "image"));
    // 全局隐藏图片，只用 ··· 菜单打开第一个带图楼层
    host.querySelector<HTMLElement>(`[data-pid="${withImages[0].pid}"] .xl-card-more`)!.click();
    host.querySelector<HTMLElement>(`[data-pid="${withImages[0].pid}"] .xl-card-menu button`)!.click();
    const shown = withImages[0].blocks.filter((block) => block.kind === "image").length;
    dbl(host.querySelectorAll("img.xl-thumb")[0]);
    expect(lightbox()!.querySelector(".xl-lb-count")!.textContent).toBe(`1 / ${shown}`);
  });

  it("opens immediately on a single click, ignoring the extra events in a double click", () => {
    const { host } = mount();
    const thumb = host.querySelector<HTMLElement>("img.xl-thumb")!;
    thumb.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
    const opened = lightbox();
    expect(opened).not.toBeNull();
    thumb.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 2 }));
    thumb.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, detail: 2 }));
    expect(lightbox()).toBe(opened);
    expect(document.querySelectorAll(".xl-lightbox")).toHaveLength(1);
  });

  it("keeps the caption upright, drags inside the workspace and reports the actual size state", () => {
    const body = document.createElement("main");
    body.className = "xl-body";
    document.body.append(body);
    const changed = vi.fn();
    const off = onPictureChange(changed);
    openLightbox([{ src: "https://example.invalid/a.png", name: "样例.png", width: 2400, height: 1200, floor: 6, size: "225 KB" }], 0);
    const box = lightbox()!;
    expect(box.parentElement).toBe(body);
    const obj = box.querySelector<HTMLElement>(".po-obj")!;
    const img = box.querySelector<HTMLImageElement>(".xl-lb-img")!;
    expect(img.referrerPolicy).toBe("no-referrer");
    expect(box.querySelector(".po-tag")?.textContent).toContain("#6 楼　样例.png　225 KB");
    expect(parseFloat(obj.style.width)).toBeLessThanOrEqual(window.innerWidth - 80);
    expect(parseFloat(obj.style.height)).toBeLessThanOrEqual(window.innerHeight - 90);
    pictureAction("picOrig");
    expect(changed).toHaveBeenLastCalledWith({ index: 0, count: 1, mode: "original" });
    expect(obj.style.width).toBe("2400px");
    box.querySelector<HTMLButtonElement>(".po-rot")!.click();
    expect(obj.style.width).toBe("1200px");
    expect(img.style.transform).toContain("rotate(90deg)");
    expect(obj.style.transform).not.toContain("rotate");
    pictureAction("picFit");
    expect(changed).toHaveBeenLastCalledWith({ index: 0, count: 1, mode: "fit" });
    expect(parseFloat(obj.style.height)).toBeLessThan(window.innerHeight);
    const origin = obj.style.transform;
    obj.setPointerCapture = vi.fn();
    obj.dispatchEvent(new PointerEvent("pointerdown", { clientX: 10, clientY: 10, pointerId: 1 }));
    obj.dispatchEvent(new PointerEvent("pointermove", { clientX: 100, clientY: 120, pointerId: 1 }));
    expect(obj.style.transform).not.toBe(origin);
    obj.dispatchEvent(new PointerEvent("lostpointercapture"));
    pictureAction("picFit");
    expect(obj.style.transform).toBe(origin);
    pictureAction("picClose");
    expect(changed).toHaveBeenLastCalledWith(null);
    off();
  });

  it("disappears with the boss key so the boss view stays plain Excel", async () => {
    sessionStorage.setItem("omchh-excel-forum", "1");
    const channel = new MessageChannel();
    const root = document.createElement("div");
    document.body.append(root);
    const app = createExcelApp(root, { port: channel.port2, prefs: DEFAULT_EXCEL_PREFS, workbook: null, openOptions: vi.fn() });
    channel.port1.postMessage({ type: "page", requestId: 1, url: "https://www.chiphell.com/thread-2904948-1-1.html", page, append: false, canBack: false } satisfies HostToApp);
    await vi.waitFor(() => expect(root.querySelector("img.xl-thumb")).not.toBeNull());
    const ref = root.querySelector<HTMLInputElement>("#nameBox")!;
    const formula = root.querySelector("#fbText")!;
    const selection = [ref.value, formula.textContent];
    const thumb = root.querySelector<HTMLElement>("img.xl-thumb")!;
    dbl(thumb);
    expect(lightbox()).not.toBeNull();
    expect([ref.value, formula.textContent]).toEqual(["图片 1", ""]);
    const command = (name: string) => root.querySelector<HTMLButtonElement>('[data-act="' + name + '"]')!;
    expect(command("picPrev").disabled).toBe(true);
    command("picNext").click();
    expect(ref.value).toBe("图片 2");
    command("picClose").click();
    expect(lightbox()).toBeNull();
    expect([ref.value, formula.textContent]).toEqual(selection);
    thumb.click();
    expect(lightbox()).not.toBeNull();
    app.toggleBoss();
    expect(lightbox()).toBeNull();
    expect(ref.value).toBe("A1");
    expect(formula.textContent).toBe("");
    app.destroy();
    channel.port1.close();
    channel.port2.close();
    sessionStorage.clear();
  });
});
