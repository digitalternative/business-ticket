import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// /api est proxifié vers le BFF (pas de CORS en dev).
export default defineConfig({
  plugins: [react()],
  // bff/ (portal.js, service.js) est aussi embarqué dans l'app Android : autoriser l'accès au dossier parent.
  server: { proxy: { '/api': process.env.BFF_URL || 'http://localhost:8787' }, fs: { allow: ['..'] } },
})
