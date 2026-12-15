// 每条历史保留筛选和排序，置顶展开状态按版块在本标签页共享。
import { buildList, defaultListState, type ListModel, type ListSource, type ListState } from "./list-model";
import type { GridModel } from "./grid-model";
import { openFilterMenu } from "./list-menus";

function pinKey(fid: string) { return "omchhExcel:pins:" + fid; }

export class ListView {
  readonly state: ListState;
  readonly pages: ListSource[];
  model: ListModel;
  column: number;

  constructor(page: ListSource, restored: ListSource[], state: ListState | undefined,
    private read: (tid: string) => number | undefined, private redraw: (resetTop: boolean) => void) {
    this.pages = [page, ...restored];
    this.state = state ?? defaultListState();
    this.syncPins();
    this.model = buildList(this.pages, this.state, read);
    this.column = this.model.mainColumn;
  }

  syncPins(): boolean {
    const first = this.pages[0];
    if (first.kind !== "thread-list") return false;
    const previous = this.state.pinCollapsed;
    try { this.state.pinCollapsed = sessionStorage.getItem(pinKey(first.fid)) !== "expanded"; }
    catch { /* 禁用存储时只记在当前表里 */ }
    return previous !== this.state.pinCollapsed;
  }

  togglePins(collapsed: boolean): void {
    this.state.pinCollapsed = collapsed;
    const first = this.pages[0];
    if (first.kind === "thread-list") {
      try { sessionStorage.setItem(pinKey(first.fid), collapsed ? "collapsed" : "expanded"); }
      catch { /* 隐私模式 */ }
    }
  }

  get filtered() { return this.state.filters.size > 0; }
  get canSort() { return this.column < this.model.columns.length && (this.model.headerRow >= 0 || this.pages[0].kind === "table"); }

  refresh(resetTop = false): void {
    this.model = buildList(this.pages, this.state, this.read);
    this.redraw(resetTop);
  }

  sort(dir: "asc" | "desc", c = this.column): void {
    this.state.sort = { c, dir };
    this.refresh(true);
  }

  filter(values: Set<string> | null, c = this.column): void {
    if (values) this.state.filters.set(c, values);
    else this.state.filters.delete(c);
    this.refresh(true);
  }

  clear(): void {
    this.state.filters.clear();
    this.state.sort = null;
    this.refresh(true);
  }

  header(root: HTMLElement, c: number, anchor: HTMLElement): void {
    openFilterMenu(root, anchor, {
      label: this.model.rows[this.model.headerRow].cells[c]!.text,
      values: this.model.filterValues(c), selected: this.state.filters.get(c),
      onFilter: (values) => this.filter(values, c),
      onSort: (dir) => this.sort(dir, c)
    });
  }
}

export function tableList(grid: GridModel, redraw: (resetTop: boolean) => void): ListView {
  return new ListView({ kind: "table", grid }, [], undefined, () => undefined, redraw);
}
