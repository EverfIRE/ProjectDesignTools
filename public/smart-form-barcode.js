import { bindSmartBarcodeControls } from './smart-document-barcode-controls.js';
import { controlValue } from './smart-document-render.js';

export function publishedBarcodeControl(question, input) {
  const owner = input.ownerDocument;
  const group = owner.createElement('div');
  group.className = 'sf-barcode sd-barcode-cell';
  group.dataset.barcodeControl = '';
  input.dataset.barcodeValue = '';
  input.dataset.barcodeData = 'null';
  input.spellcheck = false;
  input.rows = 1;
  input.maxLength = question.maxLength || 32767;
  const scan = owner.createElement('button');
  scan.type = 'button';
  scan.dataset.barcodeScan = '';
  scan.setAttribute('aria-haspopup', 'dialog');
  scan.textContent = '扫码录入';
  group.append(input, scan);
  return {
    element: group,
    read() {
      const stored = controlValue(input);
      return (stored?.barcodeScan ?? stored) || undefined;
    },
    write(value) {
      input.dataset.barcodeData = JSON.stringify(value);
      input.value = String(value);
    },
  };
}

export function bindPublishedBarcodeControls(host, canEdit) {
  return bindSmartBarcodeControls(host, { canEdit });
}
