import { useEffect, useRef } from 'react';

const LONG_PRESS_MS = 500;
const TAP_SLOP = 10;
const SCROLL_STEP_TOUCH = 40;
const SCROLL_STEP_WHEEL = 100;
const DOUBLE_TAP_MS = 350;
const DOUBLE_TAP_SLOP = 30;
const PHYSICAL_KEY = /^(Key[A-Z]|Digit\d|Numpad\w+)$/;

/**
 * Noktalama tuşlarının yeri klavye diline göre değişir ve nut.js bunları ABD düzenine göre basar
 * (Türkçe Q'da "i" tuşu "2" yazardı). Bu tuşlarda karakterin kendisi gönderilir; kısayollar tuş olarak kalır.
 */
const typesCharacter = (e) => e.key.length === 1 && e.key !== ' ' && !PHYSICAL_KEY.test(e.code)
  && !e.metaKey && (e.getModifierState('AltGraph') || (!e.ctrlKey && !e.altKey));

/** Videonun üzerindeki noktayı ekran yüzdesine çevirir; object-fit: contain'in siyah bantlarını hesaba katar. */
const toPercent = (video, clientX, clientY) => {
  const rect = video.getBoundingClientRect();
  const { videoWidth, videoHeight } = video;
  if (!videoWidth || !videoHeight || !rect.width || !rect.height) return null;
  const scale = Math.min(rect.width / videoWidth, rect.height / videoHeight);
  const width = videoWidth * scale;
  const height = videoHeight * scale;
  const clamp = (n) => Math.max(0, Math.min(100, n));
  return {
    x: clamp(((clientX - rect.left - (rect.width - width) / 2) / width) * 100),
    y: clamp(((clientY - rect.top - (rect.height - height) / 2) / height) * 100),
  };
};

/**
 * Fare, dokunma ve fiziksel klavyeyi uzak ekrana iletir.
 * Dokunma: dokun = tık, basılı tut = sağ tık, iki parmak = kaydır, dragMode = sürükle.
 * Pointer olayları kullanılır; dokunuştan sonra tarayıcının ürettiği sahte fare olayları çift tıklama yaratmaz.
 */
