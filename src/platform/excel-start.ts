// 由 Chrome 在 Excel 皮肤开启期间持久注册，无需等待存储或后台唤醒。
import { isolateExcelDocument } from "../remake/excel/host/isolation";

isolateExcelDocument(window);
