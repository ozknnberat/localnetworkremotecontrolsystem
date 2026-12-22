import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Key } from '@nut-tree-fork/shared';
import { createInput } from '../src/input.js';
import { allKeyNames, keyFromCode, keyFromName } from '../src/keys.js';

const settle = () => new Promise((r) => setTimeout(r, 40));

test('tüm tuş adları nut.js içinde gerçekten var', () => {
  for (const name of allKeyNames()) assert.equal(typeof Key[name], 'number', name);
  assert.equal(keyFromCode('Digit1'), 'Num1');
  assert.equal(keyFromCode('Escape'), 'Escape');
  assert.equal(keyFromName('Shift'), 'LeftShift');
  assert.equal(keyFromName('Control'), 'LeftControl');
  assert.equal(keyFromName('Alt'), 'LeftAlt');
  assert.equal(keyFromName('constructor'), null);
  assert.equal(keyFromName('1'), null);
});

test('bozuk veri reddedilir, fare konumları birikmez, sıra korunur', async () => {
  const log = [];
  const input = createInput({
    move: async (x, y) => log.push(`move ${x},${y}`),
    button: async (n, d) => log.push(`button ${n} ${d ? 'down' : 'up'}`),
    key: async (n, d) => log.push(`key ${n} ${d ? 'down' : 'up'}`),
    scroll: async (s) => log.push(`scroll ${s}`),
    text: async (t) => log.push(`text ${t}`),
  });
  for (const bad of [null, 5, {}, { type: 'interaction', action: 'move', x: NaN, y: 1 },
    { type: 'interaction', action: '__proto__', x: 1, y: 1 }, { type: 'scroll', steps: 1.5 },
    { type: 'text', text: 7 }, { type: 'keyboard', code: 'toString', action: 'keydown' }]) {
    assert.equal(input.handle('a', bad), false);
  }
  const move = (x) => input.handle('a', { type: 'interaction', action: 'move', x, y: 0 });
  for (let i = 0; i <= 50; i++) move(i);
  input.handle('a', { type: 'interaction', action: 'click', x: 50, y: 0 });
  await settle();
  assert.deepEqual(log, ['move 0,0', 'move 50,0', 'move 50,0', 'button left down', 'button left up']);
});

test('iki kontrolcü aynı tuşu tutarsa biri bırakınca erken bırakılmaz', async () => {
  const log = [];
  const input = createInput({
    move: async () => {}, button: async () => {},
    key: async (n, d) => log.push(`${n} ${d ? 'down' : 'up'}`),
    scroll: async () => {}, text: async () => {},
  });
  input.handle('a', { type: 'gamepad_key', key: 'W', state: 'pressed' });
  input.handle('b', { type: 'gamepad_key', key: 'W', state: 'pressed' });
  await settle();
  input.releaseAll('a');
  await settle();
  assert.deepEqual(log, ['W down']); // b hâlâ tutuyor, bırakılmadı
  input.releaseAll('b');
  await settle();
  assert.deepEqual(log, ['W down', 'W up']);
});

const recorder = (log) => ({
  move: async () => {},
  button: async (n, d) => log.push(`button ${n} ${d ? 'down' : 'up'}`),
  key: async (n, d) => log.push(`${n} ${d ? 'down' : 'up'}`),
  scroll: async () => {},
  text: async (t) => log.push(`text ${t}`),
});

test('metin yazılırken basılı Shift/Ctrl geçici olarak bırakılır', async () => {
  const log = [];
  const input = createInput(recorder(log));
  input.handle('a', { type: 'keyboard', code: 'ControlLeft', action: 'keydown' });
  input.handle('a', { type: 'keyboard', code: 'ShiftLeft', action: 'keydown' });
  input.handle('a', { type: 'text', text: 'x' });
  await settle();
  assert.deepEqual(log, [
    'LeftControl down', 'LeftShift down',
    'LeftShift up', 'LeftControl up', 'text x', 'LeftControl down', 'LeftShift down',
  ]);
});

test('releaseEverything bekleyen komutları atar ve herkesin bastığını bırakır', async () => {
  const log = [];
  const driver = recorder(log);
  driver.scroll = () => new Promise((r) => setTimeout(r, 30)); // Kuyruk dolu kalsın.
  const input = createInput(driver);
  input.handle('a', { type: 'gamepad_key', key: 'W', state: 'pressed' });
  input.handle('b', { type: 'interaction', action: 'mouse_down', x: 1, y: 1 });
  await settle();
  input.handle('a', { type: 'scroll', steps: 1 });
  input.handle('a', { type: 'gamepad_key', key: 'A', state: 'pressed' }); // Uygulanmamalı.
  await input.releaseEverything();
  assert.deepEqual(log, ['W down', 'button left down', 'W up', 'button left up']);
});

test('basılı tutulan tuş tekrarlanır ama sürücü yetişemezse birikmez', async () => {
  const log = [];
  const driver = recorder(log);
  const input = createInput(driver);
  const key = (action, repeat) => input.handle('a', { type: 'keyboard', code: 'Backspace', action, repeat });
  key('keydown');
  key('keydown', true);
  await settle();
  key('keyup');
  await settle();
  assert.deepEqual(log, ['Backspace down', 'Backspace down', 'Backspace up']);
  log.length = 0;
  key('keydown', true); // Tutulmayan tuşun tekrarı onu yeniden bastırmaz.
  await settle();
  assert.deepEqual(log, []);
  driver.text = async (t) => { await new Promise((r) => setTimeout(r, 30)); log.push(`text ${t}`); };
  for (let i = 0; i < 10; i++) { // Araya fare hareketleri girse de birikmez.
    input.handle('a', { type: 'text', text: 'ş', repeat: true });
    input.handle('a', { type: 'interaction', action: 'move', x: i, y: 0 });
  }
  await new Promise((r) => setTimeout(r, 150));
  assert.deepEqual(log, ['text ş', 'text ş']); // Uygulanmakta olan + sırada bekleyen tek tekrar.
});

test('ayrılan ya da çıkarılan istemcinin bekleyen komutları uygulanmaz, bastığı bırakılır', async () => {
  const log = [];
  const driver = recorder(log);
  driver.text = async (t) => { await new Promise((r) => setTimeout(r, 30)); log.push(`text ${t}`); };
  const input = createInput(driver);
  input.handle('a', { type: 'gamepad_key', key: 'W', state: 'pressed' });
  for (let i = 0; i < 20; i++) input.handle('a', { type: 'text', text: `${i}` });
  input.handle('b', { type: 'text', text: 'b' });
  await new Promise((r) => setTimeout(r, 5)); // İlk metin yazılıyor.
  await input.releaseAll('a');
  assert.deepEqual(log, ['W down', 'text 0', 'text b', 'W up']);
});
