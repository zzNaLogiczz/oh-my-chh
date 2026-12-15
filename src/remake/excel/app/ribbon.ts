import type { IconName } from "./icons";

export type RibbonTab = "file" | "home" | "insert" | "layout" | "formulas" | "data" | "review" | "view" | "help" | "picture";
export type Toggle = "images" | "gridlines" | "headings" | "formulaBar" | "paneOpen";

type ButtonOptions = { dd?: 1; title?: string };
export type RibbonItem =
  | ({ k: "L" | "S"; icon: IconName; label: string; act?: string | null } & ButtonOptions)
  | { k: "row" | "col"; items: RibbonItem[] }
  | { k: "glyph"; text: string; style?: string; title?: string }
  | { k: "combo"; text: string; w: number }
  | { k: "text"; text: string }
  | { k: "chk"; label: string; pref: Toggle | null }
  | { k: "pg" | "filterCombo" };
interface Group { label: string; items: RibbonItem[]; id?: string; forumOnly?: boolean }

const L = (icon: IconName, label: string, act?: string | null, opts?: ButtonOptions): RibbonItem => ({ k: "L", icon, label, act, ...opts });
const S = (icon: IconName, label: string, act?: string | null, opts?: ButtonOptions): RibbonItem => ({ k: "S", icon, label, act, ...opts });
const COL = (...items: RibbonItem[]): RibbonItem => ({ k: "col", items });
const ROW = (...items: RibbonItem[]): RibbonItem => ({ k: "row", items });
const CHK = (label: string, pref: Toggle | null): RibbonItem => ({ k: "chk", label, pref });
const COMBO = (text: string, w: number): RibbonItem => ({ k: "combo", text, w });
const GL = (text: string, style?: string, title?: string): RibbonItem => ({ k: "glyph", text, style, title });
const G = (label: string, items: RibbonItem[], opts?: Pick<Group, "id" | "forumOnly">): Group => ({ label, items, ...opts });

