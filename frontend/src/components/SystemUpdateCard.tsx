import { useState } from 'react'
import {
  ArrowSquareOut,
  ArrowsClockwise,
  CaretDown,
  CaretUp,
  CheckCircle,
  DeviceMobile,
  DownloadSimple,
  ShieldCheck,
  Sparkle,
} from '@phosphor-icons/react'
import { api } from '../lib/api'
import { useApp } from '../context/AppContext'
import { isSamsungInternet } from '../lib/pwaInstall'

export function SystemUpdateCard() {
  const { updateStatus, checkingUpdate, refreshUpdateStatus, toast, canInstallPWA, isStandalone, promptInstallPWA, confirmDialog } = useApp()
  const [applying, setApplying] = useState(false)
  const [restartPhase, setRestartPhase] = useState('')
  const [showPwaGuide, setShowPwaGuide] = useState(false)

  const isSamsung = isSamsungInternet()

  const handleManualCheck = async () => {
    const res = await refreshUpdateStatus(true)
    if (!res) {
      toast('检查更新失败，请确认服务器可连接 GitHub', 'error')
      return
    }
    if (res.updateAvailable) {
      toast(`发现新版本 ${res.latestVersion}`)
    } else if (res.message) {
      toast(res.message)
    } else {
      toast('已是最新版本')
    }
  }

  const handleApplyUpdate = async () => {
    if (!updateStatus?.updateAvailable) return
    const ok = await confirmDialog({
      title: `热更新至 ${updateStatus.latestVersion}？`,
      message: '将自动校验并重启服务，约需 2–3 秒。',
      confirmText: '立即更新',
    })
    if (!ok) return

    setApplying(true)
    setRestartPhase(`正在下载并校验 ${updateStatus.latestVersion}...`)
    try {
      const res = await api.applyUpdate()
      setRestartPhase(`正在重启至 ${res.targetVersion}...`)

      const deadline = Date.now() + 45_000
      const prevVersion = updateStatus.currentVersion
      let ready = false
      let sawDown = false
      await new Promise((r) => setTimeout(r, 1500))

      while (Date.now() < deadline) {
        try {
          const h = await api.health()
          if (h.status === 'ok') {
            if (h.version === res.targetVersion || (sawDown && h.version !== prevVersion)) {
              ready = true
              break
            }
          }
        } catch {
          sawDown = true
        }
        await new Promise((r) => setTimeout(r, 1200))
      }

      if (ready) {
        setRestartPhase('更新完成，正在刷新...')
        if ('serviceWorker' in navigator) {
          try {
            const regs = await navigator.serviceWorker.getRegistrations()
            const swChanged = new Promise<void>((resolve) => {
              const timer = window.setTimeout(resolve, 3500)
              const onCtrl = () => {
                window.clearTimeout(timer)
                navigator.serviceWorker.removeEventListener('controllerchange', onCtrl)
                resolve()
              }
              navigator.serviceWorker.addEventListener('controllerchange', onCtrl)
            })
            await Promise.all(regs.map((r) => r.update()))
            const hasPending = regs.some((r) => r.installing || r.waiting)
            if (hasPending) {
              await swChanged
            }
          } catch {
            // ignore
          }
        }
        window.location.reload()
      } else {
        setApplying(false)
        setRestartPhase('')
        toast('重启超时，请手动刷新检查', 'error')
      }
    } catch (err) {
      setApplying(false)
      setRestartPhase('')
      toast(err instanceof Error ? err.message : '更新失败', 'error')
    }
  }

  const hasUpdate = Boolean(updateStatus?.updateAvailable)

  return (
    <>
      <section className="card" aria-label="版本与更新">
        <div className="section-header" style={{ marginBottom: 12 }}>
          <div>
            <h2 className="section-title" style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
              <Sparkle size={18} weight="duotone" style={{ color: 'var(--primary)' }} aria-hidden="true" />
              版本与更新
            </h2>
            <div className="section-subtitle num">
              {updateStatus?.currentVersion || 'dev'}
              {updateStatus?.arch ? ` · ${updateStatus.arch}` : ''}
            </div>
          </div>

          <button
            id="check-update-btn"
            className="btn btn-secondary btn-sm"
            disabled={checkingUpdate || applying}
            onClick={handleManualCheck}
          >
            <ArrowsClockwise size={14} weight="bold" className={checkingUpdate ? 'spin' : ''} aria-hidden="true" />
            {checkingUpdate ? '检查中...' : '检查更新'}
          </button>
        </div>

        {hasUpdate && updateStatus ? (
          <div
            style={{
              padding: 14,
              borderRadius: 14,
              background: 'var(--primary-soft)',
              border: '1px solid var(--primary-border)',
              display: 'flex',
              flexDirection: 'column',
              gap: 10,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
              <div style={{ fontWeight: 700, fontSize: 14.5 }}>
                新版本 <span className="num">{updateStatus.latestVersion}</span>
              </div>
              {updateStatus.releaseUrl && (
                <a
                  href={updateStatus.releaseUrl}
                  target="_blank"
                  rel="noreferrer"
                  style={{
                    fontSize: 12.5,
                    color: 'var(--primary)',
                    textDecoration: 'none',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 4,
                    fontWeight: 600,
                  }}
                >
                  更新说明 <ArrowSquareOut size={13} weight="bold" aria-hidden="true" />
                </a>
              )}
            </div>

            {updateStatus.releaseNotes && (
              <pre
                style={{
                  margin: 0,
                  padding: '10px 12px',
                  borderRadius: 10,
                  background: 'var(--surface)',
                  border: '1px solid var(--border)',
                  fontSize: 12.5,
                  whiteSpace: 'pre-wrap',
                  wordBreak: 'break-word',
                  maxHeight: 160,
                  overflowY: 'auto',
                  fontFamily: 'inherit',
                  color: 'var(--text-secondary)',
                }}
              >
                {updateStatus.releaseNotes}
              </pre>
            )}

            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
              {!updateStatus.hotUpdateReady && (
                <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                  非容器启动环境，不支持在线热更新
                </span>
              )}
              <button
                id="apply-update-btn"
                className="btn btn-primary btn-sm"
                style={{ marginLeft: 'auto' }}
                disabled={!updateStatus.canApply || !updateStatus.hotUpdateReady || applying}
                onClick={handleApplyUpdate}
              >
                <DownloadSimple size={14} weight="bold" aria-hidden="true" /> 立即更新
              </button>
            </div>
          </div>
        ) : (
          <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 13.5, color: 'var(--text-secondary)' }}>
            <CheckCircle size={16} weight="fill" style={{ color: 'var(--income)', flexShrink: 0 }} aria-hidden="true" />
            <span>
              {updateStatus?.message ||
                (updateStatus?.latestVersion ? `已是最新正式版 (${updateStatus.latestVersion})` : '已是最新版本')}
            </span>
          </div>
        )}

        {/* Concise PWA Install Row (collapsible steps on demand) */}
        <div style={{ marginTop: 14, paddingTop: 12, borderTop: '1px solid var(--border)' }}>
          {isStandalone ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 13, color: 'var(--text-secondary)' }}>
              <ShieldCheck size={16} weight="duotone" style={{ color: 'var(--income)', flexShrink: 0 }} aria-hidden="true" />
              <span>已作为独立应用运行</span>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 13.5, fontWeight: 600 }}>
                  <DeviceMobile size={16} weight="duotone" style={{ color: 'var(--primary)' }} aria-hidden="true" />
                  <span>安装到桌面</span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  {canInstallPWA && (
                    <button id="install-pwa-btn" className="btn btn-primary btn-sm" onClick={promptInstallPWA}>
                      <DownloadSimple size={14} weight="bold" aria-hidden="true" /> 安装应用
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    aria-expanded={showPwaGuide}
                    onClick={() => setShowPwaGuide((v) => !v)}
                  >
                    {showPwaGuide ? '收起步骤' : '安装步骤'}
                    {showPwaGuide ? <CaretUp size={13} aria-hidden="true" /> : <CaretDown size={13} aria-hidden="true" />}
                  </button>
                </div>
              </div>

              {showPwaGuide && (
                <div
                  style={{
                    padding: '10px 12px',
                    borderRadius: 12,
                    background: 'var(--bg)',
                    border: '1px solid var(--border)',
                    fontSize: 12.5,
                    color: 'var(--text-secondary)',
                    lineHeight: 1.65,
                  }}
                >
                  {isSamsung ? (
                    <>
                      <div>1. 如桌面已有带地址栏的旧图标，请先删除。</div>
                      <div>2. 点击地址栏右侧安装图标或菜单「添加页面至 → 主屏幕」，选择「安装」（若仅支持书签，可用 Chrome 安装）。</div>
                    </>
                  ) : (
                    <>
                      <div>1. 点击「安装应用」，或在浏览器菜单选择「安装应用 / 添加到主屏幕」。</div>
                      <div>2. 安装后将以无地址栏独立窗口打开，支持离线记账。</div>
                    </>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </section>

      {applying && (
        <div className="modal-backdrop" style={{ alignItems: 'center', zIndex: 130 }}>
          <div className="auth-card" style={{ maxWidth: 360, textAlign: 'center', alignItems: 'center', gap: 14 }}>
            <ArrowsClockwise size={28} weight="bold" className="spin" style={{ color: 'var(--primary)' }} aria-hidden="true" />
            <div style={{ fontWeight: 700, fontSize: 16 }}>正在更新</div>
            <div style={{ fontSize: 13.5, color: 'var(--text-secondary)' }}>{restartPhase}</div>
            <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>请勿关闭页面，完成后自动刷新</div>
          </div>
        </div>
      )}
    </>
  )
}
