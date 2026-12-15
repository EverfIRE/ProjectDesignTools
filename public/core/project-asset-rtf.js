import { RTF_ASSET_MAX_BYTES } from './project-asset-types.js';

const header = [123, 92, 114, 116, 102, 49];
const isLetter = byte => byte >= 65 && byte <= 90 || byte >= 97 && byte <= 122;
const isDigit = byte => byte >= 48 && byte <= 57;
const isSpace = byte => byte === 32 || byte === 9 || byte === 10 || byte === 13;
const endsText = byte => byte === 10 || byte === 13 || byte === 92 || byte === 123 || byte === 125;
const hexDigit = byte => isDigit(byte) ? byte - 48
  : byte >= 65 && byte <= 70 ? byte - 55 : byte >= 97 && byte <= 102 ? byte - 87 : -1;
const invalid = () => Error('RTF 文档格式无效或超出预览范围');

export function rtfPrefixMatches(bytes) {
  return header.every((byte, index) => bytes[index] === byte) && !isDigit(bytes[header.length]) && !isLetter(bytes[header.length]);
}

// Read control words and text as bytes. In particular, binary groups can
// contain literal braces and backslashes that never affect the group stack.
function scanRtf(bytes, visit, signal) {
  if (!(bytes instanceof Uint8Array) || bytes.length > RTF_ASSET_MAX_BYTES || !rtfPrefixMatches(bytes)) throw invalid();
  let depth = 0;
  let offset = 0;
  let checkAt = 0;
  while (offset < bytes.length) {
    if (offset >= checkAt) { signal?.throwIfAborted(); checkAt = offset + 4096; }
    const byte = bytes[offset++];
    if (byte === 123) {
      if (++depth > 512) throw invalid();
      visit?.('start');
    } else if (byte === 125) {
      visit?.('end');
      if (--depth === 0) {
        while (isSpace(bytes[offset])) offset++;
        if (offset !== bytes.length) throw invalid();
        return;
      }
    } else if (byte === 92) {
      const first = bytes[offset++];
      if (first === undefined) throw invalid();
      if (isLetter(first)) {
        const start = offset - 1;
        while (isLetter(bytes[offset])) {
          if (++offset - start > 32) throw invalid();
        }
        const word = String.fromCharCode(...bytes.subarray(start, offset));
        const negative = bytes[offset] === 45 && isDigit(bytes[offset + 1]);
        if (negative) offset++;
        let parameter;
        if (isDigit(bytes[offset])) {
          parameter = 0;
          do {
            parameter = 10 * parameter + bytes[offset++] - 48;
            if (parameter > 2147483647) throw invalid();
          } while (isDigit(bytes[offset]));
          if (negative) parameter = -parameter;
        }
        if (bytes[offset] === 32) offset++;
        if (word === 'bin') {
          if (parameter === undefined || parameter < 0 || parameter > bytes.length - offset) throw invalid();
          offset += parameter;
        }
        visit?.('word', word, parameter);
      } else if (first === 39) {
        const high = hexDigit(bytes[offset++]), low = hexDigit(bytes[offset++]);
        if (high < 0 || low < 0) throw invalid();
        visit?.('hex', 16 * high + low);
      } else {
        if (first === 13 && bytes[offset] === 10) offset++;
        visit?.('symbol', first);
      }
    } else if (byte !== 10 && byte !== 13) {
      const start = offset - 1;
      while (offset < bytes.length && !endsText(bytes[offset])) offset++;
      if (visit) visit('text', bytes.subarray(start, offset));
    }
  }
  throw invalid();
}

export function isRtfAttachment(bytes) {
  try { scanRtf(bytes); return true; }
  catch { return false; }
}

const encodings = {
  65001:'utf-8', 874:'windows-874', 932:'shift_jis', 936:'gbk', 949:'euc-kr', 950:'big5',
  10000:'macintosh', 1250:'windows-1250', 1251:'windows-1251', 1252:'windows-1252', 1253:'windows-1253',
  1254:'windows-1254', 1255:'windows-1255', 1256:'windows-1256', 1257:'windows-1257', 1258:'windows-1258',
};
const charsets = { 77:10000, 128:932, 129:949, 134:936, 136:950, 161:1253, 162:1254, 163:1258,
  177:1255, 178:1256, 186:1257, 204:1251, 222:874, 238:1250 };
const nonBody = new Set(['colortbl', 'info', 'listtable', 'listoverridetable', 'revtbl', 'rsidtbl', 'generator',
  'themedata', 'colorschememapping', 'datastore', 'xmlnstbl', 'fldinst', 'filetbl', 'latentstyles', 'pn', 'listtext', 'pntext']);
const omittedBody = new Set(['pict', 'shppict', 'nonshppict', 'object', 'shp', 'footnote', 'annotation',
  'header', 'headerl', 'headerr', 'headerf', 'footer', 'footerl', 'footerr', 'footerf']);
export const RTF_STYLE = Object.freeze({ b:1, i:2, ul:4, strike:8 });
const alignments = { ql:'left', qr:'right', qc:'center', qj:'justify' };
const characters = { line:'\n', tab:'\t', cell:'\t', emdash:'—', endash:'–', bullet:'•', lquote:'‘', rquote:'’', ldblquote:'“', rdblquote:'”' };
const escaped = { 10:'\n', 13:'\n', 92:'\\', 123:'{', 125:'}', 126:'\u00a0', 45:'\u00ad', 95:'\u2011' };

