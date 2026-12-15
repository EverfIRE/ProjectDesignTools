/** Headless runtime shared by the isolated preview worker and real engine tests. */
import { Univer, LocaleType, mergeLocales } from '@univerjs/core';
import { UniverSheetsPlugin } from '@univerjs/sheets';
import { FormulaDataModel, UniverFormulaEnginePlugin } from '@univerjs/engine-formula';
import { UniverSheetsFormulaPlugin } from '@univerjs/sheets-formula';
import { UniverSheetsTablePlugin } from '@univerjs/sheets-table';
import { FUniver } from '@univerjs/core/facade';
import '@univerjs/sheets/facade';
import '@univerjs/engine-formula/facade';
import '@univerjs/sheets-table/facade';
import zh from '@univerjs/sheets/locale/zh-CN';
import formulaZh from '@univerjs/sheets-formula/locale/zh-CN';
import tableZh from '@univerjs/sheets-table/locale/zh-CN';

export function createPreviewFormulaRuntime(snapshot) {
  const univer = new Univer({ locale: LocaleType.ZH_CN, locales: { [LocaleType.ZH_CN]: mergeLocales(zh, formulaZh, tableZh) } });
  try {
    for (const plugin of [UniverSheetsPlugin, UniverFormulaEnginePlugin, UniverSheetsFormulaPlugin, UniverSheetsTablePlugin]) univer.registerPlugin(plugin);
    const api = FUniver.newAPI(univer);
    const workbook = api.createWorkbook(snapshot);
    // This isolated workbook can apply engine results, but cannot accept user edits.
    workbook.setEditable(false);
    return {
      api, workbook,
      // Univer saves anchor values but keeps spilled children in the formula model.
      // This pinned bridge reads them only from this disposable calculation instance.
      getArrayFormulaCellData: () => univer.__getInjector().get(FormulaDataModel).getArrayFormulaCellData()[snapshot.id] || {},
      dispose: () => univer.dispose(),
    };
  } catch (error) {
    univer.dispose(); throw error;
  }
}
