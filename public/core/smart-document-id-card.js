import { isSmartDocumentDate, smartDateTimeInShanghai } from './smart-document-temporal.js';

export const SMART_ID_CARD_LENGTH = 18;

// GB 11643-1999, sections 5.1.1 through 5.1.4. Only the province prefix is resolved.
const provinces = {
  11: '北京', 12: '天津', 13: '河北', 14: '山西', 15: '内蒙古',
  21: '辽宁', 22: '吉林', 23: '黑龙江',
  31: '上海', 32: '江苏', 33: '浙江', 34: '安徽', 35: '福建', 36: '江西', 37: '山东',
  41: '河南', 42: '湖北', 43: '湖南', 44: '广东', 45: '广西', 46: '海南',
  50: '重庆', 51: '四川', 52: '贵州', 53: '云南', 54: '西藏',
  61: '陕西', 62: '甘肃', 63: '青海', 64: '宁夏', 65: '新疆',
};
const weights = [7, 9, 10, 5, 8, 4, 2, 1, 6, 3, 7, 9, 10, 5, 8, 4, 2];
const checkCharacters = '10X98765432';

export function inspectSmartIdCard(value, now = Date.now()) {
  if (typeof value !== 'string') return { error: '身份证号码须为文本' };
  const province = provinces[value.slice(0, 2)];
  if (value.length !== SMART_ID_CARD_LENGTH || !/^[0-9]{17}[0-9Xx]$/.test(value)) {
    return { province, error: `请输入 ${SMART_ID_CARD_LENGTH} 位身份证号码` };
  }
  if (!province) return { error: '地区代码无效' };
  const birthDate = `${value.slice(6, 10)}-${value.slice(10, 12)}-${value.slice(12, 14)}`;
  const instant = new Date(now).getTime();
  const today = isSmartDocumentDate(now) ? now
    : Number.isFinite(instant) ? smartDateTimeInShanghai(instant).slice(0, 10) : '';
  if (!isSmartDocumentDate(birthDate) || !today || birthDate > today) {
    return { province, error: '生日无效' };
  }
  const weightedSum = weights.reduce((sum, weight, index) => sum + Number(value[index]) * weight, 0);
  if (value.at(-1).toUpperCase() !== checkCharacters[weightedSum % 11]) return { province, error: '校验码无效' };
  return { province, birthDate, sex: Number(value[16]) % 2 ? '男' : '女' };
}

export function normalizeSmartIdCard(value, path) {
  if (value == null || value === '') return null;
  const { error } = inspectSmartIdCard(value);
  if (error) throw Error(path ? `${path}: ${error}` : error);
  return value.toUpperCase();
}
