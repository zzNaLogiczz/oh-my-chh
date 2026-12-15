#!/usr/bin/env node
// Excel 皮肤解析测试夹具：从登录态抓取的原始 HTML（.omx/excel-recon，gitignore）生成可入库的脱敏夹具
//
// 用法：node scripts/remake/make-excel-fixtures.mjs
// R3 仅取页面标题、面包屑、公开主体，登录脚本与提醒入口重建为无私人信息的最小结构。
// 旧样本删除帖子正文（td.t_f）以外的 <script>；删除 #hd/#ft/#um 与 formhash 输入（保留 #hd 内的
//       频道导航 #nv 与二级菜单 mn_*_menu，移到 body 开头）；
//       登录用户名替换为 tester，登录 uid（含头像路径里拆开的 uid）换成 100000，URL 中的 formhash 置零，
//       RSS 链接的 auth（由 uid 和密码哈希片段加密而成，能以本人身份读 RSS）换成未登录时的 0。
//       登录身份从全部原始页面里识别（discuz_uid 与页头“访问我的空间”链接）后统一替换，脚本里不写任何账号信息；
//       生成后再检查一遍，任何夹具里还留着登录身份就报错退出。

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";

const projectRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const SRC = join(projectRoot, ".omx", "excel-recon");
const OUT = join(projectRoot, "test", "fixtures", "excel");
const PLACEHOLDER_NAME = "tester";
const PLACEHOLDER_UID = "100000";
// 只显式列出可公开的样本，私人记录不参与读取、身份提取或生成。
const THREADS = ["thread-table", "thread-code", "thread-hide", "thread-attach", "thread-bili", "thread-amd-p2"];
const R3 = ["guide-new", "guide-hot", "guide-digest", "space-uid-2", "newthread", "gone-thread", "search-flood", "ranklist", "thread-list-146", ...THREADS];
const FILES = [
  "forum-index", "thread-list", "thread-detail", "thread-detail-p2", "thread-2904948", "search",
  "portal-list", "portal-list-sub", "article", "article-p2", ...R3
];

/** Discuz 头像路径：uid 补零到 9 位后按 3/2/2/2 拆目录，如 000/12/34/56_avatar_middle.jpg */
function avatarPath(uid) {
  const padded = uid.padStart(9, "0");
  return `${padded.slice(0, 3)}/${padded.slice(3, 5)}/${padded.slice(5, 7)}/${padded.slice(7, 9)}_avatar`;
}

/** 登录身份：页面脚本里的 discuz_uid，以及页头“访问我的空间”链接上的用户名（各页面页头结构不同，只认这个链接） */
function loginIdentity(html) {
  const doc = new JSDOM(html).window.document;
  const uid = html.match(/discuz_uid\s*=\s*'(\d+)'/)?.[1];
  const name = doc.querySelector('a[title="访问我的空间"]')?.textContent?.trim();
  return { uids: uid && uid !== "0" ? [uid] : [], names: name ? [name] : [] };
}

// 编辑器中可能有未发送的草稿、签名、常用表情和附件。只从原表单取公共分类，不复制表单节点。
function cleanEditor(doc) {
  const form = doc.createElement("form");
  form.id = "postform";
  form.innerHTML = `<div id="ct" class="ct2_a ct2_a_r wp cl"><div id="editorbox" class="bm bw0 cl">
<select name="typeid" id="typeid"></select>
<input id="subject" name="subject" value=""><textarea name="message" id="e_textarea"></textarea>
</div></div>`;
  const types = form.querySelector("select");
  for (const source of doc.querySelectorAll("#postform #typeid option")) {
    if (!/^\d+$/.test(source.value)) throw new Error("newthread: 分类 ID 异常");
    const option = doc.createElement("option");
    option.value = source.value;
    option.textContent = source.textContent.trim();
    types.append(option);
  }
  if (types.length < 2) throw new Error("newthread: 未识别主题分类");
  return form;
}

// 只保留列表解析所需的公开区域。快速发帖、版务表单和个人已读状态不进入夹具。
function cleanList(doc) {
  const area = doc.createElement("div");
  area.id = "ct";
  for (const selector of ["#ct h1", "#thread_types", "#threadlisttableid", "#ct .pg"]) {
    const block = doc.querySelector(selector);
    if (!block) throw new Error("thread-list-146: 缺少 " + selector);
    area.append(block);
  }
  for (const el of area.querySelectorAll("th.new")) el.classList.remove("new");
  for (const el of area.querySelectorAll('a[href^="javascript:"], th a[href*="goto=lastpost"], td.icn, img, input')) el.remove();
  return area;
}

