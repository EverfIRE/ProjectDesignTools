export const SMART_FORMULA_NA = 'SMART_FORMULA_NA';
export const SMART_FORMULA_DIV_ZERO = 'SMART_FORMULA_DIV_ZERO';
export const SMART_FORMULA_REF = 'SMART_FORMULA_REF';
export const SMART_FORMULA_NUM = 'SMART_FORMULA_NUM';

export function smartFormulaErrorType(error) {
  switch (error.code) {
    case SMART_FORMULA_DIV_ZERO: return 2;
    case SMART_FORMULA_REF: return 4;
    case SMART_FORMULA_NUM: return 6;
    case SMART_FORMULA_NA: return 7;
    default: return 3;
  }
}

const errorLabels = { 2: '#DIV/0!', 3: '#VALUE!', 4: '#REF!', 6: '#NUM!', 7: '#N/A' };

export function smartFormulaErrorLabel(error) {
  return error instanceof SmartFormulaCalculationError ? errorLabels[smartFormulaErrorType(error)] : '';
}

/** A value-level failure that can be handled inside a formula. */
export class SmartFormulaCalculationError extends Error {
  constructor(message, code) {
    super(message);
    if (code !== undefined) this.code = code;
  }
}
