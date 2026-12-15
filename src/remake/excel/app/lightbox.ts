// 浮动图片只覆盖工作区中的对象范围，功能区与其余单元格仍可操作。
import { icon } from "./icons";
import { loadPicture, pictureSize, type Picture } from "./image-loader";

export type LightboxImage = Picture;
export interface PictureState { index: number; count: number; mode: "auto" | "original" | "fit" }
let current: { close(): void; action(name: string): void } | null = null;

export function pictureAction(name: string): void { current?.action(name); }
export function onPictureChange(listener: (state: PictureState | null) => void): () => void {
  const handle = (event: Event) => listener((event as CustomEvent<PictureState | null>).detail);
  document.addEventListener("xl-picture", handle);
  return () => document.removeEventListener("xl-picture", handle);
}

export function closeLightbox(): void { current?.close(); }

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function openLightbox(images: Picture[], start: number): void {
  closeLightbox();
  if (!images.length) return;
  const before = document.activeElement;
  let index = Math.max(0, Math.min(start, images.length - 1));
  let angle = 0, dx = 0, dy = 0;
  let mode: PictureState["mode"] = "auto";
  let w: number, h: number;
  let cancel: (() => void) | undefined;
  const layer = el("div", "xl-lightbox");
  layer.setAttribute("role", "group");
  layer.setAttribute("aria-label", "浮动图片");
  layer.tabIndex = -1;
  const obj = el("div", "po-obj");
  const img = el("img", "xl-lb-img");
  img.draggable = false;
  const status = el("span", "xl-lb-status");
  status.setAttribute("role", "status");
  const label = el("div", "po-tag");
  label.setAttribute("aria-live", "polite");
  const name = el("span", "xl-lb-name");
  const count = el("span", "xl-lb-count");
  const rotate = el("button", "po-rot");
  rotate.title = "向右旋转 90°";
  rotate.setAttribute("aria-label", rotate.title);
  rotate.append(icon("rotate", 14));
  rotate.onclick = () => action("picRotate");
  obj.append(img, status, rotate);
  for (const x of [0, 50, 100]) for (const y of [0, 50, 100]) {
    if (x === 50 && y === 50) continue;
    const handle = el("i", "po-h");
    handle.style.left = x + "%";
    handle.style.top = y + "%";
    obj.append(handle);
  }
  layer.append(obj, label);
  (document.querySelector(".xl-body") ?? document.body).append(layer);

  function notify(state: PictureState | null): void {
    document.dispatchEvent(new CustomEvent("xl-picture", { detail: state }));
  }

  let position: () => void;
  function place(): void {
    const bw = layer.clientWidth || window.innerWidth, bh = layer.clientHeight || window.innerHeight;
    const tagWidth = label.offsetWidth;
    // 只旋转图像，控制点始终包住旋转后的外框，图片说明保持正向。
    const [width, height] = angle % 180 ? [h, w] : [w, h];
    const fit = Math.min(Math.max(1, bw - 80) / width, Math.max(1, bh - 90) / height);
    const scale = mode === "original" ? 1 : mode === "fit" ? fit : Math.min(1, fit);
    const W = Math.round(width * scale), H = Math.round(height * scale);
    const x = Math.round((bw - W) / 2), y = Math.round((bh - H) / 2 - 8);
    obj.style.width = W + "px";
    obj.style.height = H + "px";
    img.style.width = Math.round(w * scale) + "px";
    img.style.height = Math.round(h * scale) + "px";
    img.style.transform = "translate(-50%, -50%) rotate(" + angle + "deg)";
    // 只在切图和尺寸变化时测量，拖动只更新位移，并保留可抓住的部分。
    position = () => {
      dx = Math.min(bw - 32 - x, Math.max(32 - W - x, dx));
      dy = Math.min(bh - 32 - y, Math.max(32 - H - y, dy));
      obj.style.transform = "translate(" + (x + dx) + "px," + (y + dy) + "px)";
      const left = Math.max(0, Math.min(x + dx, bw - tagWidth));
      const top = Math.min(bh - 25, y + H + dy + 5);
      label.style.transform = "translate(" + left + "px," + top + "px)";
    };
    position();
  }

  function show(): void {
    cancel?.();
    // 每张图独立起步，不能沿用上一张的放大请求或尚未清空的 naturalWidth。
    mode = "auto";
    layer.classList.remove("is-actual");
    angle = dx = dy = 0;
    const image = images[index];
    const size = pictureSize(image);
    w = size.width ?? 980;
    h = w / size.ratio;
    name.textContent = image.name;
    count.textContent = (index + 1) + " / " + images.length;
    label.replaceChildren("图片 ", count, image.floor ? "　#" + image.floor + " 楼" : "",
      "　", name, image.size ? "　" + image.size : "", "　← → 切换，Esc 关闭");
    label.title = label.textContent;
    status.textContent = "加载中…";
    img.alt = image.name;
    img.style.visibility = "hidden";
    cancel = loadPicture(img, image, (ok) => {
      status.textContent = ok ? "" : "图片加载失败";
      if (ok) {
        if (img.naturalWidth && img.naturalHeight) {
          w = img.naturalWidth;
          h = img.naturalHeight;
        }
        img.style.visibility = "";
      }
      place();
    });
  }

  function action(command: string): void {
    switch (command) {
      case "picPrev": case "picNext": {
        const next = index + (command === "picPrev" ? -1 : 1);
        if (next < 0 || next >= images.length) return;
        index = next;
        show();
        break;
      }
      case "picOrig": case "picFit": case "picAuto":
        mode = command === "picOrig" ? "original" : command === "picFit" ? "fit" : "auto";
        layer.classList.toggle("is-actual", mode === "original");
        dx = dy = 0;
        break;
      case "picRotate": angle = (angle + 90) % 360; break;
      case "picClose": dispose(); return;
    }
    notify({ index, count: images.length, mode });
    place();
    layer.focus({ preventScroll: true });
  }

  let dragged = false;
  obj.onpointerdown = (event) => {
    if (event.button !== 0 || rotate.contains(event.target as Node)) return;
    const x = event.clientX - dx, y = event.clientY - dy;
    dragged = false;
    obj.setPointerCapture(event.pointerId);
    obj.onpointermove = (move) => {
      dx = move.clientX - x;
      dy = move.clientY - y;
      dragged = true;
      position();
    };
    obj.onlostpointercapture = () => { obj.onpointermove = null; };
  };
  obj.onclick = (event) => {
    if (!dragged && !rotate.contains(event.target as Node)) action(mode === "original" ? "picAuto" : "picOrig");
  };
  function onKey(event: KeyboardEvent): void {
    if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.target instanceof Element && event.target.closest("input, textarea, select, .xl-dialog, .xl-menu")) return;
    const cmd = event.key === "ArrowLeft" ? "picPrev" : event.key === "ArrowRight" ? "picNext" : event.key === "Escape" ? "picClose" : null;
    if (!cmd) return;
    event.preventDefault();
    event.stopPropagation();
    action(cmd);
  }
  function outside(event: PointerEvent): void {
    if (event.target instanceof Element && !event.target.closest(".po-obj, .po-tag, .rb, .xl-tabs, .xl-dialog, .xl-menu")) dispose();
  }
  const observer = typeof ResizeObserver === "function" ? new ResizeObserver(place) : null;
  observer?.observe(layer);
  document.addEventListener("keydown", onKey, true);
  document.addEventListener("pointerdown", outside, true);
  function dispose(): void {
    observer?.disconnect();
    document.removeEventListener("keydown", onKey, true);
    document.removeEventListener("pointerdown", outside, true);
    cancel?.();
    layer.remove();
    current = null;
    notify(null);
    if (before instanceof HTMLElement) before.focus({ preventScroll: true });
  }
  current = { close: dispose, action };
  show();
  action("picAuto");
}
