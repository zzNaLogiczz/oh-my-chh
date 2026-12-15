import type { GenericPage } from "../model";
import { MAX_GENERIC_ROWS } from "../parse/generic";
import type { GridModel, GridRow } from "./grid-model";

const SECTION = { bold: true, fill: "#dce9e1", borderBottom: "1px solid #8fb59c" };
const GREY = { color: "#605e5c" };
const section = (a: string, b = "", c = ""): GridRow => ({ cells: [a, b, c].map((text) => ({ text, style: SECTION })) });

export function genericGrid(page: GenericPage): GridModel {
  const post = page.kind === "post";
  const source = post && page.parent ? "版块：" + page.parent.name : "来源：" + page.source;
  const rows: GridRow[] = [
    { height: 26, cells: [{ text: page.title, style: { bold: true, fontSize: 13 } }] },
    { cells: [{ text: source, style: GREY }] },
    { cells: [] }
  ];
  if (post) rows.push(section("字段", "内容"));
  else if (page.heads.length) rows.push(section(page.heads[0]));
  for (const { label, value } of page.fields) rows.push({ cells: [{ text: label, style: GREY }, { text: value }] });
  if (page.heads.length > 1) {
    rows.push({ cells: [] }, section("其他栏目"));
    for (const text of page.heads.slice(1)) rows.push({ cells: [undefined, { text, style: GREY }] });
  }
  if (page.links.length) {
    rows.push({ cells: [] }, section("链接", "名称", "地址"));
    const origin = new URL(page.source).origin;
    page.links.forEach(({ name, url }, i) => {
      const external = new URL(url).origin !== origin;
      rows.push({ url, cells: [
        { text: String(i + 1), style: { ...GREY, hAlign: "right" } },
        { text: external ? name + " ↗" : name, url }, { text: url, style: GREY }
      ] });
    });
  }
  if (rows.length > MAX_GENERIC_ROWS || page.omitted) {
    // 标题、空行和链接表头也占行数，提示中的剩余项数只统计实际内容。
    const rest = rows.splice(MAX_GENERIC_ROWS - 1);
    const count = page.omitted + rest.filter((row) => row.cells.length && row.cells[0]?.style !== SECTION).length;
    rows.push({ cells: [{ text: "…还有 " + count + " 项，在浏览器中打开查看全部", action: "original" }] });
  }
  return {
    columns: (post ? [110, 520, 120] : [110, 360, 420]).map((width) => ({ width })),
    rows, merges: [], frozenCols: 0, frozenRows: 0
  };
}
