// Tarayıcının fiziksel tuş kodlarını (KeyboardEvent.code) nut.js tuş adlarına çevirir.
// Harf, rakam ve özel tuşlar için kullanılır (Shift basılıyken de doğru tuş gider). libnut noktalama
// adlarını ABD dizilimine göre eşlediğinden arayüz noktalama ve Türkçe harf tuşlarını karakter olarak yollar.
const CODE_TO_KEY = {
  Escape: 'Escape', Tab: 'Tab', CapsLock: 'CapsLock', Space: 'Space', Enter: 'Return', Backspace: 'Backspace',
  ShiftLeft: 'LeftShift', ShiftRight: 'RightShift', ControlLeft: 'LeftControl', ControlRight: 'RightControl',
  AltLeft: 'LeftAlt', AltRight: 'RightAlt', MetaLeft: 'LeftSuper', MetaRight: 'RightSuper', ContextMenu: 'Menu',
  ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right',
  Insert: 'Insert', Delete: 'Delete', Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown',
  Minus: 'Minus', Equal: 'Equal', BracketLeft: 'LeftBracket', BracketRight: 'RightBracket', Backslash: 'Backslash',
  Semicolon: 'Semicolon', Quote: 'Quote', Backquote: 'Grave', Comma: 'Comma', Period: 'Period', Slash: 'Slash',
  PrintScreen: 'Print', ScrollLock: 'ScrollLock', Pause: 'Pause', NumLock: 'NumLock',
  NumpadAdd: 'Add', NumpadSubtract: 'Subtract', NumpadMultiply: 'Multiply', NumpadDivide: 'Divide',
  NumpadDecimal: 'Decimal', NumpadEnter: 'Enter', NumpadEqual: 'NumPadEqual',
};
for (const letter of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') CODE_TO_KEY[`Key${letter}`] = letter;
for (let i = 0; i <= 9; i++) {
  CODE_TO_KEY[`Digit${i}`] = `Num${i}`;
  CODE_TO_KEY[`Numpad${i}`] = `NumPad${i}`;
}
for (let i = 1; i <= 12; i++) CODE_TO_KEY[`F${i}`] = `F${i}`;

const ALLOWED = new Set(Object.values(CODE_TO_KEY));

// Eski sürümlerin telefonda kayıtlı atamaları bu adları kullanıyordu.
const ALIASES = { Shift: 'LeftShift', Control: 'LeftControl', Alt: 'LeftAlt', Enter: 'Return' };

export const keyFromCode = (code) =>
  typeof code === 'string' && Object.hasOwn(CODE_TO_KEY, code) ? CODE_TO_KEY[code] : null;

export const keyFromName = (name) => {
  if (typeof name !== 'string') return null;
  const key = Object.hasOwn(ALIASES, name) ? ALIASES[name] : name;
  return ALLOWED.has(key) ? key : null;
};

export const allKeyNames = () => [...ALLOWED];
