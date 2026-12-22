export const PROFILES = {
  fast: { label: 'En düşük gecikme (720p, 60 FPS)', height: 720, fps: 60, maxBitrate: 10_000_000, hint: 'motion' },
  balanced: { label: 'Dengeli (1080p, 60 FPS)', height: 1080, fps: 60, maxBitrate: 20_000_000, hint: 'motion' },
  quality: { label: 'Yüksek kalite (1440p, 60 FPS)', height: 1440, fps: 60, maxBitrate: 35_000_000, hint: 'motion' },
  text: { label: 'Metin / masaüstü (1440p, 30 FPS)', height: 1440, fps: 30, maxBitrate: 15_000_000, hint: 'detail' },
};
export const DEFAULT_PROFILE = 'balanced';

const constraintsOf = ({ height, fps }) => ({
  width: { max: Math.round((height * 21) / 9) },
  height: { max: height },
  frameRate: { ideal: fps, max: fps },
});

export const captureScreen = async (profile) => {
  const stream = await navigator.mediaDevices.getDisplayMedia({
    video: { ...constraintsOf(profile), cursor: 'always', displaySurface: 'monitor' },
    // Oyun sesi: yankı/gürültü filtreleri sesi bozar ve gecikme ekler.
    audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    systemAudio: 'include',
  });
  stream.getVideoTracks()[0].contentHint = profile.hint;
  return stream;
};

export const applyToTrack = async (track, profile) => {
  track.contentHint = profile.hint;
  await track.applyConstraints(constraintsOf(profile));
};

export const applyToSender = async (sender, profile) => {
  const params = sender.getParameters();
  if (!params.encodings?.length) return;
  params.encodings[0].maxBitrate = profile.maxBitrate;
  params.encodings[0].maxFramerate = profile.fps;
  params.degradationPreference = profile.hint === 'motion' ? 'maintain-framerate' : 'maintain-resolution';
  await sender.setParameters(params);
};

/** Donanım kodlama/çözme desteği en yaygın olan H.264'ü başa alır. */
export const preferH264 = (peer) => {
  const codecs = RTCRtpSender.getCapabilities?.('video')?.codecs;
  if (!codecs) return;
  const isH264 = (c) => c.mimeType.toLowerCase() === 'video/h264';
  const ordered = [...codecs.filter(isH264), ...codecs.filter((c) => !isH264(c))];
  peer.getTransceivers()
    .filter((t) => t.sender.track?.kind === 'video')
    .forEach((t) => t.setCodecPreferences?.(ordered));
};

/**
 * Chrome bant genişliği tahminine ~300 kbps'ten başlar; ilk saniyeler bulanık geçer.
 * Yerel ağda daha yüksekten başlatıyoruz. Ağ yetişmezse tahmin yine kendiliğinden düşer.
 */
export const withStartBitrate = ({ type, sdp }, profile) => {
  const kbps = Math.min(8000, Math.round(profile.maxBitrate / 2500));
  const [head, ...media] = sdp.split(/(?=^m=)/m);
  const tuned = media.map((section) => (section.startsWith('m=video')
    ? section.replace(/^(a=fmtp:\d+ )(?!apt=)(.*)$/gm, `$1x-google-start-bitrate=${kbps};$2`)
    : section));
  return { type, sdp: head + tuned.join('') };
};

/** İki ölçüm arasındaki farktan FPS, Mbps ve gecikme hesaplar. */
export const createStatsReader = (peer, type) => {
  let last = null;
  return async () => {
    const reports = [...(await peer.getStats()).values()];
    const rtp = reports.find((r) => r.type === type && r.kind === 'video');
    if (!rtp) return null;
    const pair = reports.find((r) => r.type === 'candidate-pair' && r.nominated && r.state === 'succeeded');
    const now = {
      time: rtp.timestamp,
      bytes: rtp.bytesSent ?? rtp.bytesReceived,
      frames: rtp.framesEncoded ?? rtp.framesDecoded,
      delay: rtp.jitterBufferDelay,
      emitted: rtp.jitterBufferEmittedCount,
    };
    const before = last;
    last = now;
    if (!before || now.time <= before.time) return null;
    const seconds = (now.time - before.time) / 1000;
    const emitted = now.emitted - before.emitted;
    return {
      fps: Math.round((now.frames - before.frames) / seconds),
      mbps: ((now.bytes - before.bytes) * 8) / seconds / 1e6,
      height: rtp.frameHeight,
      limit: rtp.qualityLimitationReason,
      bufferMs: emitted > 0 ? ((now.delay - before.delay) / emitted) * 1000 : null,
      rttMs: pair?.currentRoundTripTime !== undefined ? pair.currentRoundTripTime * 1000 : null,
    };
  };
};
