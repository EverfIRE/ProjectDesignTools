import { PROJECT_PRESENTATION_FILE_BYTES } from './project-asset-types.js';

export const STANDARD_REQUEST_BODY_MS = 5 * 60_000;
export const LARGE_REQUEST_BODY_MS = 75 * 60_000;
export const LARGE_TRANSFER_RESULT_MS = LARGE_REQUEST_BODY_MS + 15 * 60_000;
export const LARGE_TRANSFER_ABOVE_BYTES = PROJECT_PRESENTATION_FILE_BYTES;

export function projectTransferTimeout(bytes, ordinaryMs) {
  return Number.isSafeInteger(bytes) && bytes > LARGE_TRANSFER_ABOVE_BYTES
    ? LARGE_TRANSFER_RESULT_MS : ordinaryMs;
}
