import type { Post } from "../model";
import { createComposer, type ComposerHandle, type ReplyResult } from "./composer";
import { releaseImages, type Picture } from "./image-loader";
import type { ImageVisibility } from "./image-visibility";
import { openLightbox } from "./lightbox";
import { dismissOnFocusOut } from "./overlays";
import { action, appendFeedback, avatar, el, renderBody, type BodyActions, type ImageBlock } from "./post-body";

export type { ReplyResult } from "./composer";

export interface ReplyHandlers {
  draftKey: string;
  drafts: Map<string, string>;
  submit(floor: Post | null, message: string): Promise<ReplyResult>;
}

export interface PaneAnchor { pid?: string; offset: number; top: number }

export interface CommentsHandle {
  appendPosts(posts: Post[], page?: number, totalPages?: number): void;
  focusPost(pid: string): void;
  replyTo(pid: string): void;
  snapshot(): PaneAnchor;
  restore(anchor: PaneAnchor): void;
  refreshImages(): void;
  destroy(): void;
}

export interface PaneHandlers extends BodyActions {
  layout?: boolean;
  fileName?: string;
  title?: string;
  meta?: string;
  url?: string;
  pageUrl?(page: number): string;
  page?: number;
  totalPages?: number;
  opUid?: string | null;
  onlyOp?: boolean;
  reply?: ReplyHandlers;
  onCardSelect(pid: string): void;
  onScrollPost?(pid: string): void;
  onAuthor?(uid: string): void;
  onTogglePane?(): void;
  onMore?(): void;
  onPrefetch?(): void;
}

const WIDTH_KEY = "omchhExcel:paneWidth";

function splitter(host: HTMLElement) {
  const split = el("div", "xl-pane-split split");
  split.tabIndex = 0;
  split.title = "拖动调整批注窗格宽度";
  split.setAttribute("role", "separator");
  split.setAttribute("aria-label", "批注窗格宽度");
  split.setAttribute("aria-orientation", "vertical");
  split.setAttribute("aria-valuemax", "70");
  const resize = (percent: number) => {
    const width = host.parentElement?.clientWidth || window.innerWidth;
    const min = Math.min(70, 22000 / width);
    const value = Math.max(min, Math.min(70, percent));
    host.style.width = value + "%";
    split.setAttribute("aria-valuemin", String(Math.round(min)));
    split.setAttribute("aria-valuenow", String(Math.round(value)));
  };
  let initial = 44;
  try { initial = Number(window.localStorage.getItem(WIDTH_KEY)) || initial; } catch { /* 禁用存储时用默认宽度 */ }
  resize(initial);
  const remember = () => {
    try { window.localStorage.setItem(WIDTH_KEY, String(parseFloat(host.style.width))); } catch { /* 只影响下次打开 */ }
  };
  split.onkeydown = (event) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    resize(parseFloat(host.style.width) + (event.key === "ArrowLeft" ? 2 : -2));
    remember();
  };
  split.onpointerdown = (event) => {
    const rect = host.parentElement?.getBoundingClientRect();
    if (event.button !== 0 || !rect?.width) return;
    event.preventDefault();
    split.setPointerCapture(event.pointerId);
    split.classList.add("is-drag");
    split.onpointermove = (move) => resize(100 * (rect.right - move.clientX) / rect.width);
    split.onlostpointercapture = () => {
      split.classList.remove("is-drag");
      split.onpointermove = null;
      remember();
    };
  };
  host.before(split);
  return split;
}

function pagePaper(page: number, total: number, handlers: PaneHandlers) {
  const columns = el("div", "pl-cols");
  for (const name of ["", ..."ABCDEFGH"]) columns.append(el("span", "", name));
  const body = el("div", "pl-body");
  if (page === (handlers.page ?? 1)) {
    body.append(el("div", "pl-post pl-titleblk", el("div", "pl-title", handlers.title ?? ""), el("div", "pl-meta", handlers.meta ?? "")));
  }
  const paper = el("section", "pl-page",
    el("div", "pl-hf", [handlers.fileName, "第 " + page + " 页"].filter(Boolean).join("　")),
    columns, body, el("div", "pl-hf is-foot", "第 " + page + " 页，共 " + total + " 页"));
  paper.dataset.page = String(page);
  return { paper, body };
}

