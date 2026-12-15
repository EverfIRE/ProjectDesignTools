import test from 'node:test';
import assert from 'node:assert/strict';
import {
 DEFAULT_THEME,THEME_FIELDS,THEME_PRESETS,THEME_SCHEMA,THEME_STORAGE_KEY,
 validateTheme,parseTheme,serializeTheme,themeCSSVariables,
 readThemePreference,saveThemePreference,resetThemePreference,getThemeWarnings,
} from '../public/core/theme.js';

const copy=()=>structuredClone(DEFAULT_THEME);
const storage=()=>{const values=new Map([['unrelated','keep']]);return {values,getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,value),removeItem:key=>values.delete(key)};};

test('theme presets follow the same documented schema and keep the green default',()=>{
 assert.equal(DEFAULT_THEME.colors.primary,'#287961');
 assert.equal(THEME_FIELDS.length,25);
 for(const preset of THEME_PRESETS)assert.deepEqual(validateTheme(preset.theme),preset.theme);
 assert.equal(THEME_SCHEMA.additionalProperties,false);
 assert.deepEqual(THEME_SCHEMA.properties.colors.required,THEME_FIELDS.filter(field=>!field.optional).map(field=>field.key));
 for(const preset of THEME_PRESETS)assert.equal(getThemeWarnings(preset.theme).length,0,preset.id);
});

test('theme validation rejects partial, unknown and executable CSS values',()=>{
 for(const value of [null,[],{},'green'])assert.throws(()=>validateTheme(value));
 const missing=copy();delete missing.colors.surface;assert.throws(()=>validateTheme(missing),/surface/);
 const extra=copy();extra.colors.fill='#ffffff';assert.throws(()=>validateTheme(extra),/fill/);
 for(const color of ['red','#fff','url(https://bad.test/a)','var(--secret)','expression(alert(1))','#000000;display:none']){
  const changed=copy();changed.colors.primary=color;assert.throws(()=>validateTheme(changed),/primary/);
 }
 const unknown=copy();unknown.customCSS='body{display:none}';assert.throws(()=>validateTheme(unknown),/customCSS/);
 const version=copy();version.schemaVersion=2;assert.throws(()=>validateTheme(version),/schemaVersion/);
 const scheme=copy();scheme.colorScheme='system';assert.throws(()=>validateTheme(scheme),/colorScheme/);
 const badName=copy();badName.name=' '.repeat(2);assert.throws(()=>validateTheme(badName),/name/);
});

test('theme parser bounds file size, reports JSON errors and rejects dangerous extra keys',()=>{
 assert.throws(()=>parseTheme('{'),/JSON/);
 assert.throws(()=>parseTheme(' '.repeat(65537)),/64/);
 const text=serializeTheme(DEFAULT_THEME).replace('"colors": {','"colors": {"__proto__":"#ffffff",');
 assert.throws(()=>parseTheme(text),/__proto__/);
});

test('theme serialization round trips without mutating input or shared presets',()=>{
 const theme=copy();theme.name=' 自定义主题 ';theme.colors.primary='#ABCDEF';
 const normalized=validateTheme(theme);
 assert.equal(normalized.name,'自定义主题');assert.equal(normalized.colors.primary,'#abcdef');
 assert.equal(theme.colors.primary,'#ABCDEF');assert.equal(DEFAULT_THEME.colors.primary,'#287961');
 assert.deepEqual(parseTheme(serializeTheme(theme)),normalized);
 const vars=themeCSSVariables(theme);
 assert.equal(vars['--w-primary'],'#abcdef');assert.equal(vars['--w-surface'],'#ffffff');
 assert.equal(Object.keys(vars).length,25);
 assert.ok(!Object.keys(vars).some(key=>/fill|stroke|node|edge/.test(key)));
});

test('saving is local and stores only a valid complete theme',()=>{
 const local=storage();const theme=copy();theme.name='个人主题';
 assert.deepEqual(saveThemePreference(local,theme),theme);
 assert.equal(local.values.get('unrelated'),'keep');
 assert.deepEqual(readThemePreference(local),{theme,error:null,source:'saved'});
 const invalid=copy();invalid.colors.text='inherit';assert.throws(()=>saveThemePreference(local,invalid));
 assert.equal(readThemePreference(local).theme.name,'个人主题');
 resetThemePreference(local);
 assert.equal(local.values.has(THEME_STORAGE_KEY),false);
 assert.equal(local.values.get('unrelated'),'keep');
 assert.deepEqual(readThemePreference(local),{theme:DEFAULT_THEME,error:null,source:'default'});
});

test('unavailable or corrupt storage falls back safely and write failures are never reported saved',()=>{
 const local=storage();local.values.set(THEME_STORAGE_KEY,'{bad json');
 const invalid=readThemePreference(local);assert.equal(invalid.source,'fallback');assert.ok(invalid.error);assert.deepEqual(invalid.theme,DEFAULT_THEME);
 assert.equal(local.values.get(THEME_STORAGE_KEY),'{bad json','reading never overwrites broken data');
 const denied={getItem(){throw new Error('denied');},setItem(){throw new Error('quota');},removeItem(){throw new Error('denied');}};
 assert.equal(readThemePreference(denied).source,'fallback');
 assert.throws(()=>saveThemePreference(denied,DEFAULT_THEME),/保存失败/);
 assert.throws(()=>resetThemePreference(denied),/恢复失败/);
});

test('low contrast produces actionable warnings without forbidding deliberate palettes',()=>{
 const theme=copy();theme.colors.text=theme.colors.surface;
 assert.doesNotThrow(()=>validateTheme(theme));
 assert.ok(getThemeWarnings(theme).some(item=>item.includes('正文')&&item.includes('1.00')));
});

test('optional heading color inherits the configured text and survives JSON round trips',()=>{
 const theme=copy();theme.colors.text='#42317a';
 assert.equal(themeCSSVariables(theme)['--w-heading-text'],'#42317a');
 assert.equal(parseTheme(serializeTheme(theme)).colors.headingText,undefined);
 theme.colors.headingText='#a93a18';
 assert.equal(themeCSSVariables(theme)['--w-heading-text'],'#a93a18');
 assert.equal(parseTheme(serializeTheme(theme)).colors.headingText,'#a93a18');
 theme.colors.headingText='inherit';
 assert.throws(()=>validateTheme(theme),/headingText/);
});
