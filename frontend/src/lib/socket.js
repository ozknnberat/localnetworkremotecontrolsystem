import { createContext, useContext } from 'react';
import { io } from 'socket.io-client';

// Önce WebSocket (en düşük gecikme). Kendinden imzalı sertifikada WebSocket'i reddeden
// tarayıcılar (ör. bazı iOS sürümleri) otomatik olarak polling'e düşer.
export const socket = io({ transports: ['websocket', 'polling'], tryAllTransports: true });

export const SocketContext = createContext(null);
export const useSocket = () => useContext(SocketContext);

/** Onaylı istek: sunucu yanıt vermezse askıda kalmak yerine hata döner. */
export const request = async (event, data) => {
  try {
    return await socket.timeout(8000).emitWithAck(event, data);
  } catch {
    return { ok: false, error: 'timeout' };
  }
};