export function renderCommentsPane(host: HTMLElement, posts: Post[], vis: ImageVisibility, handlers: PaneHandlers): CommentsHandle {
  const { layout, reply } = handlers;
  type Entry = { card: HTMLElement; post: Post; body: HTMLElement; page: number };
  const cards = new Map<string, Entry>();
  const ordered: Entry[] = [];
  const first = handlers.page ?? 1;
  let last = first;
  let total = handlers.totalPages ?? first;
  let current: string | undefined;
  let syncing = false;
  let programmaticTop: number | undefined;
  let prefetched = 0;
  let footer: ComposerHandle | undefined;

  host.tabIndex = 0;
  host.setAttribute("aria-label", layout ? "页面布局" : "批注");
  host.classList.add(...(layout ? ["xl-layout", "pl"] : ["xl-comments"]));
  const split = layout ? null : splitter(host);
  const list = layout ? host : el("div", "xl-comments-list cp-list");
  const meta = el("span", "cp-meta");
  const more = el("div", layout ? "pl-cont" : "cp-more");
  if (layout) {
    host.replaceChildren(el("div", "pl-ruler", el("i")));
  } else {
    const head = el("div", "xl-comments-head cp-head", el("h2", "", "批注"), meta, el("span", "cp-sp"));
    if (handlers.opUid && handlers.onAuthor) {
      const author = action("cp-hb", "只看楼主", () => handlers.onAuthor?.(handlers.onlyOp ? "" : handlers.opUid!), "onlyAuthor");
      author.classList.toggle("is-on", !!handlers.onlyOp);
      author.setAttribute("aria-pressed", String(!!handlers.onlyOp));
      head.append(author);
    }
    if (handlers.onTogglePane) {
      const close = action("cp-hb", "", handlers.onTogglePane, "close");
      close.title = "关闭批注窗格（右上角「批注」可重新打开）";
      close.setAttribute("aria-label", close.title);
      head.append(close);
    }
    host.replaceChildren(head, list);
  }
  list.append(more);
  const showResult = (result: ReplyResult) =>
    footer?.setNote(result.message);
  if (reply) {
    footer = createComposer({
      placeholder: "答复主题…",
      draftKey: reply.draftKey,
      drafts: reply.drafts,
      submit: (message) => reply.submit(null, message),
      onSent: showResult
    });
    host.append(el("div", "xl-comments-foot cp-foot", footer.element));
  }

  function replyTo(pid: string) {
    const entry = cards.get(pid);
    if (!reply || !entry?.post.replyMode) return;
    const { card, post } = entry;
    const open = card.querySelector<HTMLTextAreaElement>(".xl-compose textarea");
    if (open) { open.focus(); return; }
    const close = () => { composer.element.remove(); card.classList.remove("is-replying"); };
    const composer = createComposer({
      placeholder: "答复 #" + post.floor + " " + post.author + "…",
      draftKey: reply.draftKey + ":" + pid,
      drafts: reply.drafts,
      submit: (message) => reply.submit(post, message),
      onSent(result) { close(); showResult(result); },
      onCancel: close
    });
    card.classList.add("is-replying");
    card.append(composer.element);
    composer.focus();
  }

  function openImage(block: ImageBlock) {
    const images: Picture[] = [];
    let index = 0;
    for (const { post } of ordered) {
      if (post.locked) continue;
      for (const image of post.blocks) {
        if (image.kind !== "image" || (image !== block && !vis.isVisible(post.pid))) continue;
        if (image === block) index = images.length;
        images.push({ ...image, floor: post.floor });
      }
    }
    openLightbox(images, index);
  }

  const render = (body: HTMLElement, post: Post) => renderBody(body, post, vis.isVisible(post.pid), handlers, openImage);
  const closeMenus = () => list.querySelector(".xl-card-menu")?.remove();

  function showMenu(card: HTMLElement, post: Post) {
    closeMenus();
    const menu = el("div", "xl-card-menu");
    const item = (label: string, glyph: string, run: (event: MouseEvent) => void) => {
      const button = action("", label, (event) => { menu.remove(); run(event); }, glyph);
      button.onauxclick = (event) => {
        if (event.button !== 1 || glyph !== "web") return;
        event.preventDefault();
        menu.remove();
        run(event);
      };
      menu.append(button);
    };
    item(vis.isVisible(post.pid) ? "隐藏图片" : "显示图片", "image", () => {
      vis.toggle(post.pid);
      render(cards.get(post.pid)!.body, post);
    });
    if (reply && post.replyMode) item("答复", "newComment", () => replyTo(post.pid));
    const uid = post.uid;
    if (uid && handlers.onAuthor) item("只看该作者", "person", () => handlers.onAuthor?.(uid));
    if (uid && handlers.onOpen) item("查看作者资料", "account", (event) => handlers.onOpen?.("https://www.chiphell.com/space-uid-" + uid + ".html", event));
    if (handlers.url) {
      const page = cards.get(post.pid)!.page;
      const original = (handlers.pageUrl?.(page) ?? handlers.url).split("#")[0] + "#pid" + post.pid;
      if (handlers.onCopy) item("复制本楼链接", "link", () => handlers.onCopy?.(original));
      if (handlers.onOriginal) item("在浏览器中打开", "web", (event) => handlers.onOriginal?.(original, event));
    }
    dismissOnFocusOut(menu);
    card.append(menu);
    menu.querySelector("button")?.focus({ preventScroll: true });
  }

  const mark = (pid: string) => {
    if (current === pid) return;
    if (current) cards.get(current)?.card.classList.remove("is-current");
    current = pid;
    cards.get(pid)?.card.classList.add("is-current");
  };

  // 滚动窗格触发的网格选择会同步回调 focusPost，不能再把已阅读到一半的长楼滚回顶部。
  const select = (pid: string, callback?: (pid: string) => void) => {
    mark(pid);
    syncing = true;
    try { callback?.(pid); } finally { syncing = false; }
  };

  function buildCard(post: Post, page: number): Entry {
    const card = el("article", layout ? "xl-card pl-post" : "xl-card cc");
    card.dataset.pid = post.pid;
    const byline = handlers.opUid && post.uid === handlers.opUid ? "楼主" : post.group ?? "";
    const floor = post.label ?? "#" + post.floor;
    const name = el("span", "xl-card-author", post.author);
    const time = el("span", "xl-card-time tm", post.postedAt ?? "");
    const menu = action("xl-card-more", "", () => showMenu(card, post), "more");
    menu.title = "更多操作";
    menu.setAttribute("aria-label", menu.title);
    const head = layout
      ? el("div", "pl-ph", el("span", "fl", post.label ?? String(post.floor)), name, el("span", "gp", byline), time, menu)
      : el("div", "xl-card-head", avatar(post.author), name, el("span", "cc-floor", [floor, byline].filter(Boolean).join("　")), time, menu);
    const body = el("div", "xl-card-body rd");
    const entry = { card, post, body, page };
    cards.set(post.pid, entry);
    card.append(head, body);
    render(body, post);
    appendFeedback(card, post);
    if (reply && post.replyMode) {
      card.append(action("xl-reply-stub", "答复 #" + post.floor + "…", () => replyTo(post.pid)));
    }
    card.onclick = (event) => {
      if ((event.target as Element).closest("button,a,textarea,summary,.rd-table,.xl-card-menu")) return;
      closeMenus();
      select(post.pid, handlers.onCardSelect);
    };
    return entry;
  }

  function appendPosts(next: Post[], page = last, totalPages = total) {
    // 跳至回帖回执时，末页可能只有一个新楼。保留中间页续读入口，之后按页、楼层插回原位。
    const previousTotal = total;
    total = Math.max(page, totalPages);
    let target = list;
    if (layout) {
      const papers = [...list.querySelectorAll<HTMLElement>(".pl-page")];
      const existing = papers.find((paper) => Number(paper.dataset.page) === page);
      if (existing) target = existing.querySelector<HTMLElement>(".pl-body")!;
      else {
        const { paper, body } = pagePaper(page, total, handlers);
        const after = papers.find((item) => Number(item.dataset.page) > page);
        (after ?? more).before(paper);
        target = body;
      }
      if (total !== previousTotal) {
        for (const paper of papers) {
          paper.querySelector(".is-foot")!.textContent = "第 " + paper.dataset.page + " 页，共 " + total + " 页";
        }
      }
    }
    if (page === last + 1) last = page;
    for (const post of next) {
      if (cards.has(post.pid)) continue;
      const entry = buildCard(post, page);
      let i = ordered.length;
      while (i && (ordered[i - 1].page > page || (ordered[i - 1].page === page && ordered[i - 1].post.floor > post.floor))) i--;
      const after = ordered[i];
      target.insertBefore(entry.card, after?.card.parentNode === target ? after.card : layout ? null : more);
      ordered.splice(i, 0, entry);
    }
    const range = first === last ? String(first) : first + "–" + last;
    meta.textContent = cards.size + " 楼" + (total > 1 ? "　第 " + range + " / " + total + " 页" : "");
    more.textContent = last < total ? "继续往下滚动，自动接上第 " + (last + 1) + " 页" : "已到最后一页";
  }
  appendPosts(posts);

  // 滚动坐标始终相对于当前阅读容器。布局页还隔着带缩放的纸张和页眉。
  function topOf(card: HTMLElement) {
    return layout ? card.getBoundingClientRect().top - list.getBoundingClientRect().top + list.scrollTop : card.offsetTop;
  }

  function scrollTo(top: number) {
    list.scrollTop = Math.max(0, top);
    programmaticTop = list.scrollTop;
  }

  list.onscroll = () => {
    const top = list.scrollTop;
    if (programmaticTop === top) { programmaticTop = undefined; return; }
    programmaticTop = undefined;
    if (last < total) {
      const progress = top + list.clientHeight;
      if (list.scrollHeight - progress < 360) handlers.onMore?.();
      else if (progress >= list.scrollHeight * .7 && prefetched !== last) {
        prefetched = last;
        handlers.onPrefetch?.();
      }
    }
    // 楼层位置随图片、评分展开和窗格宽度变化，按实时边界二分，避免每次滚动遍历长帖。
    const boundary = layout ? list.getBoundingClientRect().top + 60 : top + 48;
    let lo = 0, hi = ordered.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      const { card } = ordered[mid];
      const bottom = layout ? card.getBoundingClientRect().bottom : card.offsetTop + card.offsetHeight;
      if (bottom > boundary) hi = mid;
      else lo = mid + 1;
    }
    const pid = ordered[lo]?.post.pid;
    if (pid && pid !== current) select(pid, handlers.onScrollPost);
  };

  return {
    appendPosts, replyTo,
    focusPost(pid) {
      const target = cards.get(pid);
      if (!target || syncing) return;
      mark(pid);
      scrollTo(layout && pid === posts[0]?.pid ? 0 : topOf(target.card) - (layout ? 30 : 8));
    },
    snapshot() {
      const top = list.scrollTop;
      const card = current && cards.get(current)?.card;
      return { pid: current, offset: card ? top - topOf(card) : 0, top };
    },
    restore(anchor) {
      const card = anchor.pid && cards.get(anchor.pid)?.card;
      if (card && anchor.pid) mark(anchor.pid);
      scrollTo(card && card.offsetHeight ? topOf(card) + anchor.offset : anchor.top);
    },
    refreshImages() {
      const anchor = this.snapshot();
      for (const { post, body } of cards.values()) render(body, post);
      this.restore(anchor);
    },
    destroy() {
      list.onscroll = null;
      releaseImages(host);
      split?.remove();
      host.replaceChildren();
      cards.clear();
      ordered.length = 0;
    }
  };
}
