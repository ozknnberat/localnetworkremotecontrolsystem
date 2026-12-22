import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import basicSsl from '@vitejs/plugin-basic-ssl'

// Yalnızca geliştirme içindir. Normal kullanımda arayüzü backend sunar (kökte: npm start).
export default defineConfig({
  plugins: [react(), basicSsl()],
  server: {
    host: '0.0.0.0',
    port: 3000,
    strictPort: true,
    proxy: {
      '/socket.io': {
        target: 'https://127.0.0.1:3001',
        secure: false, // Backend'in kendinden imzalı sertifikası.
        ws: true,
        xfwd: true, // Backend gerçek istemci adresini görsün (LAN adayları ve deneme sınırı için).
      },
    },
  },
})
