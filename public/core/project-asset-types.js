export const PROJECT_ASSET_FILE_BYTES = 100 * 1024 * 1024;
export const PROJECT_PRESENTATION_FILE_BYTES = 200_000_000;
export const PROJECT_ASSET_MAX_FILE_BYTES = 6_000_000_000;
export const PROJECT_MEDIA_BYTES = 8 * 1024 * 1024 * 1024;
export const PROJECT_MEDIA_LIMIT_LABEL = '8 GiB';
export const PROJECT_BACKUP_ARCHIVE_BYTES = PROJECT_MEDIA_BYTES + 112 * 1024 * 1024;
export const PROJECT_BACKUP_ARCHIVE_LIMIT_LABEL = '8304 MiB';
export const KEYNOTE_ASSET_MIME = 'application/vnd.apple.keynote';
export const LEGACY_WORD_ASSET_MIME = 'application/msword';
export const RTF_ASSET_MIME = 'application/rtf';
export const RTF_ASSET_MAX_BYTES = 10 * 1024 * 1024;
export const DXF_ASSET_MIME = 'application/dxf';
export const DWG_ASSET_MIME = 'application/dwg';
export const OFD_ASSET_MIME = 'application/ofd';
export const DOTX_ASSET_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.template';
export const DOCM_ASSET_MIME = 'application/vnd.ms-word.document.macroenabled.12';
export const DOTM_ASSET_MIME = 'application/vnd.ms-word.template.macroenabled.12';
export const XLTX_ASSET_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.template';
export const XLSM_ASSET_MIME = 'application/vnd.ms-excel.sheet.macroenabled.12';
export const XLTM_ASSET_MIME = 'application/vnd.ms-excel.template.macroenabled.12';
export const PPSX_ASSET_MIME = 'application/vnd.openxmlformats-officedocument.presentationml.slideshow';
export const POTX_ASSET_MIME = 'application/vnd.openxmlformats-officedocument.presentationml.template';
export const PPTM_ASSET_MIME = 'application/vnd.ms-powerpoint.presentation.macroenabled.12';
export const PPSM_ASSET_MIME = 'application/vnd.ms-powerpoint.slideshow.macroenabled.12';
export const POTM_ASSET_MIME = 'application/vnd.ms-powerpoint.template.macroenabled.12';
export const WORD_ATTACHMENT_PREVIEW_FORMATS = Object.freeze(['doc', 'docx', 'dotx', 'docm', 'dotm', 'rtf']);
export const XML_PRESENTATION_ATTACHMENT_FORMATS = Object.freeze(['pptx', 'ppsx', 'potx', 'pptm', 'ppsm', 'potm']);
export const MACRO_OFFICE_ASSET_MAIN_TYPES = Object.freeze({
  [DOCM_ASSET_MIME]: 'application/vnd.ms-word.document.macroEnabled.main+xml',
  [DOTM_ASSET_MIME]: 'application/vnd.ms-word.template.macroEnabledTemplate.main+xml',
  [XLSM_ASSET_MIME]: 'application/vnd.ms-excel.sheet.macroEnabled.main+xml',
  [XLTM_ASSET_MIME]: 'application/vnd.ms-excel.template.macroEnabled.main+xml',
  [PPTM_ASSET_MIME]: 'application/vnd.ms-powerpoint.presentation.macroEnabled.main+xml',
  [PPSM_ASSET_MIME]: 'application/vnd.ms-powerpoint.slideshow.macroEnabled.main+xml',
  [POTM_ASSET_MIME]: 'application/vnd.ms-powerpoint.template.macroEnabled.main+xml',
});
export const PROJECT_ASSET_MIME_EXTENSIONS = Object.freeze({
  'model/obj': 'obj', 'model/fbx': 'fbx', 'model/x-maya-ascii': 'ma', 'model/x-maya-binary': 'mb',
  'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'image/bmp': 'bmp',
  'video/mp4': 'mp4', 'video/webm': 'webm', 'video/ogg': 'ogv', 'audio/ogg': 'ogg', 'application/ogg': 'ogg',
  'video/quicktime': 'mov', 'audio/mpeg': 'mp3', 'audio/wav': 'wav', 'audio/flac': 'flac',
  'application/pdf': 'pdf', 'application/zip': 'zip', 'text/plain': 'txt', 'text/csv': 'csv', 'application/xml': 'xml',
  [DXF_ASSET_MIME]: 'dxf',
  [DWG_ASSET_MIME]: 'dwg',
  [OFD_ASSET_MIME]: 'ofd',
  [LEGACY_WORD_ASSET_MIME]: 'doc',
  [RTF_ASSET_MIME]: 'rtf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  [DOTX_ASSET_MIME]: 'dotx',
  [DOCM_ASSET_MIME]: 'docm',
  [DOTM_ASSET_MIME]: 'dotm',
  'application/vnd.ms-excel': 'xls',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  [XLTX_ASSET_MIME]: 'xltx',
  [XLSM_ASSET_MIME]: 'xlsm',
  [XLTM_ASSET_MIME]: 'xltm',
  'application/vnd.ms-powerpoint': 'ppt',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
  [PPSX_ASSET_MIME]: 'ppsx',
  [POTX_ASSET_MIME]: 'potx',
  [PPTM_ASSET_MIME]: 'pptm',
  [PPSM_ASSET_MIME]: 'ppsm',
  [POTM_ASSET_MIME]: 'potm',
  [KEYNOTE_ASSET_MIME]: 'key',
});
const legacyOfficeExtensions = Object.freeze({
  dot: LEGACY_WORD_ASSET_MIME,
  wps: LEGACY_WORD_ASSET_MIME,
  wpt: LEGACY_WORD_ASSET_MIME,
  xlt: 'application/vnd.ms-excel',
  et: 'application/vnd.ms-excel',
  ett: 'application/vnd.ms-excel',
  pot: 'application/vnd.ms-powerpoint',
  pps: 'application/vnd.ms-powerpoint',
  dps: 'application/vnd.ms-powerpoint',
  dpt: 'application/vnd.ms-powerpoint',
});
const byExtension = Object.freeze({
  ...Object.fromEntries(Object.entries(PROJECT_ASSET_MIME_EXTENSIONS).map(([mime, extension]) => [extension, mime])),
  ...legacyOfficeExtensions,
  jpeg: 'image/jpeg', ogg: 'video/ogg',
});
const aliases = Object.freeze({ 'audio/x-wav': 'audio/wav', 'audio/wave': 'audio/wav', 'audio/vnd.wave': 'audio/wav',
  'image/x-ms-bmp': 'image/bmp', 'image/x-bmp': 'image/bmp',
  'audio/mp3': 'audio/mpeg', 'audio/x-flac': 'audio/flac', 'application/x-zip-compressed': 'application/zip', 'text/xml': 'application/xml',
  'application/mspowerpoint': 'application/vnd.ms-powerpoint', 'application/x-iwork-keynote-sffkey': KEYNOTE_ASSET_MIME,
  'application/x-dxf': DXF_ASSET_MIME, 'image/vnd.dxf': DXF_ASSET_MIME, 'image/x-dxf': DXF_ASSET_MIME,
  'application/acad': DWG_ASSET_MIME, 'application/x-acad': DWG_ASSET_MIME, 'application/x-dwg': DWG_ASSET_MIME,
  'image/vnd.dwg': DWG_ASSET_MIME, 'image/x-dwg': DWG_ASSET_MIME, 'text/rtf': RTF_ASSET_MIME });
