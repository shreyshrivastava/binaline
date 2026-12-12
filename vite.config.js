import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// The browser calls /ollama on our own server, which forwards to the Ollama container (no CORS, no keys).
const OLLAMA_URL = process.env.OLLAMA_URL
const TTS_URL = process.env.TTS_URL // Kokoro voice service; without it the browser voice is used
const proxy = {
  '/api': { target: process.env.API_URL || 'http://localhost:3031', changeOrigin: true }, // queue server (server/index.mjs)
  ...(OLLAMA_URL && { '/ollama': { target: OLLAMA_URL, changeOrigin: true, rewrite: (p) => p.replace(/^\/ollama/, '') } }),
  ...(TTS_URL && { '/tts': { target: TTS_URL, changeOrigin: true }, '/stt': { target: TTS_URL, changeOrigin: true } }), // voice service also does speech-to-text
}

export default defineConfig({
  plugins: [react()],
  define: {
    __OLLAMA__: JSON.stringify(!!OLLAMA_URL),
    __OLLAMA_MODEL__: JSON.stringify(process.env.OLLAMA_MODEL || 'gemma3:4b'),
    __TTS__: JSON.stringify(!!TTS_URL),
  },
  server: { proxy },
  preview: { proxy },
})
