import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadPicture, pictureSize, postImage, releaseImages } from "../../src/remake/excel/app/image-loader";

const intersections = new Map<Element, (visible: boolean) => void>();
const source = (id: number) => ({ src: "https://example.invalid/" + id + ".jpg?key=temporary", name: id + ".jpg" });
function mount(id: number) {
  const button = postImage(source(id), true, vi.fn());
  document.body.append(button);
  return { button, img: button.querySelector("img")!, show: intersections.get(button)! };
}

beforeEach(() => {
  vi.stubGlobal("IntersectionObserver", class {
    private target!: Element;
    constructor(private callback: (entries: { isIntersecting: boolean }[]) => void) {}
    observe(target: Element) {
      this.target = target;
      intersections.set(target, (isIntersecting) => this.callback([{ isIntersecting }]));
    }
    disconnect() { intersections.delete(this.target); }
  });
});

afterEach(() => {
  releaseImages(document.body);
  document.body.replaceChildren();
  sessionStorage.clear();
  vi.unstubAllGlobals();
  expect(intersections.size).toBe(0);
});

describe("M4 image scheduling", () => {
  it("only starts visible items, shares four slots and drops offscreen work", () => {
    const rows = Array.from({ length: 7 }, (_, i) => mount(i));
    const started = () => rows.filter(({ img }) => img.hasAttribute("src")).map(({ img }) => img.alt);
    expect(started()).toEqual([]);
    for (const row of rows) row.show(true);
    expect(started()).toEqual(["0.jpg", "1.jpg", "2.jpg", "3.jpg"]);
    rows[4].show(false);
    rows[0].show(false);
    expect(started()).toEqual(["1.jpg", "2.jpg", "3.jpg", "5.jpg"]);
    rows[0].show(true);
    rows[1].img.dispatchEvent(new Event("error"));
    expect(rows[1].button.classList.contains("is-error")).toBe(true);
    expect(rows[6].img.src).toBe(source(6).src);
    rows[2].img.dispatchEvent(new Event("load"));
    expect(rows[0].img.src).toBe(source(0).src);
    expect(rows[0].img.referrerPolicy).toBe("no-referrer");
    expect(rows[4].img.hasAttribute("src")).toBe(false);
    releaseImages(document.body);
    expect(rows[0].img.hasAttribute("src")).toBe(false);
    rows[0].show(true);
    expect(rows[0].img.hasAttribute("src")).toBe(false);
  });

  it("prioritizes an explicit preview without starting a fifth download", () => {
    const rows = [1, 2, 3, 4].map(mount);
    rows.forEach((row) => row.show(true));
    const img = document.createElement("img");
    const cancel = loadPicture(img, source(5), vi.fn());
    expect(img.src).toBe(source(5).src);
    expect(rows.filter(({ img }) => img.hasAttribute("src"))).toHaveLength(3);
    cancel();
    expect(img.hasAttribute("src")).toBe(false);
    expect(rows.filter(({ img }) => img.hasAttribute("src"))).toHaveLength(4);
  });

  it("reserves unknown and declared aspect ratios, then remembers the decoded ratio in this session", () => {
    expect(pictureSize({ ...source(0), width: 640, height: 480 }).ratio).toBeCloseTo(4 / 3);
    const { button, img, show } = mount(0);
    expect(button.style.aspectRatio).toBe("1.6 / 1");
    show(true);
    Object.defineProperties(img, { naturalWidth: { value: 400 }, naturalHeight: { value: 800 } });
    img.dispatchEvent(new Event("load"));
    expect(button.style.aspectRatio).toBe("0.5 / 1");
    expect(sessionStorage.length).toBe(1);
    expect(sessionStorage.key(0)).not.toContain("temporary");
    expect(mount(0).button.style.aspectRatio).toBe("0.5 / 1");
    sessionStorage.clear();
    expect(pictureSize(source(0)).ratio).toBe(1.6);
  });

  it.each([
    ["xl-comments", 230, 69],
    ["pl", 347, 336]
  ] as const)("caps small images in %s and restores their size before requesting them again", (view, width, height) => {
    const style = document.createElement("style");
    style.textContent = readFileSync("src/remake/excel/app/picture.css", "utf8");
    const container = document.createElement("div");
    container.className = view;
    document.body.append(style, container);
    const { button, img, show } = mount(8);
    container.append(button);
    expect(button.style.aspectRatio).toBe("1.6 / 1");
    show(true);
    Object.defineProperties(img, { naturalWidth: { value: width }, naturalHeight: { value: height } });
    img.dispatchEvent(new Event("load"));
    expect(getComputedStyle(button).width).toBe("100%");
    expect(getComputedStyle(button).maxWidth).toBe(width + "px");
    expect(getComputedStyle(img).objectFit).toBe("scale-down");
    expect(parseFloat(button.style.aspectRatio)).toBeCloseTo(width / height);
    const cached = mount(8);
    container.append(cached.button);
    expect(cached.img.hasAttribute("src")).toBe(false);
    expect(cached.button.style.maxWidth).toBe(width + "px");
    expect(cached.button.style.aspectRatio).toBe(button.style.aspectRatio);
  });

  it("uses old ratio-only entries and replaces them with decoded dimensions", () => {
    const row = mount(3);
    row.show(true);
    Object.defineProperties(row.img, { naturalWidth: { value: 230 }, naturalHeight: { value: 69 } });
    row.img.dispatchEvent(new Event("load"));
    const key = sessionStorage.key(0)!;
    sessionStorage.setItem(key, "1.25");
    expect(pictureSize(source(3)).ratio).toBe(1.25);
    expect(pictureSize(source(3)).width).toBeUndefined();
    const next = mount(3);
    next.show(true);
    Object.defineProperties(next.img, { naturalWidth: { value: 347 }, naturalHeight: { value: 336 } });
    next.img.dispatchEvent(new Event("load"));
    expect(pictureSize(source(3))).toEqual({ width: 347, ratio: 347 / 336 });
    expect(sessionStorage.length).toBe(1);
  });

  it("does not request hidden pictures before an explicit click", () => {
    const open = vi.fn();
    const chip = postImage(source(10), false, open);
    expect(chip.querySelector("img")).toBeNull();
    expect(chip.textContent).toContain("10.jpg");
    chip.click();
    expect(open).toHaveBeenCalledOnce();
  });
});