// 只移动公开楼层需要的节点，避免把作者悬浮资料、签名、快速回帖和版务操作一并带进夹具。
function cleanThread(doc) {
  const area = doc.createElement("div");
  area.id = "ct";
  area.innerHTML = '<div id="postlist" class="pl bm"></div>';
  const list = area.firstElementChild;
  list.append(...doc.querySelectorAll("#postlist > table .hm.ptn, #postlist > table #tath, #postlist > table h1.ts"));
  for (const source of doc.querySelectorAll("#postlist > div[id^=post_]")) {
    if (!/^post_\d+$/.test(source.id)) continue;
    const post = doc.createElement("div");
    post.id = source.id;
    post.innerHTML = `<table class="plhin"><tbody><tr>
<td class="pls"><div class="pls cl favatar"><div class="pi"></div></div></td>
<td class="plc"><div class="pi"><div class="pti"><div class="authi"></div></div></div>
<div class="pct"><div class="pcb"></div></div></td></tr></tbody></table>`;
    const move = (into, selector) => post.querySelector(into).append(...source.querySelectorAll(selector));
    move(".pls .pi", ".pls .pi .authi");
    move(".favatar", ".favatar > p:has(em a[href*='usergroup'])");
    move(".plc .pi", ".plc .pi strong");
    move(".plc .authi", "em[id^=authorposton], .plc .pi a[href*='authorid=']");
    move(".pcb", ".pcb .t_fsz, .pcb .cm, .pcb .rate");
    if (!post.querySelector(".t_fsz")) move(".pcb", ".plc .locked");
    move(".plc", "a.fastre");
    list.append(post);
  }
  const pager = doc.querySelector("#ct .pg");
  if (pager) area.append(pager);
  if (!list.querySelector("#thread_subject") || !list.querySelector(".t_f")) throw new Error("帖子主体结构异常");
  const discard = ".modact, .pstatus, .aimg_tip a, .pattl .tip, .ratc, .ratl img, .cm img, #tath img, input, a[href^='javascript:']";
  for (const el of area.querySelectorAll(discard)) el.remove();
  for (const el of area.querySelectorAll(".ratl td.xg1, .ratl th:has(.txt_h)")) el.textContent = "";
  for (const link of area.querySelectorAll('a[href*="m.tb.cn/"]')) {
    link.href = link.href.split("?")[0];
    link.textContent = link.href;
  }
  // B 站播放器由站点脚本拼接，仅用公开 aid 重建不可执行的测试数据。
  for (const script of area.querySelectorAll("script")) {
    const aid = script.textContent.match(/player\.bilibili\.com\/player\.html\?aid=(\d+)/)?.[1];
    if (!aid || !script.closest("td.t_f")) { script.remove(); continue; }
    script.type = "text/plain";
    script.textContent = `document.getElementById('flv_demo').innerHTML=("<iframe src='https://player.bilibili.com/player.html?aid=${aid}&amp;autoplay=0'></iframe>");`;
  }
  const allowed = new Set(["id", "class", "href", "src", "file", "zoomfile", "width", "height", "w", "alt", "title", "download", "smilieid", "color", "type"]);
  for (const el of area.querySelectorAll("*")) {
    for (const attr of el.getAttributeNames()) if (!allowed.has(attr)) el.removeAttribute(attr);
  }
  return area;
}

function publicPage(doc, name) {
  if (!doc.querySelector("#um #myprompt")) throw new Error(`${name}: 未识别提醒入口`);
  const page = new JSDOM(`<!doctype html><title></title><script>var discuz_uid = '${PLACEHOLDER_UID}';</script>
<body><div id="hd"><div id="um"><p><a href="home.php?mod=space&amp;do=notice" id="myprompt" class="a showmenu">提醒</a></p></div></div>
<div id="wp" class="wp"></div></body>`);
  const output = page.window.document;
  output.title = doc.title;
  const main = output.getElementById("wp");
  const breadcrumb = doc.getElementById("pt");
  if (breadcrumb) main.append(breadcrumb);
  const content = name === "newthread" ? cleanEditor(doc)
    : name === "thread-list-146" ? cleanList(doc)
    : THREADS.includes(name) ? cleanThread(doc) : doc.getElementById("ct");
  if (!content) throw new Error(`${name}: 缺少主体`);
  main.append(content);
  for (const el of main.querySelectorAll("script, style, input[name=formhash]")) {
    if (name !== "thread-bili" || !el.matches('td.t_f script[type="text/plain"]')) el.remove();
  }
  for (const el of main.querySelectorAll("*")) {
    for (const attr of el.getAttributeNames()) {
      if (attr.startsWith("on") || attr === "c") el.removeAttribute(attr);
    }
  }
  return page.serialize().replace(/[ \t]+$/gm, "") + "\n";
}

