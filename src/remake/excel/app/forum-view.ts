// 论坛工作表：按页面类型画网格（帖子详情 / 门户文章额外带批注窗格），支持滚动追加下一页与回帖
import type { ArticlePage, ExcelPage, NavLink, PageInfo, Post, ThreadDetailPage } from "../model";
import { findPostUrl } from "../parse/common";
import type { ReplyOutcome, ReplyRequest } from "../protocol";
import { renderCommentsPane, type CommentsHandle, type ReplyHandlers, type ReplyResult } from "./comments";
import { renderGrid, type GridHandle, type GridHandlers } from "./grid";
import {
  articleGrid, cellAddress, forumIndexGrid, threadDetailRows, type GridCell, type GridModel, type GridRow
} from "./grid-model";
import type { FindTarget } from "./find-dialog";
import { authorUrl, gridTargets, postTargets, preferredLayout, saveLayout } from "./reading";
import { threadMeta, postSummary } from "./thread-grid";
import { ListView } from "./list-view";
import { isListPage, type ListState } from "./list-model";
import { genericGrid } from "./generic-grid";
import { messageGrid, FORUM_INDEX_URL } from "./page-messages";
import type { ImageVisibility } from "./image-visibility";
import { closeLightbox } from "./lightbox";

export interface ForumViewEvents {
  root: HTMLElement;
  fileName(): string;
  busy(): boolean;
  onTable(rows: string[][]): void;
  onCopy(text: string): void;
  onDownload(url: string): void;
  onOriginal(url: string, event: MouseEvent): void;
  read(tid: string): number | undefined;
  onOpen(url: string, event?: MouseEvent): void;
  onPrefetch(url: string, kind: "thread" | "next"): void;
  onContextMenu?: GridHandlers["onContextMenu"];
  onFormula(address: string, text: string): void;
  onNavigate(url: string, append: boolean): void;
  onAction(action: NonNullable<GridCell["action"]>, event?: MouseEvent): void;
  /** 页面或已加载页码区间变化（整页显示 / 滚动追加）时通知，供功能区导航组刷新 */
  onChange(): void;
  onReply(request: ReplyRequest): Promise<ReplyOutcome>;
}

/** 已加载的首页与末页分页信息：上一页从 first 往前，下一页从 last 往后 */
export interface ForumPager { first: PageInfo; last: PageInfo }

// 历史只保留视图状态和追加页地址。正文、图片及登录数据不写入历史条目。
export interface ForumSnapshot {
  r: number; c: number; key?: string;
  top: number; left: number;
  reader?: { layout: boolean; paneOpen: boolean; pid?: string; anchor: ReturnType<CommentsHandle["snapshot"]> };
  parent: NavLink | null;
  list?: ListState;
  urls: string[];
  isolatedReplies?: (string | null)[];
}

export interface ForumView {
  readonly list: ListView | null;
  readonly layout: boolean;
  readonly paneOpen: boolean;
  readonly opUid: string | null;
  readonly author: string | null;
  readonly post: Post | undefined;
  setLayout(value: boolean): void;
  togglePane(): void;
  byAuthor(uid?: string | null): void;
  replyTo(pid?: string): void;
  stepComment(direction: number): void;
  targets(): FindTarget[];
  snapshot(): ForumSnapshot;
  readonly element: HTMLElement;
  readonly page: ExcelPage | null;
  readonly url: string | null;
  readonly parent: NavLink | null;
  readonly pager: ForumPager | null;
  prepare(): void;
  endLoading(): void;
  show(page: ExcelPage, url: string, snapshot?: ForumSnapshot, restored?: ExcelPage[], silent?: boolean): void;
  append(page: ExcelPage, url: string): void;
  refreshImages(): void;
  focus(): void;
  goto(address: string): boolean;
  refreshLayout(): void;
  destroy(): void;
}

type DocPage = ThreadDetailPage | ArticlePage;

const FORUM_INDEX: NavLink = { name: "版块列表", url: FORUM_INDEX_URL };
const EMPTY_GRID: GridModel = { columns: [], rows: [], merges: [], frozenRows: 0, frozenCols: 0 };

const isDoc = (page: ExcelPage | null): page is DocPage => page?.kind === "thread-detail" || page?.kind === "article";
const docId = (page: DocPage) => (page.kind === "thread-detail" ? `t${page.tid}` : `a${page.aid}`);
/** 楼层摘要所在列：选中楼层时选这一格 */
const SUMMARY_COL = 2;

