// 跨源静态附件的 download 属性可能被忽略。只在用户点附件时请求可选权限。
export async function downloadAttachment(href: string): Promise<boolean> {
  try {
    const url = new URL(href);
    if (url.username || url.password || url.protocol !== "https:") return false;
    const file = url.origin === "https://static.chiphell.com" && url.pathname.startsWith("/forum/");
    const forum = url.origin === "https://www.chiphell.com" &&
      (url.pathname.startsWith("/data/attachment/") ||
       (url.pathname === "/forum.php" && url.searchParams.get("mod") === "attachment"));
    if (!file && !forum) return false;
    if (!await chrome.permissions.request({ permissions: ["downloads"] })) return false;
    await chrome.downloads.download({ url: url.href, saveAs: true });
    return true;
  } catch { return false; }
}
