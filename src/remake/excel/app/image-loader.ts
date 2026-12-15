import { icon } from "./icons";

export interface Picture {
  src: string; name: string; size?: string; width?: number; height?: number; floor?: number;
}

interface Job {
  img: HTMLImageElement;
  image: Picture;
  finish(ok: boolean): void;
  observer?: IntersectionObserver;
}

// 右侧窗格、页面布局和浮动图片共用四个名额。用原生 img，外站图片也无需 CORS 或跨站读取权限。
const running = new Set<Job>();
const waiting = new Set<Job>();
const jobs = new WeakMap<HTMLImageElement, Job>();
const limit = 4;

function ratioKey(src: string): string {
  // 附件地址可能含临时签名，缓存只存散列、自然宽度和宽高比。
  let hash = 0;
  for (let i = 0; i < src.length; i++) hash = Math.imul(hash, 31) + src.charCodeAt(i) | 0;
  return "omchhExcel:ratio:" + hash;
}

export function pictureSize(image: Picture): { width?: number; ratio: number } {
  try {
    const saved = JSON.parse(sessionStorage.getItem(ratioKey(image.src)) ?? "null");
    // M4 的旧缓存只有比例，等图片加载成功后再补齐自然宽度。
    const ratio = typeof saved === "number" ? saved : saved?.ratio;
    if (Number.isFinite(ratio) && ratio > 0) {
      const width = Number.isSafeInteger(saved.width) && saved.width > 0 ? saved.width : image.width;
      return { width, ratio };
    }
  } catch { /* 禁用存储时按页面尺寸预留 */ }
  return { width: image.width, ratio: image.width && image.height ? image.width / image.height : 16 / 10 };
}

function start(job: Job): void {
  const { img, image } = job;
  running.add(job);
  img.referrerPolicy = "no-referrer";
  img.decoding = "async";
  const finish = (ok: boolean) => {
    if (!running.delete(job)) return;
    img.onload = img.onerror = null;
    job.observer?.disconnect();
    jobs.delete(img);
    if (ok && img.naturalWidth && img.naturalHeight) {
      const size = { width: img.naturalWidth, ratio: img.naturalWidth / img.naturalHeight };
      try { sessionStorage.setItem(ratioKey(image.src), JSON.stringify(size)); }
      catch { /* 不影响看图 */ }
    }
    job.finish(ok);
    drain();
  };
  img.onload = () => finish(true);
  img.onerror = () => finish(false);
  img.src = image.src;
}

function drain(): void {
  for (const job of waiting) {
    if (running.size >= limit) break;
    waiting.delete(job);
    if (job.img.isConnected) start(job);
  }
}

function cancel(job: Job): void {
  waiting.delete(job);
  if (!running.delete(job)) return;
  job.img.onload = job.img.onerror = null;
  job.img.removeAttribute("src");
}

/** 显式打开的大图优先于仍在等待下载的正文图。 */
export function loadPicture(img: HTMLImageElement, image: Picture, finish: Job["finish"]): () => void {
  if (running.size >= limit) {
    const last = [...running].at(-1)!;
    cancel(last);
    waiting.add(last);
  }
  const job = { img, image, finish };
  start(job);
  return () => { cancel(job); drain(); };
}

export function postImage(image: Picture, visible: boolean, onOpen: () => void): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  const label = [image.name || "图片", image.size].filter(Boolean).join("　");
  button.title = label + "　单击查看大图";
  button.setAttribute("aria-label", button.title);
  button.onclick = (event) => { event.stopPropagation(); if (event.detail <= 1) onOpen(); };
  button.ondblclick = (event) => { event.stopPropagation(); if (!event.detail) onOpen(); };
  if (!visible) {
    button.className = "xl-chip";
    button.append(icon("image", 14), label);
    return button;
  }

  const img = document.createElement("img");
  img.className = "xl-thumb";
  img.alt = image.name;
  button.className = "xl-post-image is-loading";
  button.dataset.name = image.name || "图片";
  button.append(img);
  const reserve = ({ width, ratio }: ReturnType<typeof pictureSize>) => {
    button.style.aspectRatio = String(ratio);
    if (width) button.style.maxWidth = width + "px";
  };
  reserve(pictureSize(image));
  const job: Job = {
    img, image,
    finish(ok) {
      button.classList.remove("is-loading");
      if (!ok) {
        button.classList.add("is-error");
        button.dataset.name = "图片加载失败，单击重试";
      } else if (img.naturalWidth && img.naturalHeight) {
        reserve({ width: img.naturalWidth, ratio: img.naturalWidth / img.naturalHeight });
      }
    }
  };
  jobs.set(img, job);
  if (typeof IntersectionObserver !== "undefined") {
    job.observer = new IntersectionObserver((entries) => {
      if (!jobs.has(img)) return;
      if (entries.at(-1)?.isIntersecting) {
        if (!running.has(job)) waiting.add(job);
      } else cancel(job);
      drain();
    });
    job.observer.observe(button);
  } else {
    queueMicrotask(() => { if (jobs.has(img)) { waiting.add(job); drain(); } });
  }
  return button;
}

export function releaseImages(container: HTMLElement): void {
  for (const img of container.querySelectorAll<HTMLImageElement>("img.xl-thumb")) {
    const job = jobs.get(img);
    if (!job) continue;
    job.observer?.disconnect();
    jobs.delete(img);
    cancel(job);
  }
  drain();
}
