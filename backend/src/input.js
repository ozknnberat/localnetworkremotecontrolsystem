import { keyFromCode, keyFromName } from './keys.js';

const MAX_TEXT = 500;
const MODIFIER = /^key:(Left|Right)(Shift|Control|Alt)$/;
const isPercent = (n) => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 100;

const POINTER_ACTIONS = {
  move: [],
  mouse_down: [['left', true]],
  mouse_up: [['left', false]],
  right_mouse_down: [['right', true]],
  right_mouse_up: [['right', false]],
  click: [['left', true], ['left', false]],
  right_click: [['right', true], ['right', false]],
};

/**
 * İstemcilerden gelen olayları doğrular ve sırayla sürücüye iletir.
 * Hangi istemcinin neyi basılı tuttuğunu izler; bağlantı koparsa tuşlar takılı kalmaz.
 */
export function createInput(driver) {
  const held = new Map(); // clientId -> Set("key:W" | "button:left")
  const queue = [];
  let running = false;
  let draining = Promise.resolve();

  const heldByOther = (clientId, id) =>
    [...held].some(([other, set]) => other !== clientId && set.has(id));

  const apply = async (id, down) => {
    const [kind, name] = id.split(':');
    await (kind === 'key' ? driver.key(name, down) : driver.button(name, down));
  };

  const toggle = async (clientId, id, down) => {
    const mine = held.get(clientId) ?? new Set();
    if (down) {
      const already = mine.has(id) || heldByOther(clientId, id);
      mine.add(id);
      held.set(clientId, mine);
      if (!already) await apply(id, true);
    } else if (mine.delete(id) && !heldByOther(clientId, id)) {
      await apply(id, false);
    }
  };

  const releaseHeld = async (clientId) => {
    const mine = held.get(clientId);
    held.delete(clientId);
    for (const id of mine ?? []) {
      if (!heldByOther(clientId, id)) await apply(id, false);
    }
  };

  // Basılı Shift/Ctrl/Alt yazılan metni bozar (ör. Ctrl+V yerine Ctrl+Shift+V): yazarken bırakıp geri bas.
  const typeText = async (text) => {
    const modifiers = [...new Set([...held.values()].flatMap((set) => [...set]))]
      .filter((id) => MODIFIER.test(id))
      .sort((a, b) => a.includes('Control') - b.includes('Control')); // Ctrl en son: yalnız Alt menü açar.
    for (const id of modifiers) await apply(id, false);
    try {
      await driver.text(text);
    } finally {
      for (const id of modifiers.reverse()) await apply(id, true);
    }
  };

  const run = async ({ clientId, data }) => {
    switch (data.type) {
      case 'interaction': {
        await driver.move(data.x, data.y);
        for (const [button, down] of POINTER_ACTIONS[data.action]) {
          await toggle(clientId, `button:${button}`, down);
        }
        break;
      }
      case 'scroll':
        await driver.scroll(data.steps);
        break;
      case 'key': {
        const id = `key:${data.key}`;
        if (!data.repeat) await toggle(clientId, id, data.down);
        else if (held.get(clientId)?.has(id)) await apply(id, true); // Basılı tutulan tuşun tekrarı.
        break;
      }
      case 'text':
        await typeText(data.text);
        break;
      case 'release_all':
        await releaseHeld(clientId);
        break;
      case 'release_everything':
        for (const owner of [...held.keys()]) await releaseHeld(owner);
        break;
    }
  };

  // Dönen söz, kuyruk tamamen boşalınca çözülür.
  const drain = () => {
    if (!running) {
      running = true;
      draining = (async () => {
        while (queue.length) {
          try {
            await run(queue.shift());
          } catch (err) {
            console.error('Girdi uygulanamadı:', err.message);
          }
        }
        running = false;
      })();
    }
    return draining;
  };

  // Ham veriyi güvenli, dar bir biçime indirger; tanınmayan her şey null olur.
  const normalize = (raw) => {
    if (!raw || typeof raw !== 'object') return null;
    if (raw.type === 'interaction') {
      if (!Object.hasOwn(POINTER_ACTIONS, raw.action) || !isPercent(raw.x) || !isPercent(raw.y)) return null;
      return { type: 'interaction', action: raw.action, x: raw.x, y: raw.y };
    }
    if (raw.type === 'scroll') {
      if (!Number.isInteger(raw.steps) || raw.steps === 0) return null;
      return { type: 'scroll', steps: Math.max(-10, Math.min(10, raw.steps)) };
    }
    if (raw.type === 'keyboard') {
      const key = keyFromCode(raw.code);
      const down = raw.action === 'keydown';
      return key && { type: 'key', key, down, repeat: down && raw.repeat === true };
    }
    if (raw.type === 'gamepad_key') {
      const key = keyFromName(raw.key);
      return key && { type: 'key', key, down: raw.state === 'pressed' };
    }
    if (raw.type === 'text') {
      if (typeof raw.text !== 'string' || !raw.text) return null;
      return { type: 'text', text: raw.text.slice(0, MAX_TEXT), repeat: raw.repeat === true };
    }
    if (raw.type === 'release_all') return { type: 'release_all' };
    return null;
  };

  return {
    handle(clientId, raw) {
      const data = normalize(raw);
      if (!data) return false;
      const last = queue.at(-1);
      // Sürücü yetişemezse tuş tekrarları birikmesin: sırada aynısı bekliyorsa (araya fare hareketi
      // girmiş olsa da) yenisini atla.
      if (data.repeat && queue.some((q) => q.clientId === clientId && q.data.repeat
        && q.data.key === data.key && q.data.text === data.text)) return true;
      // Sırada bekleyen eski fare konumunun yerine yenisini koy: gecikme birikmesin.
      if (data.action === 'move' && last?.clientId === clientId && last.data.action === 'move') {
        last.data = data;
      } else {
        queue.push({ clientId, data });
      }
      drain();
      return true;
    },
    /** İstemci ayrıldı ya da çıkarıldı: bekleyen komutları uygulanmaz, bastıkları bırakılır. */
    releaseAll(clientId) {
      for (let i = queue.length - 1; i >= 0; i--) if (queue[i].clientId === clientId) queue.splice(i, 1);
      queue.push({ clientId, data: { type: 'release_all' } });
      return drain();
    },
    /** Herkesin bastığı her şeyi bırakır; bekleyen eski komutlar artık uygulanmaz. */
    releaseEverything() {
      queue.length = 0;
      queue.push({ data: { type: 'release_everything' } });
      return drain();
    },
  };
}
