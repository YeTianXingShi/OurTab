import { X } from '@phosphor-icons/react'
import { useApp } from '../context/AppContext'
import { useEscapeKey } from './CustomPickers'

export function ImageLightbox() {
  const { lightboxUrl, setLightboxUrl } = useApp()

  useEscapeKey(Boolean(lightboxUrl), () => setLightboxUrl(null))

  if (!lightboxUrl) return null

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="照片大图预览"
      style={{ alignItems: 'center', zIndex: 112, padding: 20 }}
      onClick={() => setLightboxUrl(null)}
    >
      <div style={{ position: 'relative', maxWidth: '92vw', maxHeight: '88dvh' }} onClick={(e) => e.stopPropagation()}>
        <button
          aria-label="关闭大图"
          onClick={() => setLightboxUrl(null)}
          style={{
            position: 'absolute',
            top: -14,
            right: -14,
            width: 40,
            height: 40,
            borderRadius: '50%',
            background: 'var(--surface)',
            color: 'var(--text)',
            border: '1px solid var(--border-strong)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            boxShadow: 'var(--shadow-md)',
          }}
        >
          <X size={18} weight="bold" aria-hidden="true" />
        </button>
        <img
          src={lightboxUrl}
          alt="账单照片大图"
          style={{
            maxWidth: '92vw',
            maxHeight: '84dvh',
            borderRadius: 16,
            display: 'block',
            boxShadow: 'var(--shadow-lg)',
          }}
        />
      </div>
    </div>
  )
}
