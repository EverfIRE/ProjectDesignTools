// All browser dependencies and locales are bundled; no CDN or license server is used.
import { InterceptorEffectEnum } from '@univerjs/core';
import { SheetInterceptorService, INTERCEPTOR_POINT } from '@univerjs/sheets';
import { createUniver, LocaleType, mergeLocales } from '@univerjs/presets';
import { UniverSheetsCorePreset } from '@univerjs/preset-sheets-core';
import { UniverSheetsFilterPreset } from '@univerjs/preset-sheets-filter';
import { UniverSheetsSortPreset } from '@univerjs/preset-sheets-sort';
import { UniverSheetsFindReplacePreset } from '@univerjs/preset-sheets-find-replace';
import { UniverSheetsDataValidationPreset } from '@univerjs/preset-sheets-data-validation';
import { UniverSheetsConditionalFormattingPreset } from '@univerjs/preset-sheets-conditional-formatting';
import { UniverSheetsTablePreset } from '@univerjs/preset-sheets-table';
import coreZh from '@univerjs/preset-sheets-core/locales/zh-CN';
import filterZh from '@univerjs/preset-sheets-filter/locales/zh-CN';
import sortZh from '@univerjs/preset-sheets-sort/locales/zh-CN';
import findZh from '@univerjs/preset-sheets-find-replace/locales/zh-CN';
import validationZh from '@univerjs/preset-sheets-data-validation/locales/zh-CN';
import conditionalZh from '@univerjs/preset-sheets-conditional-formatting/locales/zh-CN';
import tableZh from '@univerjs/preset-sheets-table/locales/zh-CN';
import '@univerjs/preset-sheets-core/lib/index.css';
import '@univerjs/preset-sheets-filter/lib/index.css';
import '@univerjs/preset-sheets-sort/lib/index.css';
import '@univerjs/preset-sheets-find-replace/lib/index.css';
import '@univerjs/preset-sheets-data-validation/lib/index.css';
import '@univerjs/preset-sheets-conditional-formatting/lib/index.css';
import '@univerjs/preset-sheets-table/lib/index.css';
export const version = '1.3.1';
export function createSpreadsheetRuntime(container) {
 const runtime = createUniver({
  locale: LocaleType.ZH_CN,
  locales: { [LocaleType.ZH_CN]: mergeLocales(coreZh, filterZh, sortZh, findZh, validationZh, conditionalZh, tableZh) },
  presets: [
   UniverSheetsCorePreset({ container, header: true, toolbar: true, formulaBar: true, footer: {} }),
   UniverSheetsFilterPreset(), UniverSheetsSortPreset(), UniverSheetsFindReplacePreset(),
   UniverSheetsDataValidationPreset(), UniverSheetsConditionalFormattingPreset(),
   UniverSheetsTablePreset(),
  ],
 });
 // A display-only fallback keeps explicit cell, row, column and sheet colors
 // intact. The renderer resolves this token again when its palette changes.
 runtime.installTheme = automaticCellInk => runtime.univer.__getInjector().get(SheetInterceptorService).intercept(INTERCEPTOR_POINT.CELL_CONTENT, {
  effect: InterceptorEffectEnum.Style,
  handler(cell, {worksheet, row, col}, next) {
   if (!cell || (cell.v == null && !cell.f && !cell.p)) return next(cell);
   const style = worksheet.getComposedCellStyleByCellData(row, col, cell);
   if (style?.cl) return next(cell);
   const rgb = automaticCellInk(style?.bg?.rgb) || 'gray.900';
   return next({...cell, themeStyle: {...cell.themeStyle, cl: {rgb}}});
  },
 });
 return runtime;
}
