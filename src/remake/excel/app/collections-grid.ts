import type { FavPage, GuidePage, NotificationsPage } from "../model";
import { buildList } from "./list-model";

export { listRows as collectionRows } from "./list-model";

export function collectionGrid(page: GuidePage | NotificationsPage | FavPage) {
  return buildList([page]);
}