export function readRtfAttachment(bytes, { signal } = {}) {
  const pages = [[]], stack = [];
  const fontPages = new Map();
  let codePage = 1252, defaultFont;
  let state = { mode:'body', style:0, align:'left', uc:1, hidden:false, deleted:false };
  let runs = [], decoder, fallback = 0, characterCount = 0, runCount = 0, paragraphCount = 0, omitted = false;
  const hex = new Uint8Array(1);

  function add(text) {
    if (state.mode !== 'body' || state.hidden || state.deleted || !text) return;
    text = text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/gu, '');
    if (!text) return;
    if ((characterCount += text.length) > 500_000) throw invalid();
    const prior = runs.at(-1);
    if (prior?.style === state.style) prior.text += text;
    else {
      if (++runCount > 20_000) throw invalid();
      runs.push({ style:state.style, text });
    }
  }
  function flushBytes() {
    if (decoder) add(decoder.decode());
    decoder = undefined;
  }
  function decoded(raw) {
    if (state.mode !== 'body' || state.hidden || state.deleted) return;
    if (fallback) {
      const skip = Math.min(fallback, raw.length);
      raw = raw.subarray(skip);
      fallback -= skip;
    }
    if (!raw.length) return;
    const page = fontPages.get(state.font ?? defaultFont) ?? codePage;
    const label = encodings[page];
    if (!label && raw.some(byte => byte >= 128)) throw invalid();
    decoder ??= new TextDecoder(label ?? 'windows-1252', { fatal:true });
    add(decoder.decode(raw, { stream:true }));
  }
  function paragraph(includeEmpty) {
    if (runs.length || includeEmpty) {
      if (++paragraphCount > 12_000) throw invalid();
      for (const run of runs) run.text = run.text.toWellFormed();
      pages.at(-1).push({ align:state.align, runs });
    }
    runs = [];
  }

  scanRtf(bytes, (kind, value, parameter) => {
    if (kind === 'text') { decoded(value); return; }
    if (kind === 'hex') { hex[0] = value; decoded(hex); return; }
    flushBytes();
    if (kind === 'start' || kind === 'end') {
      fallback = 0;
      if (kind === 'start') {
        stack.push(state);
        state = { ...state };
      } else {
        if (stack.length === 1) paragraph(false);
        state = stack.pop();
      }
      return;
    }
    if (kind === 'symbol') {
      if (value === 42 && state.mode !== 'styles') state.mode = 'skip';
      else if (Object.hasOwn(escaped, value)) {
        if (fallback) fallback--;
        else add(escaped[value]);
      }
      return;
    }
    if (state.mode === 'skip') return;
    if (value === 'fonttbl') { state.mode = 'fonts'; return; }
    if (value === 'stylesheet') { state.mode = 'styles'; return; }
    if (state.mode === 'styles') {
      // An inherited visibility style requires the original document reader.
      if ((value === 'v' || value === 'deleted') && parameter !== 0) throw invalid();
      return;
    }
    if (state.mode === 'fonts') {
      if (value === 'f') state.font = parameter;
      else if (value === 'fcharset' && state.font !== undefined && Object.hasOwn(charsets, parameter)) fontPages.set(state.font, charsets[parameter]);
      else if (value === 'cpg' && state.font !== undefined && parameter > 0) fontPages.set(state.font, parameter);
      return;
    }
    if (nonBody.has(value) || omittedBody.has(value)) {
      omitted ||= omittedBody.has(value);
      state.mode = 'skip';
      return;
    }
    if (fallback) {
      fallback--;
      return;
    }
    if (Object.hasOwn(characters, value)) { add(characters[value]); return; }
    if (Object.hasOwn(RTF_STYLE, value)) {
      state.style = parameter === 0 ? state.style & ~RTF_STYLE[value] : state.style | RTF_STYLE[value];
      return;
    }
    if (Object.hasOwn(alignments, value)) { state.align = alignments[value]; return; }
    switch (value) {
      case 'ansicpg': if (stack.length === 1 && parameter > 0) codePage = parameter; break;
      case 'mac': if (stack.length === 1) codePage = 10000; break;
      case 'pc': if (stack.length === 1) codePage = 437; break;
      case 'pca': if (stack.length === 1) codePage = 850; break;
      case 'deff': if (stack.length === 1) defaultFont = parameter; break;
      case 'f': state.font = parameter; break;
      case 'uc': if (parameter >= 0 && parameter <= 32) state.uc = parameter; break;
      case 'u':
        if (parameter === undefined || parameter < -32768 || parameter > 65535) throw invalid();
        add(String.fromCharCode(parameter & 0xffff));
        fallback = state.uc;
        break;
      case 'v': state.hidden = parameter !== 0; break;
      case 'deleted': state.deleted = parameter !== 0; break;
      case 'plain': state.style = 0; state.hidden = false; state.font = undefined; break;
      case 'ulnone': state.style &= ~RTF_STYLE.ul; break;
      case 'pard': state.align = 'left'; break;
      case 'par': case 'row': case 'sect': if (!state.hidden && !state.deleted) paragraph(true); break;
      case 'page':
        if (!state.hidden && !state.deleted) {
          if (pages.length >= 250) throw invalid();
          paragraph(false);
          pages.push([]);
        }
        break;
      case 'bin': case 'upr': omitted = true; break;
    }
  }, signal);
  return { pages, omitted };
}
