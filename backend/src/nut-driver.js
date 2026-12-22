import {
  mouse, keyboard, clipboard, screen, providerRegistry, Point, Button, Key,
} from '@nut-tree-fork/nut-js';

mouse.config.autoDelayMs = 0;
// nut.js varsayılanı 300 ms: her tuş basma/bırakma bu kadar bekletiliyordu.
keyboard.config.autoDelayMs = 0;
providerRegistry.getKeyboard().setKeyboardDelay(0);

const BUTTONS = { left: Button.LEFT, right: Button.RIGHT };
// Bir tekerlek adımının işletim sistemindeki karşılığı (Windows WHEEL_DELTA, macOS piksel, Linux tık).
const SCROLL_UNIT = { win32: 120, darwin: 40 }[process.platform] ?? 1;
const PASTE_MODIFIER = process.platform === 'darwin' ? Key.LeftCmd : Key.LeftControl;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// nut.js ASCII dışı harfleri (ş, ğ, ı) Windows'ta, @ gibi işaretleri Linux'ta yanlış yazıyor.
// Yazılan harfler ayrıca hedefteki Caps Lock'a takılır ("abc" → "ABC"). Bu yüzden Windows/macOS'ta
// yalnızca rakam, boşluk ve tek bir noktalama işareti yazılır; geri kalan her şey panodan yapıştırılır.
// ^ ` ~ ' " birçok klavye düzeninde ölü tuştur (yazılırsa sonraki karakterle birleşir): onlar da yapıştırılır.
const TYPEABLE = process.platform === 'linux' ? /^[a-z0-9 ]*$/i : /^(?:[0-9 ]*|(?![\^`~'"])[!-/:-@[-`{-~])$/;
const paste = async (text) => {
  const previous = await clipboard.getContent().catch(() => null);
  await clipboard.setContent(text);
  await keyboard.pressKey(PASTE_MODIFIER, Key.V);
  await keyboard.releaseKey(PASTE_MODIFIER, Key.V);
  await wait(150); // Hedef uygulama panoyu okuyana kadar eski içeriği geri koyma.
  // Eskisi metin değilse de temizle: gönderilen metin (ör. parola) panoda kalmasın.
  await clipboard.setContent(previous ?? '').catch(() => {});
};

export const nutDriver = {
  async move(xPercent, yPercent) {
    const width = await screen.width();
    const height = await screen.height();
    await mouse.setPosition(new Point(
      Math.min(width - 1, Math.round((xPercent / 100) * width)),
      Math.min(height - 1, Math.round((yPercent / 100) * height)),
    ));
  },
  button: (name, down) => (down ? mouse.pressButton(BUTTONS[name]) : mouse.releaseButton(BUTTONS[name])),
  key: (name, down) => (down ? keyboard.pressKey(Key[name]) : keyboard.releaseKey(Key[name])),
  // Pozitif adım aşağı kaydırır (tarayıcının deltaY yönü).
  scroll: (steps) => (steps > 0
    ? mouse.scrollDown(steps * SCROLL_UNIT)
    : mouse.scrollUp(-steps * SCROLL_UNIT)),
  text: (text) => (TYPEABLE.test(text) ? keyboard.type(text) : paste(text)),
};
