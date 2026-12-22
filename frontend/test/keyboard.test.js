import assert from 'node:assert/strict';
import { test } from 'node:test';
import { keyCodeFor, typesCharacter } from '../src/lib/keyboard.js';

// Tarayıcının keydown olayı: key = yazılan karakter, code = tuşun klavyedeki yeri.
const event = (key, code, mods = '') => ({
  key,
  code,
  ctrlKey: mods.includes('ctrl'),
  shiftKey: mods.includes('shift'),
  altKey: mods.includes('alt'),
  metaKey: mods.includes('meta'),
  getModifierState: (name) => name === 'AltGraph' && mods.includes('altgr'),
});
/** "text:x" (karakter) ya da "key:Code" (tuş). */
const route = (key, code, mods, mac) => {
  const e = event(key, code, mods);
  return typesCharacter(e, mac) ? `text:${key}` : `key:${keyCodeFor(e)}`;
};

const check = (rows, mac = false) => {
  for (const [key, code, mods, want] of rows) assert.equal(route(key, code, mods, mac), want, `${mods} ${key} @ ${code}`);
};

test('Türkçe Q: harfler tuş, noktalama ve Türkçe harfler karakter', () => check([
  ['a', 'KeyA', '', 'key:KeyA'], ['ı', 'KeyI', '', 'key:KeyI'], ['I', 'KeyI', 'shift', 'key:KeyI'],
  ['i', 'Quote', '', 'text:i'], ['İ', 'Quote', 'shift', 'text:İ'], ['ş', 'Semicolon', '', 'text:ş'],
  [',', 'Backslash', '', 'text:,'], ['<', 'IntlBackslash', '', 'text:<'], ['"', 'Backquote', '', 'text:"'],
  ['1', 'Digit1', '', 'key:Digit1'], ['!', 'Digit1', 'shift', 'text:!'], ['@', 'KeyQ', 'ctrl alt altgr', 'text:@'],
  ['€', 'KeyE', 'ctrl alt altgr', 'text:€'], ['#', 'Digit3', 'ctrl alt altgr', 'text:#'],
  ['i', 'Quote', 'ctrl', 'key:KeyI'], ['-', 'Equal', 'ctrl', 'key:Minus'], ['.', 'Slash', 'ctrl', 'key:Period'],
  ['+', 'Digit4', 'ctrl shift', 'key:NumpadAdd'], ['1', 'Digit1', 'ctrl', 'key:Digit1'],
  ['İ', 'Quote', 'ctrl shift', 'key:KeyI'], ['ı', 'KeyR', 'ctrl', 'key:KeyI'], ['=', 'Digit0', 'alt shift', 'key:Digit0'],
]));

test('ABD düzeni: rakam satırındaki işaretler karakter, kısayollar tuş', () => check([
  ['@', 'Digit2', 'shift', 'text:@'], ['i', 'KeyI', '', 'key:KeyI'], ['c', 'KeyC', 'ctrl', 'key:KeyC'],
  ['=', 'Equal', 'ctrl', 'key:NumpadAdd'], ['=', 'Equal', 'alt', 'key:Equal'], ['+', 'Equal', 'ctrl shift', 'key:NumpadAdd'],
  ['-', 'Minus', 'ctrl', 'key:Minus'], ['[', 'BracketLeft', 'ctrl', 'key:BracketLeft'],
  [' ', 'Space', '', 'key:Space'], ['Enter', 'Enter', '', 'key:Enter'], ['Shift', 'ShiftLeft', 'shift', 'key:ShiftLeft'],
]));

test('Türkçe F: harf yazdığı harfe göre gider, ğ ü ö ç karakter olarak', () => check([
  ['f', 'KeyQ', '', 'key:KeyF'], ['g', 'KeyW', '', 'key:KeyG'], ['i', 'KeyS', '', 'text:i'], ['ı', 'KeyR', '', 'text:ı'],
  ['ğ', 'KeyE', '', 'text:ğ'], ['ü', 'KeyG', '', 'text:ü'], ['ö', 'KeyX', '', 'text:ö'], ['ç', 'KeyB', '', 'text:ç'],
]));

test('AZERTY ve QWERTZ', () => check([
  ['z', 'KeyW', '', 'key:KeyZ'], ['m', 'Semicolon', '', 'key:KeyM'], [',', 'KeyM', '', 'text:,'],
  ['&', 'Digit1', '', 'text:&'], ['é', 'Digit2', '', 'text:é'], ['1', 'Digit1', 'shift', 'text:1'],
  ['-', 'Digit6', 'ctrl', 'key:Digit6'], ['a', 'KeyQ', 'ctrl', 'key:KeyA'],
  ['z', 'KeyY', '', 'key:KeyZ'], ['+', 'BracketRight', 'ctrl', 'key:NumpadAdd'], ['{', 'Digit7', 'ctrl alt altgr', 'text:{'],
]));

test('Latin olmayan düzen tuş olarak kalır', () => check([
  ['ф', 'KeyA', '', 'key:KeyA'], ['с', 'KeyC', 'ctrl', 'key:KeyC'], ['№', 'Digit3', 'shift', 'text:№'],
]));

test('numpad: NumLock kapalıyken yön tuşu, açıkken rakam', () => check([
  ['8', 'Numpad8', '', 'key:Numpad8'], ['ArrowUp', 'Numpad8', '', 'key:ArrowUp'],
  ['Delete', 'NumpadDecimal', '', 'key:Delete'], [',', 'NumpadDecimal', '', 'key:NumpadDecimal'],
  ['Enter', 'NumpadEnter', '', 'key:NumpadEnter'], ['Clear', 'Numpad5', '', 'key:Clear'],
]));

test('macOS: Option ile yazılan işaretler karakter, diğer Option ve ⌘ birleşimleri kısayol', () => {
  check([['@', 'KeyL', 'alt', 'text:@'], ['¬', 'KeyL', 'alt', 'key:KeyL'], ['c', 'KeyC', 'meta', 'key:KeyC']], true);
  check([['€', 'KeyE', 'alt', 'text:€'], ['£', 'Digit3', 'alt', 'text:£']], true);
  check([['@', 'KeyL', 'alt', 'key:KeyL']]); // Windows'ta Alt+L bir kısayoldur.
});