const RemoteSurface = ({ videoRef, containerRef, pointerEnabled, dragMode, onSend, className, children }) => {
  const pointers = useRef(new Map());
  const gesture = useRef({ moved: false, multi: false, dragging: false, timer: null, scrollY: 0, scrollRest: 0 });
  const frame = useRef(null);
  const latest = useRef(null);
  const wheelRest = useRef(0);
  const lastTap = useRef(null);

  const send = (action, x, y) => {
    const point = videoRef.current && toPercent(videoRef.current, x, y);
    if (point) onSend({ type: 'interaction', action, ...point });
  };

  const flushMove = () => {
    if (frame.current) cancelAnimationFrame(frame.current);
    frame.current = null;
    if (latest.current) send('move', latest.current.x, latest.current.y);
    latest.current = null;
  };
  const queueMove = (x, y) => {
    latest.current = { x, y };
    frame.current ??= requestAnimationFrame(flushMove);
  };
  const dropMove = () => {
    if (frame.current) cancelAnimationFrame(frame.current);
    frame.current = null;
    latest.current = null;
  };

  // İkinci dokunuş birkaç piksel kayar; bilgisayar çift tık saysın diye ilk noktaya tıklanır.
  const tap = (x, y) => {
    const now = performance.now();
    const last = lastTap.current;
    const repeated = last && now - last.time < DOUBLE_TAP_MS && Math.hypot(x - last.x, y - last.y) <= DOUBLE_TAP_SLOP;
    const at = repeated ? { x: last.x, y: last.y } : { x, y };
    lastTap.current = { ...at, time: now };
    send('click', at.x, at.y);
  };

  const sendScroll = (rest, delta, unit) => {
    const total = rest + delta / unit;
    const steps = Math.trunc(total);
    if (steps) onSend({ type: 'scroll', steps });
    return total - steps;
  };

  const averageY = () => {
    const all = [...pointers.current.values()];
    return all.reduce((sum, p) => sum + p.y, 0) / all.length;
  };

  const onPointerDown = (e) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    if (e.pointerType === 'mouse') {
      dropMove(); // Bekleyen eski konum, basılı tuşla sonradan gidip istemsiz sürükleme yapmasın.
      if (e.button === 0 || e.button === 2) send(e.button === 2 ? 'right_mouse_down' : 'mouse_down', e.clientX, e.clientY);
      return;
    }
    const g = gesture.current;
    const { clientX: x, clientY: y } = e;
    pointers.current.set(e.pointerId, { x, y, startX: x, startY: y });

    if (pointers.current.size > 1) {
      clearTimeout(g.timer);
      if (g.dragging) send('mouse_up', x, y);
      dropMove();
      Object.assign(g, { multi: true, dragging: false, scrollY: averageY(), scrollRest: 0 });
      return;
    }
    Object.assign(g, { moved: false, multi: false, dragging: dragMode });
    if (dragMode) {
      send('mouse_down', x, y);
      return;
    }
    send('move', x, y);
    g.timer = setTimeout(() => {
      g.moved = true; // Parmak kalkınca ayrıca tık gönderme.
      send('right_click', x, y);
      navigator.vibrate?.(15);
    }, LONG_PRESS_MS);
  };

  const onPointerMove = (e) => {
    if (e.pointerType === 'mouse') {
      queueMove(e.clientX, e.clientY);
      return;
    }
    const pointer = pointers.current.get(e.pointerId);
    if (!pointer) return;
    pointer.x = e.clientX;
    pointer.y = e.clientY;
    const g = gesture.current;
    if (g.multi) {
      if (pointers.current.size < 2) return;
      const y = averageY();
      // Parmak yukarı gidince içerik aşağı kayar (telefondaki doğal yön).
      g.scrollRest = sendScroll(g.scrollRest, g.scrollY - y, SCROLL_STEP_TOUCH);
      g.scrollY = y;
      return;
    }
    if (!g.moved && Math.hypot(pointer.x - pointer.startX, pointer.y - pointer.startY) <= TAP_SLOP) return;
    g.moved = true;
    clearTimeout(g.timer);
    queueMove(pointer.x, pointer.y);
  };

  const onPointerUp = (e) => {
    if (e.pointerType === 'mouse') {
      dropMove();
      if (e.button === 0 || e.button === 2) send(e.button === 2 ? 'right_mouse_up' : 'mouse_up', e.clientX, e.clientY);
      return;
    }
    if (!pointers.current.delete(e.pointerId)) return;
    const g = gesture.current;
    clearTimeout(g.timer);
    if (g.multi) return;
    if (g.dragging) {
      dropMove();
      send('mouse_up', e.clientX, e.clientY);
      g.dragging = false;
    } else if (g.moved) {
      flushMove();
    } else if (e.type === 'pointerup') {
      tap(e.clientX, e.clientY);
    }
  };

  // React wheel dinleyicisini pasif bağlar; sayfanın kaymasını önlemek için elle bağlıyoruz.
  const wheelHandler = useRef(null);
  useEffect(() => {
    wheelHandler.current = (e) => {
      e.preventDefault();
      const unit = e.deltaMode === 1 ? 3 : SCROLL_STEP_WHEEL;
      wheelRest.current = sendScroll(wheelRest.current, e.deltaY, unit);
    };
  });
  useEffect(() => {
    const element = containerRef.current;
    if (!pointerEnabled || !element) return undefined;
    const listener = (e) => wheelHandler.current(e);
    element.addEventListener('wheel', listener, { passive: false });
    return () => element.removeEventListener('wheel', listener);
  }, [pointerEnabled, containerRef]);

  // Sekme odağı kaybederse keyup gelmez; uzaktaki tuşlar basılı kalmasın.
  useEffect(() => {
    const release = () => onSend({ type: 'release_all' });
    const onHide = () => { if (document.hidden) release(); };
    window.addEventListener('blur', release);
    document.addEventListener('visibilitychange', onHide);
    return () => {
      window.removeEventListener('blur', release);
      document.removeEventListener('visibilitychange', onHide);
    };
  }, [onSend]);

  const onKey = (action) => (e) => {
    if (!e.code) return; // Mobil sanal klavye: metin kutusu ilgilenir.
    e.preventDefault();
    if (e.repeat) return;
    // Bırakma olayı her zaman tuş olarak gider: basılmamış tuşu bırakmak etkisizdir, takılı tuş ise değil.
    if (action === 'keydown' && typesCharacter(e)) onSend({ type: 'text', text: e.key });
    else onSend({ type: 'keyboard', action, code: e.code });
  };

  const pointerProps = pointerEnabled
    ? { onPointerDown, onPointerMove, onPointerUp, onPointerCancel: onPointerUp }
    : {};

  return (
    <div
      ref={containerRef}
      tabIndex={0}
      className={className}
      onKeyDown={onKey('keydown')}
      onKeyUp={onKey('keyup')}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div className="surface-video" {...pointerProps}>
        <video ref={videoRef} autoPlay playsInline muted />
      </div>
      {children}
    </div>
  );
};

export default RemoteSurface;
