import { useCallback, useEffect, useRef, useState } from 'react';
import { Copy, Eye, EyeOff, Link, Play, Square, UserX } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { sharePin } from '../lib/credentials';
import { request, socket } from '../lib/socket';
import {
  applyToSender, applyToTrack, captureScreen, createStatsReader,
  DEFAULT_PROFILE, preferH264, PROFILES, withStartBitrate,
} from '../lib/stream';

const ERRORS = {
  no_session: 'Bu bağlantı artık geçerli değil. Kontrol edilecek makinede programın yazdığı güncel paylaşım bağlantısını açın.',
  bad_pin: 'PIN yanlış. Programın açıldığı terminalde yazan 6 haneli PIN\'i girin.',
  locked: 'Çok fazla yanlış PIN. Birkaç dakika sonra tekrar deneyin.',
  timeout: 'Sunucuya ulaşılamadı.',
  replaced: 'Bu oturum başka bir sekmede açıldı.',
  agent_offline: 'Kontrol edilen makinedeki program kapandı.',
  stopped: 'Kontrol edilen makinedeki program kapatıldı.',
};
const LIMITS = { cpu: 'işlemci yetişmiyor', bandwidth: 'ağ yetişmiyor' };

const readHash = () => {
  const p = new URLSearchParams(window.location.hash.slice(1));
  const hostId = p.get('h') || '';
  return { hostId, pin: p.get('pin') || (hostId && sharePin.get(hostId)) || '' };
};
const describe = (s) => {
  if (!s) return 'Bağlanıyor...';
  const parts = [`${s.height}p`, `${s.fps} FPS`, `${s.mbps.toFixed(1)} Mbps`];
  if (s.rttMs !== null) parts.push(`ağ ${s.rttMs.toFixed(0)} ms`);
  if (LIMITS[s.limit]) parts.push(LIMITS[s.limit]);
  return parts.join(' · ');
};

