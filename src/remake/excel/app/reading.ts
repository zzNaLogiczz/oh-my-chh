import type { Post, PostBlock } from "../model";
import type { FindTarget } from "./find-dialog";
import { cellAddress } from "./grid-model";

const VIEW_KEY = "omchhExcel:readingView";

export function preferredLayout(): boolean {
  try { return window.localStorage.getItem(VIEW_KEY) === "page"; } catch { return false; }
}

export function saveLayout(layout: boolean): void {
  try { window.localStorage.setItem(VIEW_KEY, layout ? "page" : "normal"); } catch { /* 保留本次选择 */ }
}

export function authorUrl(tid: string, uid: string): string {
  const url = new URL("https://www.chiphell.com/forum.php");
  url.search = new URLSearchParams({ mod: "viewthread", tid, page: "1" }).toString();
  if (uid) url.searchParams.set("authorid", uid);
  return url.href;
}

function blockText(block: PostBlock): string {
  switch (block.kind) {
    case "image": case "attachment": return block.name;
    case "video": return "哔哩哔哩视频 " + block.bvid;
    case "table": return block.rows.map((row) => row.join("\t")).join("\n");
    case "quote": return [block.author, block.text].filter(Boolean).join(" ");
    default: return block.text;
  }
}

// 查找用完整正文，不能只搜网格里截断后的摘要。
export function postTargets(posts: Post[], select: (pid: string) => void): FindTarget[] {
  return posts.flatMap((post) => {
    const go = () => select(post.pid);
    const floor = "#" + post.floor;
    return [{
      where: floor + " " + post.author,
      value: [post.author, ...post.blocks.map(blockText)].join("\n"), go
    }, ...(post.comments ?? []).map((item) => ({ where: floor + " 点评", value: item.author + " " + item.text, go }))];
  });
}

// 读当前呈现的格子，涵盖内存编辑后的工作簿、列表筛选结果及表格工作表。
export function gridTargets(element: HTMLElement, goto: (address: string) => void): FindTarget[] {
  const targets: FindTarget[] = [];
  for (const td of element.querySelectorAll<HTMLElement>(".xl-grid td[data-r]:not(:empty)")) {
    if (td.closest("tr[hidden]") || !td.textContent) continue;
    const where = cellAddress(Number(td.dataset.r), Number(td.dataset.c));
    targets.push({ where, value: td.textContent, go: () => goto(where) });
  }
  return targets;
}
