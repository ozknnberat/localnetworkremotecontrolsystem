import { useState, useRef, useEffect } from 'react';
import { Settings, X, RotateCcw, Eye, EyeOff } from 'lucide-react';

const DEFAULT_LAYOUT = {
  L1: { x: 10, y: 20, scale: 0.8, visible: true },
  L2: { x: 5, y: 50, scale: 1.0, visible: true },
  JOY_LEFT: { x: 18, y: 75, scale: 0.9, visible: true },
  DPAD: { x: 32, y: 85, scale: 0.9, visible: true },
  
  R1: { x: 90, y: 20, scale: 0.8, visible: true },
  R2: { x: 95, y: 50, scale: 1.0, visible: true },
  ACTIONS: { x: 82, y: 75, scale: 0.9, visible: true },
  JOY_RIGHT: { x: 68, y: 85, scale: 0.9, visible: true }
};

const DEFAULT_KEYMAP = {
  L1: 'S',
  L2: 'Space',
  R1: 'W',
  R2: 'Down',
  DPAD_UP: 'F',
  DPAD_DOWN: 'G',
  DPAD_LEFT: 'H',
  DPAD_RIGHT: 'J',
  JOY_LEFT_LEFT: 'A',
  JOY_LEFT_RIGHT: 'D',
  JOY_LEFT_UP: 'W', 
  JOY_LEFT_DOWN: 'S', 
  JOY_RIGHT_UP: 'Up',
  JOY_RIGHT_DOWN: 'Down',
  JOY_RIGHT_LEFT: 'Left',
  JOY_RIGHT_RIGHT: 'Right',
  X: 'E',
  Y: 'Y',
  A: 'Enter',
  B: 'Q'
};

const AVAILABLE_KEYS = [
  'A','B','C','D','E','F','G','H','I','J','K','L','M','N','O','P','Q','R','S','T','U','V','W','X','Y','Z',
  'Up', 'Down', 'Left', 'Right', 'Space', 'Enter', 'Escape', 'Tab', 
  'LeftShift', 'LeftControl', 'LeftAlt', 'RightShift', 'RightControl', 'RightAlt', 'Backspace',
  'F1','F2','F3','F4','F5','F6','F7','F8','F9','F10','F11','F12',
  'Num0','Num1','Num2','Num3','Num4','Num5','Num6','Num7','Num8','Num9'
];

// Eski sürümde kaydedilen, nut.js'te karşılığı olmayan adlar.
const KEY_ALIASES = { Shift: 'LeftShift', Control: 'LeftControl', Alt: 'LeftAlt' };

const loadSaved = (name, defaults, convert = (value) => value) => {
  try {
    const saved = JSON.parse(localStorage.getItem(name)) ?? {};
    return Object.fromEntries(Object.entries(defaults).map(([key, value]) => [key, convert(saved[key] ?? value)]));
  } catch {
    return defaults;
  }
};

const save = (name, value) => {
  try { localStorage.setItem(name, value); } catch { /* Gizli sekmede kayıt kapalı olabilir. */ }
};

// Pointer olayları her parmağı ayrı izler: joystick tutulurken tetik yanlış parmağı okumaz.
const usePointerControl = ({ onMove, onEnd, onActiveChange }) => {
  const pointerId = useRef(null);
  const end = (e) => {
    if (pointerId.current !== e.pointerId) return;
    pointerId.current = null;
    onActiveChange(false);
    onEnd();
  };
  return {
    onPointerDown: (e) => {
      if (pointerId.current !== null) return;
      pointerId.current = e.pointerId;
      e.currentTarget.setPointerCapture(e.pointerId);
      onActiveChange(true);
      onMove(e, e.currentTarget.getBoundingClientRect());
    },
    onPointerMove: (e) => {
      if (pointerId.current === e.pointerId) onMove(e, e.currentTarget.getBoundingClientRect());
    },
    onPointerUp: end,
    onPointerCancel: end,
  };
};

