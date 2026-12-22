import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { Activity, ArrowLeft, Hand, Keyboard, Maximize, Volume2, VolumeX } from 'lucide-react';
import RemoteSurface from '../components/RemoteSurface';
import TextPanel from '../components/TextPanel';
import VirtualGamepad from '../components/VirtualGamepad';
import { accessToken, inviteCode } from '../lib/credentials';
import { request, socket } from '../lib/socket';
import { createStatsReader } from '../lib/stream';

const MESSAGES = {
  no_host: 'Bu yayın artık açık değil. Host bilgisayarda yayını başlatıp yeni QR kodu okutun.',
  locked: 'Çok fazla yanlış deneme yapıldı. Birkaç dakika sonra tekrar deneyin.',
  timeout: 'Sunucu yanıt vermedi. Aynı Wi-Fi ağında olduğunuzu kontrol edin.',
  server_error: 'Sunucuda bir hata oluştu. Terminal penceresine bakın.',
  stopped: 'Host yayını durdurdu.',
  offline: 'Host bilgisayarla bağlantı kesildi.',
  kicked: 'Host bu cihazı oturumdan çıkardı.',
  replaced: 'Bu oturum başka bir sekmede ya da yeni bir yayında açıldı.',
};

// Katılma istekleri sırayla gider: anahtar tek kullanımlık olduğundan ikinci istek ilkinin jetonunu beklemeli.
let lastJoin = Promise.resolve();

const isTouchDevice = () => window.matchMedia('(pointer: coarse)').matches;

