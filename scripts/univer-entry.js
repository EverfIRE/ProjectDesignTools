// All browser dependencies and locales are bundled; no CDN or license server is used.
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
 return createUniver({
  locale: LocaleType.ZH_CN,
  locales: { [LocaleType.ZH_CN]: mergeLocales(coreZh, filterZh, sortZh, findZh, validationZh, conditionalZh, tableZh) },
  presets: [
   UniverSheetsCorePreset({ container, header: true, toolbar: true, formulaBar: true, footer: {} }),
   UniverSheetsFilterPreset(), UniverSheetsSortPreset(), UniverSheetsFindReplacePreset(),
   UniverSheetsDataValidationPreset(), UniverSheetsConditionalFormattingPreset(),
   UniverSheetsTablePreset(),
  ],
 });
}