const TriggerSlider = ({ label, onValueChange, color = 'rgba(255,255,255,0.2)', onActiveChange }) => {
  const [value, setValue] = useState(0);
  const handlers = usePointerControl({
    onActiveChange,
    onMove: (e, rect) => {
      const val = Math.max(0, Math.min(1, 1 - (e.clientY - rect.top) / rect.height));
      setValue(val);
      onValueChange(val);
    },
    onEnd: () => {
      setValue(0);
      onValueChange(0);
    },
  });

  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '0.5rem' }}>
      <span style={{ color: 'white', fontWeight: 'bold', fontSize: '0.9rem', textShadow: '1px 1px 2px black' }}>{label}</span>
      <div
        {...handlers}
        data-testid={`trigger-${label}`}
        style={{
          width: '40px', height: '120px', backgroundColor: 'rgba(30, 41, 59, 0.8)',
          borderRadius: '20px', position: 'relative', overflow: 'hidden',
          border: '2px solid rgba(255,255,255,0.3)', touchAction: 'none'
        }}
      >
        <div style={{
          position: 'absolute', inset: 0, transformOrigin: 'bottom', transform: `scaleY(${value})`,
          backgroundColor: color, pointerEvents: 'none'
        }} />
      </div>
    </div>
  );
};

const Joystick = ({ id, onMove, onRelease, onActiveChange }) => {
  const [pos, setPos] = useState({ x: 0, y: 0 });
  const handlers = usePointerControl({
    onActiveChange,
    onMove: (e, rect) => {
      const radius = rect.width / 2;
      let x = (e.clientX - rect.left - radius) / radius;
      let y = (e.clientY - rect.top - radius) / radius;
      const distance = Math.hypot(x, y);
      if (distance > 1) {
        x /= distance;
        y /= distance;
      }
      setPos({ x, y });
      // Üst bileşen yalnızca eşik aşılınca sinyal yolluyor; kare beklemeye gerek yok.
      onMove({ x, y });
    },
    onEnd: () => {
      setPos({ x: 0, y: 0 });
      onRelease();
    },
  });

  return (
    <div
      id={id}
      {...handlers}
      style={{
        width: '120px', height: '120px', borderRadius: '50%', backgroundColor: 'rgba(30, 41, 59, 0.6)',
        border: '2px solid rgba(255, 255, 255, 0.3)', position: 'relative', pointerEvents: 'auto', touchAction: 'none'
      }}
    >
      <div style={{
        width: '50px', height: '50px', borderRadius: '50%', backgroundColor: 'rgba(255, 255, 255, 0.5)',
        position: 'absolute', top: '50%', left: '50%', boxShadow: '0 4px 10px rgba(0,0,0,0.5)', pointerEvents: 'none',
        transform: `translate(calc(-50% + ${pos.x * 60}px), calc(-50% + ${pos.y * 60}px))`
      }} />
    </div>
  );
};

const GamepadButton = ({ label, onDown, onUp, style, onActiveChange }) => {
  return (
    <button 
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        onActiveChange?.(true);
        onDown();
      }} 
      onPointerUp={() => {
        onActiveChange?.(false);
        onUp();
      }} 
      onPointerCancel={() => {
        onActiveChange?.(false);
        onUp();
      }}
      style={{ ...style, cursor: 'pointer', touchAction: 'none' }}
    >
      {label}
    </button>
  );
};

