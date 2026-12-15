import test from 'node:test';
import assert from 'node:assert/strict';
const formula = await import('../public/core/formula.js').catch(error => {
  if (error.code === 'ERR_MODULE_NOT_FOUND') return {};
  throw error;
});
function call(name, ...args) {
  assert.equal(typeof formula[name], 'function', `${name} implements bounded formula parsing`);
  return formula[name](...args);
}
const calc = (source, values = {}) => call('evaluateExpression', source, values);
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-10, `${actual} ≈ ${expected}`);

test('formula: arithmetic, right-associative powers, scientific notation, constants and functions', () => {
  near(calc('2 + 3 * 4'), 14);
  near(calc('2^3^2'), 512);
  near(calc('-2^2'), -4);
  near(calc('2^-2'), 0.25);
  near(calc('(-2)^2'), 4);
  near(calc('1e-3 + 2.5E+2'), 250.001);
  near(calc('sin(pi / 2) + cos(0) + log(e) + sqrt(9) + abs(-2)'), 8);
  near(calc('min(2,3) + max(2,3) + pow(2,3) + log10(100) + exp(0)'), 16);
  near(calc('a * sin(x)', {a: 2, x: Math.PI / 2}), 2);
  near(calc('atan2(1,1) + floor(1.9) + ceil(1.1) + round(1.6) + sign(-1)'), Math.PI / 4 + 4);
});

test('formula: scope is explicit and does not inherit object properties', () => {
  const compiled = call('compileExpression', 'a*x+b', {variables:['x','a','b']});
  assert.deepEqual(compiled.variables, ['a','x','b']);
  near(compiled.evaluate({x:2,a:3,b:4}), 10);
  assert.throws(() => compiled.evaluate(Object.create({x:2,a:3,b:4})), /参数|变量/);
  assert.throws(() => calc('a+x', {x:2}), error => error.code === 'UNKNOWN_NAME');
  assert.throws(() => calc('x', {x:NaN}), /有限/);
  assert.throws(() => calc('x', {x:Infinity}), /有限/);
});

test('formula: arbitrary JavaScript, prototype access, assignment and invalid names are rejected', () => {
  for (const source of [
    'globalThis', 'window', 'document', 'process', 'fetch(1)', 'Function(1)',
    'constructor', '__proto__', 'prototype', 'toString', 'x.constructor',
    'x[0]', 'x=1', 'a=>a', 'import(1)', 'sin.constructor(1)', '1;2',
    '`hello`', '"a"', '[]', '{}', 'while(1)', 'sin(...x)', '1 < 2', 'x ? 1 : 2',
  ]) assert.throws(() => calc(source, {x:1}), `reject ${source}`);
  assert.throws(() => call('compileExpression', 'x', {variables:['__proto__']}));
  assert.throws(() => call('compileExpression', 'sin', {variables:['sin']}));
});

test('formula: invalid domains are explicit errors, with no coerced zero or Infinity', () => {
  for (const source of ['1/0','sqrt(-1)','log(0)','asin(2)','exp(1000)','(-2)^0.5','0/0','1%0']) {
    assert.throws(() => calc(source), error => error.code === 'DOMAIN_ERROR', source);
  }
  for (const source of ['sin()', 'min(1)', 'sqrt(1,2)', 'missing(1)', 'a +', '2x', '']) {
    assert.throws(() => calc(source, {x:1}), source);
  }
});

test('formula: recursive and mutual curve references cannot form executable cycles', () => {
  for (const source of ['y+x', 'curve_1(x)', 'f(x)', 'g(x)+1']) {
    assert.throws(() => calc(source, {x:1}), error => error.code === 'UNKNOWN_NAME');
  }
});

test('formula: parser and evaluation have deterministic finite budgets', () => {
  assert.throws(() => calc('1'.repeat(513)), error => error.code === 'EXPRESSION_LIMIT');
  assert.throws(() => calc('('.repeat(40)+'1'+')'.repeat(40)), error => error.code === 'EXPRESSION_LIMIT');
  assert.throws(() => calc(Array(200).fill('1').join('+')), error => error.code === 'EXPRESSION_LIMIT');
  assert.throws(() => calc('1e309'), /有限|范围/);
  assert.throws(() => call('compileExpression', '2+3').evaluate({}, {budget:1}), error => error.code === 'EVALUATION_LIMIT');
});
