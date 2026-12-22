// Fiziksel klavyede basılan bir tuşun karşıya nasıl gideceği. Karşıdaki sürücü (nut.js) bir harf tuşunu
// konumuna göre değil yazdığı harfe göre, noktalama ve işaretleri ise Shift/AltGr'ı atarak basar.
// Bu yüzden klavye düzenine göre değişen her şey karakter olarak, geri kalanı tuş olarak gider.

// Mac'te Option ile yazılan işaretler: @ [ ] { } | \ ~ gibi ASCII işaretleri ve € £ ¥ gibi para işaretleri.
const OPTION_SYMBOL = /^[!-/:-@[-`{-~\p{Sc}]$/u;
const NAVIGATION = /^(Arrow|Home$|End$|Page|Insert$|Delete$|Clear$)/; // Clear: NumLock kapalıyken 5.
// Kısayollarda (Ctrl/Alt/⌘) noktalama da yazdığı karaktere göre eşlenir (Türkçe Q'da Ctrl+- yerine Ctrl+0
// giderdi).
const SHORTCUT_CODES = {
  '-': 'Minus', ',': 'Comma', '.': 'Period', '/': 'Slash',
  ';': 'Semicolon', "'": 'Quote', '[': 'BracketLeft', ']': 'BracketRight', '\\': 'Backslash', '`': 'Backquote',
};

export const isShortcut = (e) => (e.ctrlKey || e.altKey || e.metaKey) && !e.getModifierState('AltGraph');

/** Karakterin kendisi gönderilecekse true; yoksa tuş olarak gider. */
export const typesCharacter = (e, mac = false) => {
  // Numpad tuş olarak gider (ondalık ayırıcıyı karşının düzeni seçer).
  if (e.key.length !== 1 || e.key === ' ' || e.metaKey || e.code.startsWith('Numpad')) return false;
  // Mac'te @ [ ] { } gibi işaretler Option ile yazılır; diğer Ctrl/Alt birleşimleri kısayoldur.
  if (isShortcut(e)) return mac && !e.ctrlKey && OPTION_SYMBOL.test(e.key);
  // "i": Türkçe Q'daki "I" tuşunu libnut "ı" diye basar; KeyI konumunda olmayan "i" karakter olarak gider.
  if (/^[a-z]$/i.test(e.key)) return /^i$/i.test(e.key) && e.code !== 'KeyI';
  // Harf konumundaki Latin harf ve işaretler (Türkçe F "ğ", AZERTY ",") karakter; Kiril, Yunan vb. tuş
  // olarak kalır. Türkçe Q'nun "ı" tuşu da tuş olarak kalır.
  if (e.code.startsWith('Key')) {
    return /[\p{Script=Latin}\p{P}\p{S}]/u.test(e.key) && !(e.key === 'ı' && e.code === 'KeyI');
  }
  // Rakam satırı: yalın rakam tuş olarak (oyunlar), Shift/AltGr ile çıkan işaretler karakter olarak.
  if (e.code.startsWith('Digit')) return !/^\d$/.test(e.key) || e.shiftKey || e.getModifierState('AltGraph');
  return true;
};

/** Tuş olarak giderken yollanacak kod. */
export const keyCodeFor = (e) => {
  // NumLock kapalıyken numpad yön tuşu gibidir: kontrolcüdeki anlamıyla gitsin.
  if (e.code.startsWith('Numpad')) return NAVIGATION.test(e.key) ? e.key : e.code;
  // Harfler yazdıkları harfin tuşuyla gider: AZERTY, QWERTZ, Türkçe F'de de doğru olur.
  if (/^[a-z]$/i.test(e.key)) return `Key${e.key.toUpperCase()}`;
  if (e.key === 'İ' || e.key === 'ı') return 'KeyI'; // Ctrl+Shift+İ, Türkçe F'de Ctrl+ı.
  // Yakınlaştırma (Ctrl/⌘ ve "+" ya da "="): karşının düzeninde "=" başka yerde olabilir (Türkçe Q'da
  // Ctrl+0 olurdu); her düzende aynı olan sayı takımının artısıyla gider. Alt+= (Excel toplam) tuşla kalır.
  if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key === '+' || e.key === '=')) return 'NumpadAdd';
  // Yalın rakam tuşu kısayolda da rakam kalır (AZERTY'de Ctrl+6, Ctrl+- olmaz).
  const plainDigit = e.code.startsWith('Digit') && !e.shiftKey;
  return (isShortcut(e) && !plainDigit && SHORTCUT_CODES[e.key]) || e.code;
};