const DraggableWidget = ({ id, config, updateConfig, isEditMode, globalOpacity, isActive, children }) => {
  const [isDragging, setIsDragging] = useState(false);

  if (!config.visible && !isEditMode) return null;

  const handleTouchStart = () => {
    if (!isEditMode) return;
    setIsDragging(true);
  };

  const handleTouchMove = (e) => {
    if (!isEditMode || !isDragging) return;
    const touch = e.touches[0];
    const area = e.currentTarget.offsetParent.getBoundingClientRect();
    const percent = (value) => Math.max(0, Math.min(100, value * 100));
    updateConfig(id, {
      x: percent((touch.clientX - area.left) / area.width),
      y: percent((touch.clientY - area.top) / area.height),
    });
  };

  const handleTouchEnd = () => {
    if (isEditMode) setIsDragging(false);
  };

  return (
    <div
      style={{
        position: 'absolute',
        left: `${config.x}%`,
        top: `${config.y}%`,
        transform: `translate(-50%, -50%) scale(${config.scale})`,
        opacity: isEditMode ? (config.visible ? 1 : 0.3) : (isActive ? 1 : globalOpacity),
        border: isEditMode ? '2px dashed rgba(255,255,255,0.5)' : 'none',
        borderRadius: '16px',
        padding: isEditMode ? '10px' : '0',
        zIndex: isEditMode ? 2000 : 1000,
        touchAction: 'none',
        pointerEvents: isEditMode ? 'auto' : 'none',
        transition: isEditMode || isDragging ? 'none' : 'opacity 0.2s',
      }}
      onTouchStart={isEditMode ? handleTouchStart : undefined}
      onTouchMove={isEditMode ? handleTouchMove : undefined}
      onTouchEnd={isEditMode ? handleTouchEnd : undefined}
      onTouchCancel={isEditMode ? handleTouchEnd : undefined}
    >
      <div style={{ pointerEvents: isEditMode ? 'none' : 'auto' }}>
        {children}
      </div>
    </div>
  );
};