export function createForumView(vis: ImageVisibility, events: ForumViewEvents): ForumView {
  const element = document.createElement("div");
  element.className = "xl-view xl-forum";
  let grid: GridHandle | null = null;
  let gridHost = document.createElement("div");
  let list: ListView | null = null;
  let selected = { r: 0, c: 0 };
  let appendedUrls: string[] = [];
  let isolatedReplies: (string | null)[] = [];
  let prefetchedNext: string | null = null;
  let comments: CommentsHandle | null = null;
  let pane: HTMLElement | null = null;
  let layout = false;
  let paneOpen = true;
  let opUid: string | null = null;
  let author: string | null = null;
  let currentPid: string | undefined;
  let syncing = false;
  let pages: DocPage[] = [];
  const posts = new Map<string, Post>();
  let current: ExcelPage | null = null;
  let currentUrl: string | null = null;
  let parent: NavLink | null = null;
  let pager: ForumPager | null = null;
  let loadingMore = false;
  /** 网格当前全部行（含滚动追加的），批注卡片与行互相定位都查它 */
  let rows: GridRow[] = [];
  /** 回帖成功后要选中的楼层，等它所在的页显示出来 */
  let focusPid: string | null = null;
  // 切换阅读视图会重建输入框，发送中的锁必须跟随工作表。
  let replying = false;
  /** 输入框草稿：同一帖子里翻页 / 重绘批注窗格后还在 */
  const drafts = new Map<string, string>();

  function onSelect(r: number, c: number, cell: GridCell | null): void {
    selected = { r, c };
    if (list) list.column = c;
    const key = rows[r]?.key;
    const post = key ? posts.get(key) : undefined;
    if (layout && post) events.onFormula("#" + post.floor, postSummary(post));
    else events.onFormula(cellAddress(r, c), cell?.formula ?? cell?.text ?? "");
    if (!post) return;
    const changed = currentPid !== key;
    currentPid = key;
    if (!syncing && (paneOpen || layout)) comments?.focusPost(post.pid);
    if (changed) events.onChange();
  }

  /**
   * 上级链接：帖内翻页的地址不带列表页码（会退回第 1 页），
   * 所以在同一帖子 / 文章内翻页时沿用进入时记下的上级。
   */
  function parentFor(page: ExcelPage): NavLink | null {
    const own = "parent" in page ? page.parent : null;
    if (isDoc(page) && isDoc(current) && docId(page) === docId(current)) return parent ?? own;
    return own;
  }

  function selectPost(pid: string, revealFiltered = true): boolean {
    let r = rows.findIndex((row) => row.key === pid);
    if (r < 0 && revealFiltered && posts.has(pid) && list?.filtered) {
      list.state.filters.clear();
      list.refresh();
      r = rows.findIndex((row) => row.key === pid);
    }
    if (r >= 0) grid?.select(r, SUMMARY_COL);
    return r >= 0;
  }

  function afterReply(page: ThreadDetailPage, outcome: ReplyOutcome): ReplyResult {
    // 需要审核之类的情况，服务器的原话比“已发布”有用
    const message = outcome.message.includes("审核") ? outcome.message : "已发布";
    const pid = outcome.pid;
    // 发送途中已经离开这个帖子：结果照常报告，不再动网格
    if (!pid || current !== page) return { ok: true, message };
    const url = findPostUrl(page.tid, pid);
    // 以服务器的 pid 定位，不用本地草稿伪造楼层，也不要求用户再次点击。
    focusPid = pid;
    loadingMore = true;
    events.onNavigate(url, true);
    return { ok: true, message };
  }

  function replyHandlers(page: ThreadDetailPage): ReplyHandlers | undefined {
    const form = page.reply;
    if (!form || !page.tid) return undefined;
    return {
      draftKey: `t${page.tid}`,
      drafts,
      submit: async (floor, message) => {
        if (replying) return { ok: false, message: "上一条答复正在发送，请稍候。" };
        replying = true;
        try {
          const outcome = await events.onReply({
            tid: page.tid, fid: form.fid, formhash: form.formhash, message,
            floor: floor?.replyMode ? { pid: floor.pid, mode: floor.replyMode } : null
          });
          return outcome.ok ? afterReply(page, outcome) : { ok: false, message: outcome.message };
        } finally { replying = false; }
      }
    };
  }

  function snapshot(): ForumSnapshot {
    return {
      ...selected, key: rows[selected.r]?.key,
      top: gridHost.scrollTop, left: gridHost.scrollLeft,
      reader: comments ? { layout, paneOpen, pid: currentPid, anchor: comments.snapshot() } : undefined,
      parent, list: list?.state, urls: [...appendedUrls], isolatedReplies: [...isolatedReplies]
    };
  }

  function restore(position: ForumSnapshot): void {
    // 刷新和排序可能改变行号，优先按 tid / pid 找回原记录。
    const found = position.key ? rows.findIndex((row) => row.key === position.key) : -1;
    const r = found >= 0 ? found : position.key ? Math.min(position.r, rows.length - 1) : position.r;
    syncing = true;
    grid?.select(Math.max(0, r), position.c);
    syncing = false;
    gridHost.scrollTop = position.top;
    gridHost.scrollLeft = position.left;
    if (position.reader && comments) {
      const { pid, anchor } = position.reader;
      if (pid && posts.has(pid)) currentPid = pid;
      comments.restore(anchor);
    }
  }

  function prefetch(): void {
    const next = pager?.last.nextUrl;
    if (!element.hidden && !events.busy() && !loadingMore && next && next !== prefetchedNext) {
      prefetchedNext = next;
      events.onPrefetch(next, "next");
    }
  }

  function loadMore(): void {
    const next = pager?.last.nextUrl;
    if (element.hidden || !next || loadingMore || events.busy()) return;
    loadingMore = true;
    events.onNavigate(next, true);
  }

  function byAuthor(uid?: string | null): void {
    if (current?.kind !== "thread-detail" || uid == null || (uid && !/^\d+$/.test(uid))) return;
    events.onNavigate(authorUrl(current.tid, author === uid ? "" : uid), false);
  }

  function mountReader(page: DocPage): void {
    comments?.destroy();
    pane?.remove();
    gridHost.hidden = layout;
    pane = document.createElement("div");
    element.append(pane);
    comments = renderCommentsPane(pane, page.posts, vis, {
      title: page.title, url: currentUrl!, layout, fileName: events.fileName(),
      meta: page.kind === "thread-detail" ? threadMeta(page) : page.title,
      page: page.pageInfo.page, totalPages: page.pageInfo.totalPages,
      opUid, onlyOp: !!opUid && author === opUid,
      onCardSelect: (pid) => { selectPost(pid); },
      onScrollPost(pid) {
        if (element.hidden || pid === currentPid || (!layout && !paneOpen)) return;
        // 窗格滚动只更新选框，不能再滚动窗格或抢走答复框焦点。
        syncing = true;
        selectPost(pid, false);
        syncing = false;
      },
      onMore: loadMore, onPrefetch: prefetch, onOpen: events.onOpen,
      pageUrl: (number) => {
        const index = pages.findIndex((part) => part.pageInfo.page === number);
        return index > 0 ? appendedUrls[index - 1] ?? currentUrl! : currentUrl!;
      },
      onAuthor: byAuthor, onTogglePane: togglePane, onOriginal: events.onOriginal,
      onCopy: events.onCopy, onTable: events.onTable, onDownload: events.onDownload,
      reply: page.kind === "thread-detail" ? replyHandlers(page) : undefined
    });
    for (const extra of pages.slice(1)) comments.appendPosts(extra.posts, extra.pageInfo.page, extra.pageInfo.totalPages);
  }

  function setLayout(value: boolean): void {
    saveLayout(value);
    if (current?.kind !== "thread-detail" || layout === value) return;
    const pid = currentPid;
    closeLightbox();
    layout = value;
    paneOpen = true;
    mountReader(current);
    grid?.refreshLayout();
    if (pid) selectPost(pid);
    events.onChange();
  }

  function togglePane(): void {
    if (layout || !comments) return;
    paneOpen = !paneOpen;
    events.onChange();
    grid?.refreshLayout();
    if (paneOpen && currentPid) comments.focusPost(currentPid);
  }

  function replyTo(pid = currentPid): void {
    if (!layout && !paneOpen) togglePane();
    if (pid && selectPost(pid)) comments?.replyTo(pid);
  }

  function stepComment(direction: number): void {
    const start = rows.findIndex((row) => row.key === currentPid);
    for (let i = start + direction; i >= 0 && i < rows.length; i += direction) {
      const post = posts.get(rows[i].key ?? "");
      if (post && (post.comments?.length || post.ratings?.length)) {
        if (!layout && !paneOpen) togglePane();
        selectPost(post.pid);
        return;
      }
    }
  }

  function mountGrid(model: GridModel): void {
    grid?.destroy();
    rows = [...model.rows];
    grid = renderGrid(gridHost, model, {
      onSelect,
      onContextMenu: events.onContextMenu,
      onHeaderFilter: (c, anchor) => list?.header(events.root, c, anchor),
      onToggleGroup: (_, collapsed) => list?.togglePins(collapsed),
      onHoverRow(row) {
        if (!element.hidden && list && row.tid && row.url) events.onPrefetch(row.url, "thread");
      },
      onReadAhead: list ? prefetch : undefined,
      onActivate(row, cell, event) {
        if (cell?.action) { events.onAction(cell.action, event); return; }
        if (isDoc(current)) { if (row.key) comments?.focusPost(row.key); return; }
        const target = cell?.url ?? row.url;
        if (target) events.onOpen(target, event);
      },
      onNearEnd: loadMore
    });
  }

  function selectFirst(column?: number): void {
    if (!list) { grid?.select(current?.kind === "forum-index" ? 1 : 0, 0); return; }
    const { headerRow, mainColumn, outline } = list.model;
    const first = outline?.groups[0];
    const r = first?.collapsed ? first.end + 2 : headerRow + 1;
    if (headerRow < 0) grid?.select(0, 0);
    else if (r >= rows.length) grid?.select(Math.max(0, rows.length - 1), mainColumn);
    else grid?.select(r, list.model.shown ? column ?? mainColumn : 0);
  }

  function redraw(resetTop: boolean): void {
    if (!list) return;
    const position = snapshot();
    mountGrid(list.model);
    if (resetTop) {
      gridHost.scrollTop = 0;
      selectFirst(list.state.sort?.c);
      if (!element.hidden) gridHost.focus({ preventScroll: true });
    } else restore(position);
    events.onChange();
  }

  function show(page: ExcelPage, url: string, position?: ForumSnapshot, restored: ExcelPage[] = [], silent = false): void {
    const sameThread = current?.kind === "thread-detail" && page.kind === "thread-detail" && current.tid === page.tid;
    opUid = page.kind === "thread-detail" ? page.opUid || (sameThread ? opUid : null) : null;
    author = page.kind === "thread-detail" ? new URL(url).searchParams.get("authorid") : null;
    if (position) parent = position.parent;
    else if (page.kind === "message") {
      parent = page.reason === "gone" && current?.kind === "thread-list" && currentUrl
        ? { name: current.forumName, url: currentUrl } : FORUM_INDEX;
    } else parent = parentFor(page);
    if (!element.hidden && !silent) closeLightbox();
    comments?.destroy();
    comments = null;
    pane = null;
    currentPid = undefined;
    layout = page.kind === "thread-detail" && (position?.reader?.layout ?? preferredLayout());
    paneOpen = position?.reader?.paneOpen ?? true;
    current = page;
    currentUrl = url;
    loadingMore = false;
    prefetchedNext = null;
    appendedUrls = [];
    isolatedReplies = [];
    pager = "pageInfo" in page ? { first: page.pageInfo, last: page.pageInfo } : null;
    posts.clear();
    pages = [];
    if (isDoc(page)) {
      pages.push(page);
      page.posts.forEach((post) => posts.set(post.pid, post));
      for (const extra of restored) {
        if (!isDoc(extra) || docId(extra) !== docId(page)) break;
        const only = position?.isolatedReplies?.[isolatedReplies.length] ?? null;
        isolatedReplies.push(only);
        const added = extra.posts.filter((post) => !posts.has(post.pid) && (!only || only === post.pid));
        if (pager && !only) pager.last = extra.pageInfo;
        added.forEach((post) => posts.set(post.pid, post));
        pages.push({ ...extra, posts: added });
      }
    }
    gridHost = document.createElement("div");
    element.replaceChildren(gridHost);
    list = null;
    if (isListPage(page)) {
      const extra = (page.kind === "thread-detail" ? pages.slice(1) : restored).filter(isListPage).filter((next) => next.kind === page.kind);
      list = new ListView(page, extra, position?.list, events.read, redraw);
      if (pager && extra.length) {
        if (!isDoc(page)) pager.last = extra[extra.length - 1].pageInfo;
        appendedUrls = position?.urls.slice(0, extra.length) ?? [];
      }
      mountGrid(list.model);
    } else {
      switch (page.kind) {
        case "forum-index": mountGrid(forumIndexGrid(page)); break;
        case "article": mountGrid(articleGrid(page)); break;
        case "message": mountGrid(messageGrid(page)); break;
        default: mountGrid(genericGrid(page));
      }
    }

    if (isDoc(page)) {
      mountReader(page);
      if (page.kind === "article") {
        const extra = pages.slice(1);
        const added = threadDetailRows(extra.flatMap((part) => part.posts));
        grid?.appendRows(added);
        rows.push(...added);
        appendedUrls = position?.urls.slice(0, extra.length) ?? [];
      }
    }
    const wanted = focusPid;
    focusPid = null;
    if (!wanted || !selectPost(wanted)) {
      if (position) restore(position);
      else selectFirst();
    }
    events.onChange();
  }

  function append(page: ExcelPage, url: string): void {
    // 只接受同类型页面的追加；类型不符（例如中途跳转）时忽略
    if (!current || page.kind !== current.kind) { loadingMore = false; grid?.rearm(); return; }
    loadingMore = false;
    if (isDoc(page)) {
      if (!isDoc(current) || docId(current) !== docId(page)) { grid?.rearm(); return; }
      // 回帖重取末页时去掉已呈现楼层。跨多页时仅取回执指定的楼层，不跳过中间待续读页。
      const distant = !!focusPid && !!pager && page.pageInfo.page > pager.last.page + 1;
      isolatedReplies.push(distant ? focusPid : null);
      const added = page.posts.filter((post) => !posts.has(post.pid) && (!distant || post.pid === focusPid));
      added.forEach((post) => posts.set(post.pid, post));
      page = { ...page, posts: added };
      pages.push(page);
      if (!distant && pager) pager.last = page.pageInfo;
      comments?.appendPosts(added, page.pageInfo.page, page.pageInfo.totalPages);
      if (!list) {
        const next = threadDetailRows(added);
        rows.push(...next);
        grid?.appendRows(next);
      }
    } else if ("pageInfo" in page && pager) pager.last = page.pageInfo;
    appendedUrls.push(url);
    if (list && isListPage(page)) {
      list.pages.push(page);
      list.refresh();
    }
    if (focusPid && selectPost(focusPid)) focusPid = null;
    events.onChange();
  }

  return {
    element,
    get page() { return current; },
    get list() { return list; },
    get layout() { return layout; },
    get paneOpen() { return paneOpen; },
    get author() { return author; },
    get opUid() { return opUid; },
    get post() { return posts.get(currentPid ?? ""); },
    setLayout, togglePane, byAuthor, stepComment, replyTo,
    targets: () => current?.kind === "thread-detail"
      ? postTargets([...posts.values()], (pid) => selectPost(pid))
      : gridTargets(element, (address) => grid?.goto(address)),
    snapshot,
    get url() { return currentUrl; },
    get parent() { return parent; },
    get pager() { return pager; },
    // 新表首个请求还没回来时也保留可选中的行列头；已有内容的表绝不清空。
    prepare() {
      if (grid) return;
      element.append(gridHost);
      grid = renderGrid(gridHost, EMPTY_GRID, {
        onSelect, onContextMenu: events.onContextMenu,
        onActivate: () => undefined, onNearEnd: () => undefined
      });
      grid.select(0, 0);
    },
    endLoading() { loadingMore = false; grid?.rearm(); },
    show,
    append,
    refreshImages: () => comments?.refreshImages(),
    goto(address) {
      if (current?.kind === "thread-detail" && /^#?\d+$/.test(address)) {
        const floor = Number(address.replace(/^#/, ""));
        const target = [...posts.values()].find((post) => post.floor === floor);
        return !!target && selectPost(target.pid);
      }
      return grid?.goto(address) ?? false;
    },
    refreshLayout: () => grid?.refreshLayout(),
    destroy() { grid?.destroy(); comments?.destroy(); element.remove(); },
    focus: () => (layout ? pane : gridHost)?.focus({ preventScroll: true })
  };
}