const ClientSession = () => {
  const { hostId } = useParams();
  const navigate = useNavigate();
  const { username, mode, device } = useLocation().state ?? {};
  const isGamer = mode === 'gamer' && (device === 'Telefon' || device === 'Tablet');
  const [touch] = useState(isTouchDevice);

  // joining | need_code | waiting | live | lost | ended
  const [phase, setPhase] = useState('joining');
  const [message, setMessage] = useState('');
  const [code, setCode] = useState('');
  const [immersive, setImmersive] = useState(isGamer);
  const [dragMode, setDragMode] = useState(false);
  const [showKeyboard, setShowKeyboard] = useState(false);
  const [showStats, setShowStats] = useState(false);
  const [stats, setStats] = useState(null);
  const [hasAudio, setHasAudio] = useState(false);
  const [audioOn, setAudioOn] = useState(false);

  const videoRef = useRef(null);
  const audioRef = useRef(null);
  const containerRef = useRef(null);
  const peerRef = useRef(null);
  const endedRef = useRef(false);
  const iceRef = useRef([]);

  const send = useCallback((data) => {
    // Kopukken biriken eski tuşlar, bağlantı gelince topluca basılmasın.
    if (socket.connected) socket.emit('remote_control', data);
  }, []);

  const join = useCallback(async (typedCode) => {
    lastJoin = lastJoin.then(async () => {
      const result = await request('client_join', {
        hostId, username, deviceType: device, mode,
        token: accessToken.get(hostId), code: typedCode || inviteCode.get(hostId),
      });
      if (result.ok) {
        inviteCode.set(hostId, null);
        accessToken.set(hostId, result.token);
        iceRef.current = result.iceServers ?? [];
      } else if (result.error === 'bad_code') {
        inviteCode.set(hostId, null); // Eskimiş davet kodu her yeniden bağlanışta tekrar denenip kilitlemesin.
      }
      return result;
    });
    const reply = await lastJoin;
    if (!reply.ok) {
      // Yetki kalmadı: eski bağlantının kopma olayı aşağıdaki mesajın üstüne yazmasın.
      peerRef.current?.close();
      peerRef.current = null;
    }
    if (reply.ok) {
      endedRef.current = false;
      setMessage('');
      setPhase((prev) => (prev === 'live' ? prev : 'waiting'));
    } else if (reply.error === 'need_code' || reply.error === 'bad_code') {
      setMessage(reply.error === 'bad_code' ? 'Kod yanlış ya da süresi doldu. Host ekranındaki güncel kodu girin.' : '');
      setPhase('need_code');
    } else {
      setMessage(MESSAGES[reply.error] ?? 'Bağlanılamadı.');
      setPhase('ended');
    }
  }, [hostId, username, device, mode]);

  useEffect(() => {
    const closePeer = () => {
      peerRef.current?.close();
      peerRef.current = null;
    };

    const onOffer = async ({ offer }) => {
      closePeer();
      setHasAudio(false);
      const peer = new RTCPeerConnection({ iceServers: iceRef.current });
      peerRef.current = peer;

      peer.ontrack = ({ track, receiver, streams }) => {
        // Alıcı tamponunu en aza indir (desteklemeyen tarayıcı yok sayar).
        if ('jitterBufferTarget' in receiver) receiver.jitterBufferTarget = 0;
        if ('playoutDelayHint' in receiver) receiver.playoutDelayHint = 0;
        const element = track.kind === 'audio' ? audioRef.current : videoRef.current;
        if (!element) return;
        element.srcObject = streams[0];
        if (track.kind === 'audio') setHasAudio(true);
        element.play().catch(() => {}); // Sesi tarayıcı ancak dokunuştan sonra açar.
      };
      peer.onicecandidate = ({ candidate }) => {
        if (candidate) socket.emit('ice_candidate', { candidate });
      };
      peer.onconnectionstatechange = () => {
        if (peerRef.current !== peer) return;
        if (peer.connectionState === 'connected') setPhase('live');
        if (['disconnected', 'failed'].includes(peer.connectionState)) setPhase('lost');
      };

      await peer.setRemoteDescription(offer);
      await peer.setLocalDescription(await peer.createAnswer());
      socket.emit('answer', { answer: peer.localDescription });
    };
    const onCandidate = ({ candidate }) => {
      peerRef.current?.addIceCandidate(candidate).catch(() => {});
    };
    const onEnded = ({ reason }) => {
      endedRef.current = true;
      closePeer();
      setMessage(MESSAGES[reason] ?? 'Yayın sona erdi.');
      setPhase('ended');
    };
    const onConnect = () => { if (!endedRef.current) join(); };

    socket.on('offer', onOffer);
    socket.on('ice_candidate', onCandidate);
    socket.on('host_ended', onEnded);
    const onMediaLost = () => setPhase('lost');
    socket.on('media_lost', onMediaLost);
    socket.on('connect', onConnect);
    if (socket.connected) onConnect();

    return () => {
      socket.off('offer', onOffer);
      socket.off('ice_candidate', onCandidate);
      socket.off('host_ended', onEnded);
      socket.off('media_lost', onMediaLost);
      socket.off('connect', onConnect);
      socket.emit('client_leave');
      closePeer();
    };
  }, [join]);

  useEffect(() => {
    if (phase === 'live') containerRef.current?.focus({ preventScroll: true });
  }, [phase]);

  useEffect(() => {
    if (!showStats || phase !== 'live' || !peerRef.current) return undefined;
    const read = createStatsReader(peerRef.current, 'inbound-rtp');
    read();
    const timer = setInterval(async () => setStats(await read()), 1000);
    return () => clearInterval(timer);
  }, [showStats, phase]);

  const toggleFullscreen = async () => {
    const element = containerRef.current;
    if (document.fullscreenElement) {
      await document.exitFullscreen();
      return;
    }
    // iPhone Safari'de öğe tam ekranı yok: sayfayı kaplayan görünüme geç.
    if (!element.requestFullscreen) {
      setImmersive((v) => !v);
      return;
    }
    try {
      await element.requestFullscreen({ navigationUI: 'hide' });
      if (isGamer) await screen.orientation?.lock?.('landscape');
    } catch { /* Kullanıcı ya da tarayıcı reddetti; normal görünümde devam. */ }
  };

  const toggleAudio = () => {
    const next = !audioOn;
    audioRef.current.muted = !next;
    if (next) audioRef.current.play().catch(() => {});
    setAudioOn(next);
  };

  const live = phase === 'live' || phase === 'lost';
  const leave = () => navigate('/available-hosts', { state: { username, mode, device } });

  return (
    <div className={immersive ? 'client-page immersive' : 'client-page'}>
      <RemoteSurface
        videoRef={videoRef}
        containerRef={containerRef}
        pointerEnabled={live && !isGamer}
        dragMode={dragMode}
        onSend={send}
        className={live ? 'surface live' : 'surface'}
      >
        <audio ref={audioRef} autoPlay muted />

        <div className="toolbar">
          <button className="tool" onClick={leave} aria-label="Geri"><ArrowLeft size={20} /></button>
          {live && (
            <>
              <button className="tool" onClick={toggleFullscreen} aria-label="Tam ekran"><Maximize size={20} /></button>
              {hasAudio && (
                <button className="tool" onClick={toggleAudio} aria-pressed={audioOn} aria-label={audioOn ? 'Sesi kapat' : 'Sesi aç'}>
                  {audioOn ? <Volume2 size={20} /> : <VolumeX size={20} />}
                </button>
              )}
              {touch && !isGamer && (
                <button className="tool" onClick={() => setDragMode((v) => !v)} aria-pressed={dragMode} aria-label="Sürükleme modu"><Hand size={20} /></button>
              )}
              {touch && !isGamer && (
                <button className="tool" onClick={() => setShowKeyboard((v) => !v)} aria-pressed={showKeyboard} aria-label="Klavye"><Keyboard size={20} /></button>
              )}
              <button className="tool" onClick={() => { setStats(null); setShowStats((v) => !v); }} aria-pressed={showStats} aria-label="Bağlantı bilgisi"><Activity size={20} /></button>
            </>
          )}
          {live && showStats && (
            <span className="stats" data-testid="stats">
              {stats
                ? `${stats.height}p · ${stats.fps} FPS · ${stats.mbps.toFixed(1)} Mbps · tampon ${stats.bufferMs?.toFixed(0) ?? '-'} ms · ağ ${stats.rttMs?.toFixed(0) ?? '-'} ms`
                : 'Ölçülüyor...'}
            </span>
          )}
        </div>

        {live && isGamer && <VirtualGamepad onSend={send} />}
        {live && showKeyboard && <TextPanel onSend={send} onClose={() => setShowKeyboard(false)} />}

        {phase !== 'live' && (
          <div className="surface-overlay">
            {phase === 'joining' && <p>Bağlanıyor...</p>}
            {phase === 'waiting' && <p>Görüntü bekleniyor...</p>}
            {phase === 'lost' && <p>Bağlantı zayıf, yeniden deneniyor...</p>}
            {phase === 'need_code' && (
              <form
                className="card"
                style={{ width: '320px', maxWidth: '90vw', padding: '1.5rem' }}
                onKeyDown={(e) => e.stopPropagation()}
                onKeyUp={(e) => e.stopPropagation()}
                onSubmit={(e) => { e.preventDefault(); join(code); setCode(''); }}
              >
                <h3>Eşleştirme kodu</h3>
                <p style={{ color: 'var(--text-muted)', fontSize: '0.9rem', marginBottom: '1rem' }}>Host ekranında görünen 6 haneli kodu girin.</p>
                <input className="input-field code-input" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} inputMode="numeric" autoComplete="one-time-code" aria-label="Eşleştirme kodu" autoFocus />
                {message && <p role="alert" style={{ color: '#fca5a5', fontSize: '0.9rem', marginTop: '0.75rem' }}>{message}</p>}
                <button className="btn btn-primary" style={{ width: '100%', marginTop: '1rem' }} disabled={code.length !== 6}>Bağlan</button>
              </form>
            )}
            {phase === 'ended' && (
              <div style={{ textAlign: 'center', padding: '1rem' }}>
                <p style={{ marginBottom: '1rem' }}>{message}</p>
                <button className="btn btn-primary" onClick={() => { endedRef.current = false; setPhase('joining'); join(); }}>Tekrar Dene</button>
              </div>
            )}
          </div>
        )}
      </RemoteSurface>
    </div>
  );
};

export default ClientSession;
