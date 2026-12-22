// Eşleştirme kodu ve erişim jetonu yalnızca bu sekmede tutulur.
const read = (name) => { try { return sessionStorage.getItem(name); } catch { return null; } };
const write = (name, value) => {
  try { if (value) sessionStorage.setItem(name, value); else sessionStorage.removeItem(name); } catch { /* gizli sekme */ }
};

export const inviteCode = {
  get: (hostId) => read(`rc_code_${hostId}`),
  set: (hostId, code) => write(`rc_code_${hostId}`, code),
};
export const accessToken = {
  get: (hostId) => read(`rc_token_${hostId}`),
  set: (hostId, token) => write(`rc_token_${hostId}`, token),
};

/** Ekran sekmesinin host PIN'i (yenilemede tekrar sorulmasın). */
export const sharePin = {
  get: (hostId) => read(`rc_pin_${hostId}`),
  set: (hostId, pin) => write(`rc_pin_${hostId}`, pin),
};

/** Davet linkindeki kodu alır ve adres çubuğundan siler (geçmişte/görüntüde kalmasın). */
export const captureInvite = () => {
  const hostId = new URLSearchParams(window.location.search).get('host');
  const code = new URLSearchParams(window.location.hash.slice(1)).get('c');
  if (hostId && code) {
    inviteCode.set(hostId, code);
    return { hostId, code };
  }
  return null;
};
