// content script（宿主）⇄ iframe（Excel 应用）通信协议，经 MessageChannel 私有端口传输
import type { ExcelPage, FloorReplyMode } from "./model";

/** iframe 只接受第一条携带端口的握手消息 */
export const APP_CONNECT = "omchh-excel:connect";

export const ORIGINAL_CONNECT = "omchh-excel:original";

export type HotkeyAction = "boss" | "images";

/** 回帖：floor 为空时回复楼主（快速回复框），否则答复指定楼层 */
export interface ReplyRequest {
  tid: string; fid: string; formhash: string; message: string;
  floor: { pid: string; mode: FloorReplyMode } | null;
}
/** message：服务器原话；pid：新回帖的 pid，服务器没给（如需审核）时为 null */
export interface ReplyOutcome { ok: boolean; message: string; pid: string | null }

// 0 是启动时创建的论坛表。工作簿导入、切表都不改变已有论坛表的标识。
interface NavigationResult { requestId: number; url: string; sheetId?: number; pop?: true }

export interface NavigateRequest {
  type: "navigate"; url: string; append: boolean; sheetId?: number;
  history?: true; refresh?: true; entryId?: number; restoreUrls?: string[];
}

export type HostToApp =
  | (NavigationResult & { type: "loading" })
  | (NavigationResult & {
      type: "page"; page: ExcelPage; append: boolean; canBack: boolean;
      entryId?: number; cached?: true; background?: true; restored?: ExcelPage[];
    })
  | (NavigationResult & { type: "error"; message: string })
  | { type: "hotkey"; action: HotkeyAction }
  | { type: "reply-result"; replyId: number; outcome: ReplyOutcome };

export type AppToHost =
  | { type: "ready" }
  | { type: "restore-original" }
  | { type: "enter-forum" }
  | { type: "title"; title: string }
  | { type: "activate"; sheetId: number; url: string }
  | NavigateRequest
  | { type: "prefetch"; url: string; kind: "thread" | "next" }
  | { type: "back" }
  | { type: "open-original"; url: string; newTab?: boolean }
  | { type: "reply"; replyId: number; request: ReplyRequest };
