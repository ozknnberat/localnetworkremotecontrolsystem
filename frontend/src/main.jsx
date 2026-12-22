import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App.jsx'
import './index.css'
import { SocketProvider } from './context/SocketContext.jsx'
import { captureInvite } from './lib/credentials.js'

// Davet kodunu URL'den al; hostId'yi geçiş için sakla, kodu adres çubuğundan sil.
const invite = captureInvite()
if (invite) {
  const url = new URL(window.location.href)
  url.hash = ''
  url.searchParams.set('host', invite.hostId)
  window.history.replaceState({ invitedHost: invite.hostId }, '', url.pathname + url.search)
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <SocketProvider>
      <App />
    </SocketProvider>
  </StrictMode>,
)
