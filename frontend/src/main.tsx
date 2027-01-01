import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { registerSW } from 'virtual:pwa-register'
import { initPWAInstallCapture } from './lib/pwaInstall'
import '@fontsource-variable/dm-sans'
import './index.css'
import App from './App'

// Capture beforeinstallprompt before React mounts so 1-tap PWA install is never missed
initPWAInstallCapture()

// Register Workbox PWA service worker for offline shell & API caching
registerSW({ immediate: true })

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