const SettingsModal = ({ layout, setLayout, keyMap, setKeyMap, globalOpacity, setGlobalOpacity, onReset, onClose }) => {
  const [activeTab, setActiveTab] = useState('layout');

  const toggleVisibility = (key) => {
    setLayout(prev => ({
      ...prev,
      [key]: { ...prev[key], visible: !prev[key].visible }
    }));
  };

  const updateKeyMapping = (buttonKey, newKey) => {
    setKeyMap(prev => ({
      ...prev,
      [buttonKey]: newKey
    }));
  };

  return (
    <div style={{
      position: 'absolute', top: 0, left: 0, right: 0, bottom: 0,
      backgroundColor: 'rgba(0,0,0,0.8)', zIndex: 3000,
      display: 'flex', justifyContent: 'center', alignItems: 'center', pointerEvents: 'auto'
    }}>
      <div className="card" style={{ width: '450px', maxWidth: '95%', maxHeight: '90vh', padding: '1.5rem', display: 'flex', flexDirection: 'column' }}>
        
        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '1rem' }}>
          <h3 style={{ margin: 0 }}>Ayarlar</h3>
          <button className="btn btn-secondary" onClick={onClose} style={{ padding: '0.25rem', borderRadius: '50%' }}><X size={20}/></button>
        </div>

        <div style={{ display: 'flex', gap: '0.5rem', marginBottom: '1rem' }}>
          <button className={`btn ${activeTab === 'layout' ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setActiveTab('layout')} style={{ flex: 1 }}>Görünüm</button>
          <button className={`btn ${activeTab === 'keymap' ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setActiveTab('keymap')} style={{ flex: 1 }}>Tuş Atamaları</button>
        </div>

        <div style={{ overflowY: 'auto', flex: 1, paddingRight: '0.5rem' }}>
          {activeTab === 'layout' && (
            <>
              <div style={{ marginBottom: '2rem' }}>
                <label style={{ display: 'block', marginBottom: '0.5rem', color: 'var(--text-muted)' }}>Şeffaflık (Ghost UI)</label>
                <input 
                  type="range" 
                  min="0.1" max="1" step="0.1" 
                  value={globalOpacity} 
                  onChange={(e) => setGlobalOpacity(parseFloat(e.target.value))}
                  style={{ width: '100%' }}
                />
              </div>

              <div style={{ marginBottom: '2rem', display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                <label style={{ color: 'var(--text-muted)' }}>Buton Görünürlüğü</label>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.5rem' }}>
                  {Object.keys(layout).map(key => (
                    <button 
                      key={key}
                      onClick={() => toggleVisibility(key)}
                      className="btn btn-secondary"
                      style={{ display: 'flex', justifyContent: 'space-between', padding: '0.5rem' }}
                    >
                      <span>{key}</span>
                      {layout[key].visible ? <Eye size={18} /> : <EyeOff size={18} color="var(--text-muted)" />}
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}

          {activeTab === 'keymap' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
              <p style={{ color: 'var(--text-muted)', fontSize: '0.9rem', marginBottom: '1rem' }}>Oyuncu butonlarına karşılık gelen klavye tuşlarını seçin.</p>
              {Object.keys(DEFAULT_KEYMAP).map(key => (
                <div key={key} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', backgroundColor: 'rgba(255,255,255,0.05)', padding: '0.5rem 1rem', borderRadius: '8px' }}>
                  <span style={{ fontWeight: 'bold' }}>{key.replace(/_/g, ' ')}</span>
                  <select 
                    value={keyMap[key]} 
                    onChange={(e) => updateKeyMapping(key, e.target.value)}
                    style={{ backgroundColor: 'var(--bg-secondary)', color: 'white', border: '1px solid var(--border-color)', borderRadius: '4px', padding: '0.25rem 0.5rem' }}
                  >
                    {AVAILABLE_KEYS.map(k => (
                      <option key={k} value={k}>{k}</option>
                    ))}
                  </select>
                </div>
              ))}
            </div>
          )}
        </div>

        <button 
          className="btn btn-danger" 
          onClick={onReset}
          style={{ width: '100%', display: 'flex', justifyContent: 'center', gap: '0.5rem', alignItems: 'center', marginTop: '1rem' }}
        >
          <RotateCcw size={18} /> Varsayılana Dön
        </button>

      </div>
    </div>
  );
};

const VirtualGamepad = ({ onSend }) => {
  const [layout, setLayout] = useState(() => loadSaved('gamepad_layout_v3', DEFAULT_LAYOUT));
  const [keyMap, setKeyMap] = useState(() => loadSaved('gamepad_keymap_v2', DEFAULT_KEYMAP, (key) => KEY_ALIASES[key] ?? key));
  const [globalOpacity, setGlobalOpacity] = useState(() => loadSaved('gamepad_opacity_v2', { value: 0.4 }).value);

  const [isEditMode, setIsEditMode] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [activeKeys, setActiveKeys] = useState({});

  // Eşik (threshold) değerleri için önceki (previous) stateleri takip edelim. (Spam engellemek için)
  const analogStates = useRef({
    L2: false, R2: false,
    JOY_LEFT_UP: false, JOY_LEFT_DOWN: false, JOY_LEFT_LEFT: false, JOY_LEFT_RIGHT: false,
    JOY_RIGHT_UP: false, JOY_RIGHT_DOWN: false, JOY_RIGHT_LEFT: false, JOY_RIGHT_RIGHT: false
  });

  useEffect(() => {
    save('gamepad_layout_v3', JSON.stringify(layout));
    save('gamepad_keymap_v2', JSON.stringify(keyMap));
    save('gamepad_opacity_v2', JSON.stringify({ value: globalOpacity }));
  }, [layout, keyMap, globalOpacity]);

  const updateConfig = (id, newProps) => {
    setLayout(prev => ({ ...prev, [id]: { ...prev[id], ...newProps } }));
  };

  const handleActive = (id, active) => {
    // Durum değişmediyse her dokunuşta tüm kumandayı yeniden çizme.
    setActiveKeys(prev => (!!prev[id] === active ? prev : { ...prev, [id]: active }));
  };

  // Basılı kontrol -> gönderilen tuş. Aynı tuşa atanmış iki kontrol (ör. R1 ve joystick yukarı = W)
  // birbirini erken bırakmasın; atama basılıyken değişse bile doğru tuş bırakılsın.
  const pressed = useRef(new Map());

  const sendKey = (control, isPressed) => {
    const isHeld = (key) => [...pressed.current.values()].includes(key);
    if (isPressed) {
      const key = keyMap[control];
      if (isEditMode || !key || pressed.current.has(control)) return;
      const already = isHeld(key);
      pressed.current.set(control, key);
      if (!already) onSend({ type: 'gamepad_key', key, state: 'pressed' });
      return;
    }
    const key = pressed.current.get(control);
    if (!key) return;
    pressed.current.delete(control);
    if (!isHeld(key)) onSend({ type: 'gamepad_key', key, state: 'released' });
  };

  useEffect(() => () => onSend({ type: 'release_all' }), [onSend]);

  const handleTrigger = (triggerName, val) => {
    const isPressed = val > 0.25; // Hassasiyet eşiği %25'e çekildi
    if (isPressed !== analogStates.current[triggerName]) {
      analogStates.current[triggerName] = isPressed;
      sendKey(triggerName, isPressed);
    }
  };

  const handleJoystick = (joyName, pos) => {
    // pos.x and pos.y are from -1.0 to 1.0
    const THRESHOLD = 0.3;
    const isUp = pos.y < -THRESHOLD;
    const isDown = pos.y > THRESHOLD;
    const isLeft = pos.x < -THRESHOLD;
    const isRight = pos.x > THRESHOLD;

    const checkAndSend = (dirName, currentState) => {
      if (currentState !== analogStates.current[dirName]) {
        analogStates.current[dirName] = currentState;
        sendKey(dirName, currentState);
      }
    };

    checkAndSend(`${joyName}_UP`, isUp);
    checkAndSend(`${joyName}_DOWN`, isDown);
    checkAndSend(`${joyName}_LEFT`, isLeft);
    checkAndSend(`${joyName}_RIGHT`, isRight);
  };

  const handleJoystickRelease = (joyName) => {
    handleJoystick(joyName, { x: 0, y: 0 });
  };

  return (
    <div style={{
      position: 'absolute', top: 0, left: 0, right: 0, bottom: 0,
      pointerEvents: 'none', zIndex: 1000
    }}>
      
      {/* Settings Gear */}
      <button 
        onClick={() => setIsEditMode(!isEditMode)}
        className="btn btn-secondary"
        style={{ position: 'absolute', top: '1rem', right: '1rem', zIndex: 3000, pointerEvents: 'auto', padding: '0.5rem', borderRadius: '50%' }}
      >
        <Settings size={24} color={isEditMode ? 'var(--accent-blue)' : 'white'} />
      </button>

      {/* Edit Mode HUD */}
      {isEditMode && (
        <div style={{ position: 'absolute', top: '1rem', left: '50%', transform: 'translateX(-50%)', zIndex: 3000, display: 'flex', gap: '1rem', pointerEvents: 'auto' }}>
          <button className="btn btn-secondary" onClick={() => setShowSettings(true)}>Detaylı Ayarlar</button>
          <button className="btn btn-primary" onClick={() => setIsEditMode(false)}>Kaydet ve Çık</button>
        </div>
      )}

      {showSettings && (
        <SettingsModal 
          layout={layout} setLayout={setLayout} 
          keyMap={keyMap} setKeyMap={setKeyMap}
          globalOpacity={globalOpacity} setGlobalOpacity={setGlobalOpacity}
          onReset={() => { setLayout(DEFAULT_LAYOUT); setKeyMap(DEFAULT_KEYMAP); setGlobalOpacity(0.4); }}
          onClose={() => setShowSettings(false)}
        />
      )}

      <div className="gamepad-side">
        {/* L1 */}
        <DraggableWidget id="L1" config={layout.L1} updateConfig={updateConfig} isEditMode={isEditMode} globalOpacity={globalOpacity} isActive={activeKeys['L1']}>
          <GamepadButton label="L1" onDown={() => sendKey('L1', true)} onUp={() => sendKey('L1', false)} style={bumperStyle} onActiveChange={(a) => handleActive('L1', a)} />
        </DraggableWidget>

        {/* L2 */}
        <DraggableWidget id="L2" config={layout.L2} updateConfig={updateConfig} isEditMode={isEditMode} globalOpacity={globalOpacity} isActive={activeKeys['L2']}>
          <TriggerSlider label="L2" onValueChange={(val) => handleTrigger('L2', val)} color="rgba(59, 130, 246, 0.4)" onActiveChange={(a) => handleActive('L2', a)} />
        </DraggableWidget>

        {/* JOY LEFT */}
        <DraggableWidget id="JOY_LEFT" config={layout.JOY_LEFT} updateConfig={updateConfig} isEditMode={isEditMode} globalOpacity={globalOpacity} isActive={activeKeys['JOY_LEFT']}>
          <Joystick id="joystick-left" onMove={(pos) => handleJoystick('JOY_LEFT', pos)} onRelease={() => handleJoystickRelease('JOY_LEFT')} onActiveChange={(a) => handleActive('JOY_LEFT', a)} />
        </DraggableWidget>

        {/* DPAD */}
        <DraggableWidget id="DPAD" config={layout.DPAD} updateConfig={updateConfig} isEditMode={isEditMode} globalOpacity={globalOpacity} isActive={activeKeys['DPAD']}>
          <div style={{ position: 'relative', width: '120px', height: '120px' }}>
            <GamepadButton label="▲" onDown={() => sendKey('DPAD_UP', true)} onUp={() => sendKey('DPAD_UP', false)} style={{ ...dpadBtnStyle, top: 0, left: '35px' }} onActiveChange={(a) => handleActive('DPAD', a)} />
            <GamepadButton label="▼" onDown={() => sendKey('DPAD_DOWN', true)} onUp={() => sendKey('DPAD_DOWN', false)} style={{ ...dpadBtnStyle, bottom: 0, left: '35px' }} onActiveChange={(a) => handleActive('DPAD', a)} />
            <GamepadButton label="◀" onDown={() => sendKey('DPAD_LEFT', true)} onUp={() => sendKey('DPAD_LEFT', false)} style={{ ...dpadBtnStyle, top: '35px', left: 0 }} onActiveChange={(a) => handleActive('DPAD', a)} />
            <GamepadButton label="▶" onDown={() => sendKey('DPAD_RIGHT', true)} onUp={() => sendKey('DPAD_RIGHT', false)} style={{ ...dpadBtnStyle, top: '35px', right: 0 }} onActiveChange={(a) => handleActive('DPAD', a)} />
          </div>
        </DraggableWidget>

        {/* R1 */}
        <DraggableWidget id="R1" config={layout.R1} updateConfig={updateConfig} isEditMode={isEditMode} globalOpacity={globalOpacity} isActive={activeKeys['R1']}>
          <GamepadButton label="R1" onDown={() => sendKey('R1', true)} onUp={() => sendKey('R1', false)} style={bumperStyle} onActiveChange={(a) => handleActive('R1', a)} />
        </DraggableWidget>

        {/* R2 */}
        <DraggableWidget id="R2" config={layout.R2} updateConfig={updateConfig} isEditMode={isEditMode} globalOpacity={globalOpacity} isActive={activeKeys['R2']}>
          <TriggerSlider label="R2" onValueChange={(val) => handleTrigger('R2', val)} color="rgba(59, 130, 246, 0.4)" onActiveChange={(a) => handleActive('R2', a)} />
        </DraggableWidget>

        {/* ACTIONS */}
        <DraggableWidget id="ACTIONS" config={layout.ACTIONS} updateConfig={updateConfig} isEditMode={isEditMode} globalOpacity={globalOpacity} isActive={activeKeys['ACTIONS']}>
          <div style={{ position: 'relative', width: '120px', height: '120px' }}>
            <GamepadButton label="Y" onDown={() => sendKey('Y', true)} onUp={() => sendKey('Y', false)} style={{ ...actionBtnStyle, top: 0, left: '35px', backgroundColor: 'rgba(250, 204, 21, 0.8)' }} onActiveChange={(a) => handleActive('ACTIONS', a)} />
            <GamepadButton label="X" onDown={() => sendKey('X', true)} onUp={() => sendKey('X', false)} style={{ ...actionBtnStyle, top: '35px', left: 0, backgroundColor: 'rgba(59, 130, 246, 0.8)' }} onActiveChange={(a) => handleActive('ACTIONS', a)} />
            <GamepadButton label="B" onDown={() => sendKey('B', true)} onUp={() => sendKey('B', false)} style={{ ...actionBtnStyle, top: '35px', right: 0, backgroundColor: 'rgba(239, 68, 68, 0.8)' }} onActiveChange={(a) => handleActive('ACTIONS', a)} />
            <GamepadButton label="A" onDown={() => sendKey('A', true)} onUp={() => sendKey('A', false)} style={{ ...actionBtnStyle, bottom: 0, left: '35px', backgroundColor: 'rgba(34, 197, 94, 0.8)' }} onActiveChange={(a) => handleActive('ACTIONS', a)} />
          </div>
        </DraggableWidget>

        {/* JOY RIGHT */}
        <DraggableWidget id="JOY_RIGHT" config={layout.JOY_RIGHT} updateConfig={updateConfig} isEditMode={isEditMode} globalOpacity={globalOpacity} isActive={activeKeys['JOY_RIGHT']}>
          <Joystick id="joystick-right" onMove={(pos) => handleJoystick('JOY_RIGHT', pos)} onRelease={() => handleJoystickRelease('JOY_RIGHT')} onActiveChange={(a) => handleActive('JOY_RIGHT', a)} />
        </DraggableWidget>

      </div>

      <style>
        {`
          .rotate-warning { display: none; }
          @media (orientation: portrait) {
            .rotate-warning {
              display: flex; position: absolute; top: 0; left: 0; right: 0; bottom: 0;
              background-color: rgba(0,0,0,0.9); color: white; z-index: 4000;
              justify-content: center; align-items: center; font-size: 1.5rem;
              text-align: center; padding: 2rem; pointer-events: auto;
            }
            .gamepad-side { display: none !important; }
          }
        `}
      </style>
      <div className="rotate-warning">
        🎮 Lütfen Oyun Modu için cihazınızı yan (yatay) çevirin.
      </div>
    </div>
  );
};

const bumperStyle = {
  width: '80px', height: '40px', borderRadius: '8px', border: '2px solid rgba(255,255,255,0.4)',
  backgroundColor: 'rgba(30, 41, 59, 0.8)', color: 'white', fontWeight: 'bold', fontSize: '1.2rem'
};

const actionBtnStyle = {
  position: 'absolute', width: '50px', height: '50px', borderRadius: '50%', border: 'none',
  color: 'white', fontWeight: 'bold', fontSize: '1.2rem', boxShadow: '0 4px 6px rgba(0,0,0,0.3)',
  display: 'flex', justifyContent: 'center', alignItems: 'center'
};

const dpadBtnStyle = {
  position: 'absolute', width: '50px', height: '50px', borderRadius: '8px', border: '2px solid rgba(255,255,255,0.4)',
  backgroundColor: 'rgba(30, 41, 59, 0.8)', color: 'white', fontWeight: 'bold', fontSize: '1.2rem',
  display: 'flex', justifyContent: 'center', alignItems: 'center'
};

export default VirtualGamepad;
