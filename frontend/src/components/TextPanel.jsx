import { useState } from 'react';
import { X } from 'lucide-react';

const KEYS = [
  ['Enter', 'Enter'], ['Sil', 'Backspace'], ['Esc', 'Escape'], ['Tab', 'Tab'],
  ['◀', 'ArrowLeft'], ['▲', 'ArrowUp'], ['▼', 'ArrowDown'], ['▶', 'ArrowRight'],
];

/** Fiziksel klavyesi olmayan cihazlardan yazı ve sık kullanılan tuşları gönderir. */
const TextPanel = ({ onSend, onClose }) => {
  const [text, setText] = useState('');

  const submit = (e) => {
    e.preventDefault();
    if (text) onSend({ type: 'text', text });
    else tap('Enter');
    setText('');
  };
  const tap = (code) => {
    onSend({ type: 'keyboard', action: 'keydown', code });
    onSend({ type: 'keyboard', action: 'keyup', code });
  };

  return (
    <div className="text-panel" onKeyDown={(e) => e.stopPropagation()} onKeyUp={(e) => e.stopPropagation()}>
      <form onSubmit={submit} style={{ display: 'flex', gap: '0.5rem' }}>
        <input className="input-field" style={{ flex: 1, minWidth: 0 }} value={text} maxLength={500} autoFocus autoComplete="off" placeholder="Yazın ve gönderin" aria-label="Gönderilecek metin" onChange={(e) => setText(e.target.value)} />
        <button className="btn btn-primary" type="submit">Gönder</button>
        <button className="btn btn-secondary" type="button" onClick={onClose} aria-label="Klavyeyi kapat" style={{ padding: '0.5rem' }}><X size={20} /></button>
      </form>
      <div className="key-row">
        {KEYS.map(([label, code]) => (
          <button key={code} type="button" className="btn btn-secondary" onClick={() => tap(code)}>{label}</button>
        ))}
      </div>
    </div>
  );
};

export default TextPanel;