const projectAssetRoute = /^(\/api\/projects\/[A-Za-z_][A-Za-z0-9_-]{0,63}\/assets\/a_[a-f0-9]{32})(?:\?([^#]*))?(#.*)?$/;
const inlineTypes = new Set([
  'image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/bmp', 'video/mp4', 'video/quicktime', 'video/webm', 'video/ogg',
  'audio/ogg', 'application/ogg', 'audio/mpeg', 'audio/wav', 'audio/flac',
]);
const strictOfficeMimes = new Set([DOTX_ASSET_MIME, XLTX_ASSET_MIME, PPSX_ASSET_MIME, POTX_ASSET_MIME, ...Object.keys(MACRO_OFFICE_ASSET_MAIN_TYPES)]);
const largePresentationMimes = new Set([
  KEYNOTE_ASSET_MIME, 'application/vnd.ms-powerpoint', 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
]);
const largeAudioVideoMimes = new Set(['video/mp4', 'video/quicktime', 'audio/mpeg', 'audio/flac']);
const standardFileLimit = Object.freeze({ bytes: PROJECT_ASSET_FILE_BYTES, label: '100 MiB' });
const presentationFileLimit = Object.freeze({ bytes: PROJECT_PRESENTATION_FILE_BYTES, label: '200 MB' });
const largeAudioVideoFileLimit = Object.freeze({ bytes: PROJECT_ASSET_MAX_FILE_BYTES, label: '6 GB' });
const rtfFileLimit = Object.freeze({ bytes: RTF_ASSET_MAX_BYTES, label: '10 MiB' });
export const PROJECT_ASSET_ACCEPT = Object.keys(byExtension).map(extension => `.${extension}`).join(',');
export const isProjectAssetMime = mime => typeof mime === 'string' && Object.hasOwn(PROJECT_ASSET_MIME_EXTENSIONS, mime);
export const isInlineProjectAsset = mime => inlineTypes.has(mime);
export function projectAssetFileLimit(mime) {
  if (mime === RTF_ASSET_MIME) return rtfFileLimit;
  if (largeAudioVideoMimes.has(mime)) return largeAudioVideoFileLimit;
  return largePresentationMimes.has(mime) ? presentationFileLimit : standardFileLimit;
}
export const isProjectAssetSize = (mime, size) => Number.isSafeInteger(size) && size > 0 && size <= projectAssetFileLimit(mime).bytes;

export const isMayaMime = mime => mime === 'model/x-maya-ascii' || mime === 'model/x-maya-binary';
export const isModelMime = mime => mime === 'model/obj' || mime === 'model/fbx' || isMayaMime(mime);
export function modelFileMime(file) {
  const mime = projectAssetMime(file?.name);
  return isModelMime(mime) ? mime : '';
}

export function projectAssetMime(name, declared = '') {
  const extension = typeof name === 'string' ? /\.([A-Za-z0-9]+)$/.exec(name)?.[1].toLowerCase() : null;
  const inferred = extension && Object.hasOwn(byExtension, extension) ? byExtension[extension] : '';
  if (typeof declared !== 'string') return '';
  const type = declared.split(';', 1)[0].trim().toLowerCase();
  const mime = Object.hasOwn(aliases, type) ? aliases[type] : type;
  if (!mime || mime === 'application/octet-stream') return inferred;
  if (isMayaMime(inferred)) {
    const mayaTypes = extension === 'ma' ? ['text/plain','application/x-maya-ascii'] : ['application/x-maya-binary'];
    return mime === inferred || mime === 'application/x-maya' || mayaTypes.includes(mime) ? inferred : '';
  }
  if (isMayaMime(mime)) return '';
  if (inferred === 'model/obj') return [inferred,'text/plain','application/x-obj'].includes(mime) ? inferred : '';
  if (inferred === 'model/fbx') return [inferred,'text/plain','application/x-fbx','application/vnd.autodesk.fbx'].includes(mime) ? inferred : '';
  if (mime === 'application/kswps' && (extension === 'wps' || extension === 'wpt')) return inferred;
  if (inferred === DXF_ASSET_MIME) return mime === inferred || mime === 'text/plain' ? inferred : '';
  if (inferred === DWG_ASSET_MIME && mime !== inferred) return '';
  if (inferred === OFD_ASSET_MIME) return mime === inferred || mime === 'application/zip' ? inferred : '';
  if (Object.hasOwn(legacyOfficeExtensions, extension)) return mime === inferred ? mime : '';
  if (inferred === LEGACY_WORD_ASSET_MIME && mime !== LEGACY_WORD_ASSET_MIME) return '';
  if (inferred === 'text/csv' && ['text/plain', 'application/vnd.ms-excel'].includes(mime)) return inferred;
  if (mime === 'application/zip' && (strictOfficeMimes.has(inferred) || ['docx', 'xlsx', 'pptx', 'key'].includes(extension))) return inferred;
  if (strictOfficeMimes.has(inferred) && mime !== inferred) return '';
  return isProjectAssetMime(mime) ? mime : '';
}

/** Preserve a recognized original extension and give ambiguous names a safe one. */
export function projectAssetDownloadName(name, mime) {
  const extension = PROJECT_ASSET_MIME_EXTENSIONS[mime];
  if (!extension) return name;
  const suffix = name.toLowerCase().split('.').at(-1);
  const ogg = suffix === 'ogg' && ['ogg', 'ogv'].includes(extension);
  const legacyOffice = Object.hasOwn(legacyOfficeExtensions, suffix) && legacyOfficeExtensions[suffix] === mime;
  if (name.includes('.') && (suffix === extension || mime === 'image/jpeg' && suffix === 'jpeg' || ogg || legacyOffice)) return name;
  return `${name}.${extension}`;
}

export function projectAssetDownloadUrl(reference) {
  if (typeof reference !== 'string') return '';
  const match = projectAssetRoute.exec(reference);
  if (!match) return reference;
  const params = new URLSearchParams(match[2]);
  params.set('download', '1');
  return `${match[1]}?${params}${match[3] ?? ''}`;
}

export function projectAssetPdfPreviewUrl(reference) {
  const match = projectAssetRoute.exec(reference);
  if (!match) return '';
  const params = new URLSearchParams(match[2]);
  params.delete('download');
  params.set('preview', '1');
  return `${match[1]}?${params}${match[3] ?? ''}`;
}

export async function verifyProjectAssetBlob(blob, mime) {
  if (!(blob instanceof Blob)) return false;
  const { verifyProjectAsset } = await import('./project-asset-validation.js');
  return verifyProjectAsset(blob.size, mime, async (offset, length) => new Uint8Array(await blob.slice(offset, offset + length).arrayBuffer()));
}