const ScreenShare = () => {
  const [{ hostId: linkHostId, pin: urlPin }] = useState(readHash);
  const [hostId, setHostId] = useState(linkHostId); // Bağlantıda yoksa sunucu PIN'e göre bildirir.
  const [phase, setPhase] = useState(linkHostId && urlPin ? 'joining' : 'need_pin'); // need_pin|joining|ready|sharing
  const [pinInput, setPinInput] = useState('');
  const [code, setCode] = useState('');
  const [label, setLabel] = useState('');
  const [viewers, setViewers] = useState([]);
  const [stats, setStats] = useState({});
  const [profileId, setProfileId] = useState(DEFAULT_PROFILE);
  const [showPreview, setShowPreview] = useState(false);
  const [warning, setWarning] = useState('');
  const [copied, setCopied] = useState(false);
  const [baseUrl, setBaseUrl] = useState('');
  const [urls, setUrls] = useState([]);

  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const pinRef = useRef('');
  const resumeRef = useRef(''); // Kopunca PIN denemesi sayılmadan geri dönmek için.
  // Sunucunun onaylamadığı "Durdur" / "Çıkar" (bağlantı kopukken basılmış olabilir): yeniden katılırken iletilir.
  const pendingStopRef = useRef(false);
  const pendingKicksRef = useRef(new Set());
  const hostIdRef = useRef(linkHostId);
  const iceRef = useRef([]);
  const profileRef = useRef(PROFILES[DEFAULT_PROFILE]);
  const peersRef = useRef(new Map());

  const closePeer = useCallback((id) => {
    peersRef.current.get(id)?.peer.close();
    peersRef.current.delete(id);
  }, []);

  const openPeer = useCallback(async function open(clientId) {
    closePeer(clientId);
    const stream = streamRef.current;
    if (!stream) return;
    const peer = new RTCPeerConnection({ iceServers: iceRef.current });
    peersRef.current.set(clientId, { peer, readStats: createStatsReader(peer, 'outbound-rtp') });
    // Ses ayrı akışta: tarayıcı dudak senkronu için görüntüyü bekletmesin.
    stream.getTracks().forEach((track) => peer.addTrack(track, new MediaStream([track])));
    preferH264(peer);
    peer.onicecandidate = ({ candidate }) => {
      if (candidate) socket.emit('ice_candidate', { target: clientId, candidate });
    };
    peer.onconnectionstatechange = () => {
      if (peersRef.current.get(clientId)?.peer === peer && peer.connectionState === 'failed') open(clientId);
    };
    await peer.setLocalDescription(await peer.createOffer());
    socket.emit('offer', { target: clientId, offer: peer.localDescription });
  }, [closePeer]);

  // auto: kullanıcı bir şeye basmadan, bağlantı yenilenince kendiliğinden geri katılma.
  const attachMedia = useCallback(async (pin, auto) => {
    const revoke = pendingStopRef.current;
    const kick = [...pendingKicksRef.current];
    const reply = await request('media_join', {
      hostId: hostIdRef.current, pin, resume: resumeRef.current || undefined, sharing: Boolean(streamRef.current),
      revoke: revoke || undefined, kick: kick.length ? kick : undefined, auto: auto || undefined,
    });
    if (reply.ok) {
      if (revoke) pendingStopRef.current = false;
      kick.forEach((id) => pendingKicksRef.current.delete(id));
      pinRef.current = pin;
      resumeRef.current = reply.resume;
      hostIdRef.current = reply.hostId;
      setHostId(reply.hostId);
      iceRef.current = reply.iceServers ?? [];
      setCode(reply.code);
      setLabel(reply.label);
      setViewers(reply.viewers ?? []);
      const list = reply.urls?.length ? reply.urls : [window.location.origin];
      setUrls(list);
      setBaseUrl((b) => b || list[0]);
      setWarning('');
      setPhase((p) => (p === 'sharing' ? p : 'ready'));
    }
    return reply;
  }, []);

  const showJoinError = useCallback((r) => {
    if (!r.ok) { setWarning(ERRORS[r.error] ?? 'Bağlanılamadı.'); setPhase('need_pin'); }
  }, []);

  // Elle PIN girişi. Bağlantıdaki oturum artık yoksa (program yeniden başlamış) PIN'le yeniden aranır.
  const submitPin = async (pin) => {
    let reply = await attachMedia(pin);
    if (reply.error === 'no_session' && hostIdRef.current) {
      hostIdRef.current = '';
      reply = await attachMedia(pin);
    }
    showJoinError(reply);
  };

  // Aynı sekmeye yeni paylaşım bağlantısı yapıştırılırsa yalnızca # kısmı değişir: sayfayı baştan yükle.
  useEffect(() => {
    const reload = () => window.location.reload();
    window.addEventListener('hashchange', reload);
    return () => window.removeEventListener('hashchange', reload);
  }, []);

  // Sayfa açılışında PIN linkte geldiyse otomatik bağlan. Elle girişte formun kendisi bağlanır;
  // burada yalnızca linkteki PIN denenir, yoksa girilen PIN'le yarışıp "PIN yanlış"a döndürür.
  useEffect(() => {
    if (!linkHostId || !urlPin) return;
    // PIN adres çubuğunda kalırsa paylaşılan ekranda görünür: sekmeye taşıyıp adresten sil.
    sharePin.set(linkHostId, urlPin);
    window.history.replaceState(window.history.state, '', `${window.location.pathname}#h=${linkHostId}`);
    attachMedia(urlPin).then(showJoinError);
  }, [linkHostId, urlPin, attachMedia, showJoinError]);

  const stopSharing = useCallback(() => {
    pendingStopRef.current = true;
    request('media_stop').then((r) => { if (r.ok) pendingStopRef.current = false; });
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    [...peersRef.current.keys()].forEach(closePeer);
    setViewers([]);
    setStats({});
    setPhase('ready');
  }, [closePeer]);

  const kickViewer = async (clientId) => {
    // Sunucuya ulaşılamasa bile görüntü hemen kesilsin.
    closePeer(clientId);
    setViewers((prev) => prev.filter((v) => v.clientId !== clientId));
    pendingKicksRef.current.add(clientId);
    const reply = await request('kick', { clientId });
    if (reply.ok) pendingKicksRef.current.delete(clientId);
  };

  const startSharing = async () => {
    setWarning('');
    let stream;
    try {
      stream = await captureScreen(profileRef.current);
    } catch (err) {
      if (err.name !== 'NotAllowedError') setWarning(`Ekran yakalanamadı: ${err.message}`);
      return;
    }
    // Durdurunca sunucu bu sekmeyi ayırır; yeniden bağlan. Sunucu kontrol komutlarını yalnızca
    // "yayındayım" diyen sekme varken iletir. Seçici açıkken katılanlar yanıttaki listede gelir.
    streamRef.current = stream;
    const reply = await attachMedia(pinRef.current);
    if (!reply.ok) {
      streamRef.current = null;
      stream.getTracks().forEach((t) => t.stop());
      setWarning(ERRORS[reply.error] ?? 'Bağlanılamadı.');
      setPhase('need_pin');
      return;
    }
    const [video] = stream.getVideoTracks();
    video.onended = stopSharing;
    setPhase('sharing');
    (reply.viewers ?? []).forEach((v) => openPeer(v.clientId).catch((e) => console.error(e)));
    const surface = video.getSettings().displaySurface;
    if (surface && surface !== 'monitor') {
      setWarning('Pencere/sekme paylaşıyorsunuz: fare konumu kayar. Doğru kontrol için "Tüm ekran" seçin.');
    }
  };

  useEffect(() => {
    const onJoin = (viewer) => {
      if (viewer.iceServers) iceRef.current = viewer.iceServers;
      setViewers((prev) => [...prev.filter((v) => v.clientId !== viewer.clientId), viewer]);
      if (streamRef.current) openPeer(viewer.clientId).catch((e) => console.error(e));
    };
    const onLeave = ({ clientId }) => {
      closePeer(clientId);
      setViewers((prev) => prev.filter((v) => v.clientId !== clientId));
    };
    const onAnswer = async ({ clientId, answer }) => {
      const peer = peersRef.current.get(clientId)?.peer;
      if (peer?.signalingState !== 'have-local-offer') return;
      await peer.setRemoteDescription(withStartBitrate(answer, profileRef.current));
      const sender = peer.getSenders().find((s) => s.track?.kind === 'video');
      await applyToSender(sender, profileRef.current).catch((e) => console.warn(e));
    };
    const onCandidate = ({ clientId, candidate }) => {
      peersRef.current.get(clientId)?.peer.addIceCandidate(candidate).catch(() => {});
    };
    const onCode = ({ code: c }) => setCode(c);
    const onEnded = ({ reason }) => {
      // Aksi halde bağlantı yenilenince kendiliğinden yeniden bağlanır (ör. yerine açılan sekmeyi düşürür).
      pinRef.current = '';
      resumeRef.current = '';
      pendingStopRef.current = false;
      pendingKicksRef.current.clear();
      // Oturum sunucuda kalmadıysa yeni PIN eski kimlikle denenmesin.
      if (['no_session', 'agent_offline', 'stopped'].includes(reason)) hostIdRef.current = '';
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
      [...peersRef.current.keys()].forEach(closePeer);
      setWarning(ERRORS[reason] ?? 'Oturum kapandı.');
      setPhase('need_pin');
    };
    const onReconnect = async () => {
      if (!pinRef.current) return;
      const reply = await attachMedia(pinRef.current, true);
      if (reply.error === 'timeout') return; // Sonraki bağlanışta yeniden denenir.
      if (!reply.ok) { onEnded({ reason: reply.error }); return; }
      const ids = new Set((reply.viewers ?? []).map((v) => v.clientId));
      [...peersRef.current.keys()].filter((id) => !ids.has(id)).forEach(closePeer);
      if (streamRef.current) (reply.viewers ?? []).forEach((v) => openPeer(v.clientId));
    };

    socket.on('viewer_join', onJoin);
    socket.on('viewer_leave', onLeave);
    socket.on('answer', onAnswer);
    socket.on('ice_candidate', onCandidate);
    socket.on('code_update', onCode);
    socket.on('host_ended', onEnded);
    socket.on('connect', onReconnect);
    return () => {
      socket.off('viewer_join', onJoin);
      socket.off('viewer_leave', onLeave);
      socket.off('answer', onAnswer);
      socket.off('ice_candidate', onCandidate);
      socket.off('code_update', onCode);
      socket.off('host_ended', onEnded);
      socket.off('connect', onReconnect);
    };
  }, [openPeer, closePeer, attachMedia]);

  useEffect(() => () => {
    // Henüz bağlanmadıysak (ör. geliştirmede StrictMode'un ilk temizliği) sunucuya bir şey gönderme.
    if (pinRef.current) socket.emit('media_stop');
    streamRef.current?.getTracks().forEach((t) => t.stop());
  }, []);

  useEffect(() => {
    if (phase !== 'sharing') return undefined;
    const timer = setInterval(async () => {
      const entries = await Promise.all([...peersRef.current].map(async ([id, { readStats }]) => [id, await readStats()]));
      setStats(Object.fromEntries(entries));
    }, 2000);
    return () => clearInterval(timer);
  }, [phase]);

  useEffect(() => {
    if (showPreview && phase === 'sharing' && videoRef.current) videoRef.current.srcObject = streamRef.current;
  }, [showPreview, phase]);

  const changeProfile = async (id) => {
    setProfileId(id);
    profileRef.current = PROFILES[id];
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track) return;
    try {
      await applyToTrack(track, PROFILES[id]);
      await Promise.all([...peersRef.current.values()].flatMap(({ peer }) => peer.getSenders()
        .filter((s) => s.track?.kind === 'video').map((s) => applyToSender(s, PROFILES[id]))));
    } catch (err) {
      console.warn('Kalite değiştirilemedi:', err);
    }
  };

  const joinLink = code && `${baseUrl || window.location.origin}/?host=${hostId}#c=${code}`;
  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(joinLink);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setWarning('Kopyalanamadı; linki elle seçin.');
    }
  };

  if (phase === 'need_pin') {
    return (
      <div className="full-screen-center" style={{ padding: '1rem' }}>
        <form
          className="card"
          style={{ width: '360px', maxWidth: '92vw' }}
          onSubmit={(e) => {
            e.preventDefault();
            setPhase('joining');
            submitPin(pinInput);
          }}
        >
          <h2 style={{ marginBottom: '0.5rem' }}>Bu Ekranı Paylaş</h2>
          <p style={{ color: 'var(--text-muted)', fontSize: '0.9rem', marginBottom: '1rem' }}>
            Kontrol edilecek makinede programın açıldığı terminalde yazan 6 haneli host PIN'ini girin.
          </p>
          {warning && <div className="notice" role="alert">{warning}</div>}
          <input className="input-field code-input" value={pinInput} onChange={(e) => setPinInput(e.target.value.replace(/\D/g, '').slice(0, 6))} inputMode="numeric" autoComplete="off" autoFocus aria-label="Host PIN" />
          <button className="btn btn-primary" style={{ width: '100%', marginTop: '1rem' }} disabled={pinInput.length !== 6}>Bağlan</button>
        </form>
      </div>
    );
  }

  return (
    <div className="full-screen-center" style={{ padding: '2rem 0' }}>
      <div className="card" style={{ width: '800px', maxWidth: '90%' }}>
        <h2 style={{ textAlign: 'center', marginBottom: '0.5rem' }}>Ekran Paylaşımı</h2>
        <p style={{ textAlign: 'center', color: 'var(--text-muted)', marginBottom: '1.5rem' }}>{label}</p>

        {warning && <div className="notice" role="alert">{warning}</div>}

        {phase === 'sharing' && (
          <div className="invite">
            <div className="invite-qr"><QRCodeSVG value={joinLink} size={168} marginSize={2} /></div>
            <div style={{ flex: 1, minWidth: '240px' }}>
              <h4 style={{ margin: '0 0 0.5rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <Link size={18} color="var(--accent-blue)" /> Kontrol İçin Bağlan
              </h4>
              <p style={{ fontSize: '0.9rem', color: 'var(--text-muted)', marginBottom: '0.75rem' }}>
                QR'ı okutun ya da kontrol edecek cihazda listeden bu makineyi seçip kodu girin. Kod tek cihaz içindir.
              </p>
              <div className="pair-code" data-testid="pair-code">{code.slice(0, 3)} {code.slice(3)}</div>
              {urls.length > 1 && (
                <select className="input-field" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} aria-label="Adres" style={{ width: '100%', marginBottom: '0.5rem', padding: '0.5rem' }}>
                  {urls.map((u) => <option key={u} value={u}>{u}</option>)}
                </select>
              )}
              <div style={{ display: 'flex', gap: '0.5rem' }}>
                <input type="text" readOnly value={joinLink} aria-label="Davet linki" className="input-field" style={{ flex: 1, minWidth: 0, padding: '0.5rem' }} />
                <button className="btn btn-secondary" onClick={copyLink} style={{ padding: '0.5rem' }}><Copy size={18} /> {copied ? 'Kopyalandı' : 'Kopyala'}</button>
              </div>
            </div>
          </div>
        )}

        <div className="input-group">
          <label className="input-label" htmlFor="profile">Yayın kalitesi</label>
          <select id="profile" className="input-field" value={profileId} onChange={(e) => changeProfile(e.target.value)}>
            {Object.entries(PROFILES).map(([id, p]) => <option key={id} value={id}>{p.label}</option>)}
          </select>
        </div>

        {phase === 'sharing' && showPreview && (
          <video ref={videoRef} autoPlay playsInline muted style={{ width: '100%', aspectRatio: '16/9', objectFit: 'contain', background: 'black', borderRadius: '8px', marginBottom: '1.5rem' }} />
        )}

        <div style={{ display: 'flex', justifyContent: 'center', gap: '1rem', marginBottom: '2rem', flexWrap: 'wrap' }}>
          {phase !== 'sharing' ? (
            <button className="btn btn-success" onClick={startSharing} disabled={phase === 'joining'}><Play size={20} /> Ekranı Paylaş</button>
          ) : (
            <>
              <button className="btn btn-danger" onClick={stopSharing}><Square size={20} /> Paylaşımı Durdur</button>
              <button className="btn btn-secondary" onClick={() => setShowPreview((v) => !v)} title="Önizleme ekran kartını yorar">
                {showPreview ? <EyeOff size={20} /> : <Eye size={20} />} {showPreview ? 'Önizlemeyi Gizle' : 'Önizlemeyi Göster'}
              </button>
            </>
          )}
        </div>

        <h4 style={{ borderBottom: '1px solid var(--border-color)', paddingBottom: '0.5rem' }}>Bağlı Cihazlar ({viewers.length})</h4>
        {viewers.length === 0 ? (
          <p style={{ color: 'var(--text-muted)', fontSize: '0.9rem' }}>Bağlı cihaz yok</p>
        ) : viewers.map((v) => (
          <div key={v.clientId} className="viewer-row">
            <div>
              <strong>{v.username}</strong>
              <div style={{ color: 'var(--text-muted)', fontSize: '0.85rem' }}>
                {v.deviceType} · {v.mode === 'gamer' ? 'Oyuncu' : 'Normal'} · {describe(stats[v.clientId])}
              </div>
            </div>
            <button className="btn btn-secondary" style={{ padding: '0.5rem 0.75rem' }} onClick={() => kickViewer(v.clientId)}><UserX size={18} /> Çıkar</button>
          </div>
        ))}
      </div>
    </div>
  );
};

export default ScreenShare;