export const RIBBON: Record<Exclude<RibbonTab, "file">, Group[]> = {
  home: [
    G("导航", [L("back", "后退", "back"), COL(S("forward", "前进", "forward"), S("up", "返回上级", "up"), S("refresh", "刷新", "refresh")), COL({ k: "pg" }, { k: "filterCombo" })], { id: "g-nav", forumOnly: true }),
    G("剪贴板", [L("paste", "粘贴", null, { dd: 1 }), COL(S("cut", ""), S("copy", "", "copyCell", { dd: 1 }), S("painter", ""))]),
    G("字体", [COL(ROW(COMBO("等线", 116), COMBO("11", 44), GL("A", "font-size:14px", "增大字号"), GL("A", "font-size:10px", "减小字号")), ROW(GL("B", "font-weight:700"), GL("I", "font-style:italic;font-family:Georgia"), GL("U", "text-decoration:underline"), S("borders", "", null, { dd: 1 }), S("fill", "", null, { dd: 1 }), S("fontColor", "", null, { dd: 1 })))]),
    G("对齐方式", [COL(ROW(S("alignTop", ""), S("alignMiddle", ""), S("alignBottom", ""), S("wrap", "自动换行")), ROW(S("alignLeft", ""), S("alignCenter", ""), S("alignRight", ""), S("merge", "合并后居中", null, { dd: 1 })))]),
    G("数字", [COL(COMBO("常规", 112), ROW(GL("¥"), GL("%"), GL(","), GL(".0"), GL(".00")))]),
    G("样式", [L("condFormat", "条件格式", null, { dd: 1 }), L("formatTable", "套用表格格式", null, { dd: 1 }), L("cellStyles", "单元格样式", null, { dd: 1 })]),
    G("单元格", [L("insertCells", "插入", null, { dd: 1 }), L("deleteCells", "删除", null, { dd: 1 }), L("formatCells", "格式", null, { dd: 1 })]),
    G("编辑", [COL(S("autosum", "自动求和", null, { dd: 1 }), S("filldown", "填充", null, { dd: 1 }), S("clear", "清除", null, { dd: 1 })), L("sortFilter", "排序和筛选", "sortMenu", { dd: 1 }), L("find", "查找和选择", "findMenu", { dd: 1 })]),
  ],
  insert: [
    G("表格", [L("pivot", "数据透视表", null, { dd: 1 }), L("table", "表格")]),
    G("插图", [L("picture", "图片", null, { dd: 1 }), L("shapes", "形状", null, { dd: 1 })]),
    G("图表", [L("chart", "推荐的图表"), COL(ROW(S("chart", "", null, { dd: 1 }), S("lineChart", "", null, { dd: 1 })), ROW(S("pieChart", "", null, { dd: 1 }), S("forecast", "", null, { dd: 1 })))]),
    G("链接", [L("link", "链接")]),
    G("批注", [L("newComment", "批注", "newComment")]),
    G("文本", [L("doc", "文本框", null, { dd: 1 })]),
  ],
  layout: [
    G("主题", [L("colorAdj", "主题", null, { dd: 1 })]),
    G("页面设置", [L("normalView", "页边距", null, { dd: 1 }), L("pageLayout", "纸张方向", null, { dd: 1 }), L("doc", "纸张大小", null, { dd: 1 }), L("print", "打印区域", null, { dd: 1 })]),
    G("工作表选项", [COL({ k: "text", text: "网格线" }, CHK("查看", "gridlines"), CHK("打印", null)), COL({ k: "text", text: "标题" }, CHK("查看", "headings"), CHK("打印", null))]),
    G("排列", [L("bringFwd", "上移一层", null, { dd: 1 }), L("arrange", "对齐", null, { dd: 1 })]),
  ],
  formulas: [
    G("函数库", [L("fx", "插入函数"), L("autosum", "自动求和", null, { dd: 1 }), L("table", "最近使用的函数", null, { dd: 1 }), L("calc", "财务", null, { dd: 1 }), L("doc", "文本", null, { dd: 1 })]),
    G("定义的名称", [L("names", "名称管理器")]),
    G("公式审核", [COL(S("trace", "追踪引用单元格"), S("trace", "追踪从属单元格"), S("clear", "删除箭头", null, { dd: 1 }))]),
    G("计算", [L("calc", "计算选项", null, { dd: 1 })]),
  ],
  data: [
    G("获取和转换数据", [L("getData", "获取数据", null, { dd: 1 }), COL(S("csv", "从文本/CSV"), S("web", "自网站"), S("table", "自表格/区域"))]),
    G("查询和连接", [L("refresh", "全部刷新", "refresh", { dd: 1 }), COL(S("names", "查询和连接"), S("doc", "属性"), S("link", "编辑链接"))]),
    G("排序和筛选", [COL(S("sortAsc", "", "sortAsc", { title: "升序" }), S("sortDesc", "", "sortDesc", { title: "降序" })), L("filter", "筛选", "filterToggle"), COL(S("clear", "清除", "clearFilter"), S("refresh", "重新应用", "reapply"), S("sortFilter", "高级"))]),
    G("数据工具", [L("textCols", "分列"), L("dedupe", "删除重复值"), L("validate", "数据验证", null, { dd: 1 })]),
    G("预测", [L("whatif", "模拟分析", null, { dd: 1 }), L("forecast", "预测工作表")]),
  ],
  review: [
    G("校对", [L("spell", "拼写检查"), L("thesaurus", "同义词库")]),
    G("批注", [L("newComment", "新建批注", "newComment"), COL(S("prevComment", "上一条批注", "prevComment"), S("nextComment", "下一条批注", "nextComment"), S("showComments", "显示批注", "togglePane"))], { id: "g-review" }),
    G("查看", [L("onlyAuthor", "只看楼主", "onlyAuthor"), L("person", "只看该作者", "onlyThisAuthor")], { forumOnly: true }),
    G("保护", [L("protect", "保护工作表"), L("shield", "保护工作簿")]),
  ],
  view: [
    G("工作簿视图", [L("normalView", "普通", "viewNormal"), L("pageLayout", "页面布局", "viewLayout"), L("pageBreak", "分页预览")], { id: "g-views" }),
    G("显示", [COL(CHK("编辑栏", "formulaBar"), CHK("网格线", "gridlines"), CHK("标题", "headings")), COL(CHK("图片 (Alt+2)", "images"), CHK("批注窗格", "paneOpen"))]),
    G("缩放", [L("zoom", "缩放", "zoomCycle"), L("zoom100", "100%", "zoom100"), L("zoomSel", "缩放到选定区域", "zoomSel")]),
    G("窗口", [L("newWindow", "新建窗口", "newSheet"), L("arrange", "全部重排"), L("freeze", "冻结窗格", "freeze", { dd: 1 })]),
    G("宏", [L("doc", "宏", null, { dd: 1 })]),
  ],
  help: [G("帮助", [L("info", "帮助"), L("comment", "反馈"), L("doc", "显示培训")])],
  picture: [
    G("调整", [L("colorAdj", "颜色", null, { dd: 1 }), L("picture", "艺术效果", null, { dd: 1 })]),
    G("浏览", [L("chevL", "上一张", "picPrev"), L("chevR", "下一张", "picNext")]),
    G("排列", [L("rotate", "旋转", "picRotate"), L("bringFwd", "上移一层")]),
    G("大小", [L("size", "原始大小", "picOrig"), L("zoomSel", "适应窗口", "picFit"), L("crop", "裁剪")]),
    G("关闭", [L("close", "关闭 (Esc)", "picClose")]),
  ],
};
