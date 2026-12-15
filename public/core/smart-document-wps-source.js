import { sha256Bytes } from './portable-archive.js';
import { projectAssetMime } from './project-asset-types.js';

const cloudFileId = '^(?!0$)[A-Za-z0-9_-]{1,128}$';
const cloudFileIdPattern = new RegExp(cloudFileId, 'u');
const encoder = new TextEncoder();
const wpsHostname = '(?:[a-z0-9-]+\\.)*(?:kdocs\\.cn|wps\\.cn|wps365\\.com|wps\\.com)';
const wpsHostnamePattern = new RegExp('^' + wpsHostname + '$', 'u');
const originalPath = /^\/l\/([A-Za-z0-9_-]{1,256})\/?$/u;
export const WPS_CLOUD_ORIGINAL_LINK_PATTERN = '^https://' + wpsHostname + '/l/[A-Za-z0-9_-]{1,256}$';

function parseWpsCloudHttpsUrl(value) {
  if (typeof value !== 'string' || value.length > 4096 || !/^https:\/\//i.test(value)
    || /[\s\\\u0000-\u001f\u007f-\u009f]/u.test(value)) return undefined;
  try {
    const url = new URL(value);
    if (!url.port && !url.username && !url.password && wpsHostnamePattern.test(url.hostname)) return url;
  } catch {}
}

export function stableWpsCloudOriginalLink(value, expectedLinkId) {
  const url = parseWpsCloudHttpsUrl(value);
  const id = url && originalPath.exec(url.pathname)?.[1];
  if (!id || expectedLinkId != null && expectedLinkId !== '' && expectedLinkId !== id) return undefined;
  return url.origin + '/l/' + id;
}

export function safeWpsCloudDownloadUrl(value) {
  return parseWpsCloudHttpsUrl(value) && !value.includes('#') ? value : undefined;
}

export function isKnownNonDbsheetName(name) {
  // WPS cloud metadata can return a native title without a file extension.
  return Boolean(projectAssetMime(name) ||
    /\.(?:ksheet|otl|form|doc[m]?|wps|wpt|xls[m]?|et|ett|ppt[m]?|dps|dpt|dwg|dxf|bmp|svg|rar|7z)\s*$/iu.test(name));
}

export const SMART_WPS_RELATION_SOURCE_ID_PATTERN = '^wps_[a-f0-9]{60}$';
export const SMART_WPS_RELATION_SOURCE_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['driveId', 'fileId'],
  properties: {
    driveId: { type: 'string', pattern: cloudFileId },
    fileId: { type: 'string', pattern: cloudFileId },
  },
};

export function normalizeSmartWpsRelationSource(input) {
  const invalid = () => { throw Error('WPS 云文件来源只接受有效的 driveId 和 fileId'); };
  if (!input || typeof input !== 'object' || ![Object.prototype, null].includes(Object.getPrototypeOf(input))) invalid();
  const descriptors = Object.getOwnPropertyDescriptors(input);
  const drive = descriptors.driveId, file = descriptors.fileId;
  if (Reflect.ownKeys(descriptors).length !== 2 || !drive?.enumerable || !file?.enumerable
    || typeof drive.value !== 'string' || !cloudFileIdPattern.test(drive.value)
    || typeof file.value !== 'string' || !cloudFileIdPattern.test(file.value)) invalid();
  return { driveId: drive.value, fileId: file.value };
}

export function smartWpsRelationSourceId(input) {
  const { driveId, fileId } = normalizeSmartWpsRelationSource(input);
  return 'wps_' + sha256Bytes(encoder.encode(JSON.stringify([driveId, fileId]))).slice(0, 60);
}
