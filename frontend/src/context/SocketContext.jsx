import { useEffect, useMemo, useState } from 'react';
import { socket, SocketContext } from '../lib/socket';

export const SocketProvider = ({ children }) => {
  const [connected, setConnected] = useState(socket.connected);
  const [hosts, setHosts] = useState([]);

  useEffect(() => {
    const onConnect = () => setConnected(true);
    const onDisconnect = () => setConnected(false);
    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);
    socket.on('hosts_update', setHosts);
    return () => {
      socket.off('connect', onConnect);
      socket.off('disconnect', onDisconnect);
      socket.off('hosts_update', setHosts);
    };
  }, []);

  const value = useMemo(() => ({ connected, hosts }), [connected, hosts]);

  return (
    <SocketContext.Provider value={value}>
      {!connected && <div className="offline-bar">Sunucuya bağlanılıyor...</div>}
      {children}
    </SocketContext.Provider>
  );
};
