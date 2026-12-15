import { normalizeWorkbook } from './spreadsheet.js';
import { validateNativeEnvelope, projectNativeSnapshot, makeNativeSnapshot, NATIVE_SPREADSHEET_VERSION } from './spreadsheet-native.js';
export function workbookToNative(input) {const w=normalizeWorkbook(input);return w.native?structuredClone(w.native.snapshot):makeNativeSnapshot(w);}
export function nativeToWorkbook(snapshot,activeSheet,previous) {
 const native=validateNativeEnvelope({engine:'univer',formatVersion:1,version:NATIVE_SPREADSHEET_VERSION,snapshot});
 const model=projectNativeSnapshot(native.snapshot,activeSheet);
 if(previous?.sourceFile)model.sourceFile=structuredClone(previous.sourceFile);
 if(previous?.extensions)model.extensions=structuredClone(previous.extensions);
 return normalizeWorkbook({...model,native});
}