function sanitize(html, login, name) {
  const dom = new JSDOM(html);
  const doc = dom.window.document;
  if (R3.includes(name)) return scrubIdentity(publicPage(doc, name), login);
  for (const script of doc.querySelectorAll("script")) {
    if (!script.closest("td.t_f")) script.remove();
  }
  const nav = [...doc.querySelectorAll("#nv, ul[id^=mn_][id$=_menu]")];
  for (const node of doc.querySelectorAll("#hd, #ft, #um, input[name=formhash]")) node.remove();
  doc.body.prepend(...nav);
  return scrubIdentity(dom.serialize(), login);
}

function scrubIdentity(out, login) {
  for (const name of login.names) out = out.replaceAll(name, PLACEHOLDER_NAME);
  for (const uid of login.uids) {
    out = out
      .replaceAll(avatarPath(uid), avatarPath(PLACEHOLDER_UID))
      .replace(new RegExp(`\\b${uid}\\b`, "g"), PLACEHOLDER_UID);
  }
  return out
    .replace(/formhash=[0-9a-f]+/g, "formhash=00000000")
    .replace(/([?&;]auth=)[^"'&\s]+/g, "$10");
}

const raws = await Promise.all(FILES.map((name) =>
  readFile(join(SRC, R3.includes(name) ? "r3-1215" : "", `${name}.raw.html`), "utf8")));
// 有的页面认不出登录身份（页头结构不同），所以先汇总全部页面的身份，再逐个替换
const login = { uids: [], names: [] };
for (const found of raws.map(loginIdentity)) {
  login.uids.push(...found.uids.filter((uid) => !login.uids.includes(uid)));
  login.names.push(...found.names.filter((name) => !login.names.includes(name)));
}
if (!login.uids.length || !login.names.length) throw new Error("没认出登录身份：原始页面应来自登录态");
const leaks = (text) => [...login.names, ...login.names.map(encodeURIComponent), ...login.uids.map(avatarPath)].filter((needle) => text.toLowerCase().includes(needle.toLowerCase()))
  .concat(login.uids.filter((uid) => new RegExp(`\\b${uid}\\b`).test(text)))
  .concat(text.match(/formhash=(?!0{8})[0-9a-f]+|[?&;]auth=(?!0\b)[^"'&\s]+/g) ?? []);

await mkdir(OUT, { recursive: true });
for (const [index, name] of FILES.entries()) {
  const clean = sanitize(raws[index], login, name);
  if (leaks(clean).length) throw new Error(`${name}: 夹具里还留着登录身份`);
  if (THREADS.includes(name)) {
    const doc = new JSDOM(clean).window.document;
    const badUrl = [...doc.querySelectorAll("a[href], img")].some((el) =>
      ["src", "file", "zoomfile", "href"].some((attr) => {
        const value = el.getAttribute(attr);
        if (!value) return false;
        const url = new URL(value, "https://www.chiphell.com/");
        return url.protocol !== "https:" || url.username || url.password || url.searchParams.has("aid");
      })
    );
    if (badUrl || doc.querySelector("form, textarea, input, iframe, object, embed, .sign, .p_pop, .modact, #f_pst, #modactions")
        || /fastpost|formhash|usesig|postsave|draft|[?&;](?:auth|token|tk|sid|hash)=/i.test(clean)
        || doc.querySelectorAll("script").length !== (name === "thread-bili" ? 2 : 1)
        || [...doc.querySelectorAll(".ratl td.xg1")].some((el) => el.textContent.trim())) {
      throw new Error(`${name}: 仍含私有区域、凭据、意外脚本或评分理由`);
    }
  }
  if (name === "thread-list-146" && /<(?:form|textarea|input)\b|fastpost|formhash|usesig|postsave|draft/i.test(clean)) {
    throw new Error("thread-list-146: 列表仍有表单或私人状态残留");
  }
  if (name === "newthread") {
    const doc = new JSDOM(clean).window.document;
    if (/usesig|signature|draft|postsave|attach|unused|upload|smil|emoji|formhash|posttime|签名|草稿|附件|表情/i.test(clean)
        || doc.querySelector("img, iframe, input:not(#subject), textarea:not(#e_textarea), option[selected]")
        || doc.querySelector("#subject")?.value !== "" || doc.querySelector("#e_textarea")?.value !== "") {
      throw new Error("newthread: 编辑器仍有个人设置、附件或草稿残留");
    }
  }
  const path = join(OUT, `${name}.html`);
  const previous = await readFile(path, "utf8").catch((error) => {
    if (error.code !== "ENOENT") throw error;
  });
  if (previous !== clean) await writeFile(path, clean);
  console.log(`${name}.html ${Buffer.byteLength(clean)}B`);
}
