import { useState } from 'react'
import { ArrowDownToLine, CheckCircle2, ExternalLink, RefreshCw, Smartphone, Sparkles } from 'lucide-react'
import { api } from '../lib/api'
import { useApp } from '../context/AppContext'

export function SystemUpdateCard() {
  const { updateStatus, checkingUpdate, refreshUpdateStatus, toast, canInstallPWA, promptInstallPWA } = useApp()
  const [applying, setApplying] = useState(false)
  const [restartPhase, setRestartPhase] = useState('')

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
      toast('当前已是最新版本')
    }
  }

  const handleApplyUpdate = async () => {
    if (!updateStatus?.updateAvailable) return
    if (!window.confirm(`确定热更新至 ${updateStatus.latestVersion} 吗？服务将短暂重启约 2-3 秒。`)) {
      return
    }
    setApplying(true)
    setRestartPhase(`正在下载并校验 ${updateStatus.latestVersion}...`)
    try {
      const res = await api.applyUpdate()
      setRestartPhase(`正在热重启至 ${res.targetVersion}，请稍候...`)

      // Wait briefly for graceful shutdown & launcher restart, then poll /api/health
      const deadline = Date.now() + 45_000
      let ready = false
      await new Promise((r) => setTimeout(r, 1500))

      while (Date.now() < deadline) {
        try {
          const h = await api.health()
          if (h.status === 'ok') {
            ready = true
            break
          }
        } catch {
          // Server still restarting
        }
        await new Promise((r) => setTimeout(r, 1200))
      }

      if (ready) {
        setRestartPhase('更新完成，正在刷新页面...')
        // Prompt PWA service worker to pick up the new embedded assets
        if ('serviceWorker' in navigator) {
          try {
            const regs = await navigator.serviceWorker.getRegistrations()
            await Promise.all(regs.map((r) => r.update()))
          } catch {
            // ignore
          }
        }
        window.location.reload()
      } else {
        setApplying(false)
        setRestartPhase('')
        toast('服务重启超时，请手动刷新页面检查状态', 'error')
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
        <div className="section-header">
          <div>
            <h2 className="section-title" style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
              <Sparkles size={17} style={{ color: 'var(--primary)' }} />
              版本与更新
            </h2>
            <div className="section-subtitle">
              当前版本 <strong className="num">{updateStatus?.currentVersion || 'dev'}</strong>
              {updateStatus?.arch ? ` · ${updateStatus.arch}` : ''}
              {updateStatus?.currentCommit && updateStatus.currentCommit !== 'none'
                ? ` · ${updateStatus.currentCommit.slice(0, 7)}`
                : ''}
            </div>
          </div>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {canInstallPWA && (
              <button
                id="install-pwa-btn"
                className="btn btn-primary btn-sm"
                onClick={promptInstallPWA}
              >
                <Smartphone size={14} /> 安装到主屏幕
              </button>
            )}
            <button
              id="check-update-btn"
              className="btn btn-secondary btn-sm"
              disabled={checkingUpdate || applying}
              onClick={handleManualCheck}
            >
              <RefreshCw size={14} className={checkingUpdate ? 'spin' : ''} />
              {checkingUpdate ? '检查中...' : '检查更新'}
            </button>
          </div>
        </div>

        {hasUpdate && updateStatus ? (
          <div
            style={{
              padding: 14,
              borderRadius: 14,
              background: 'var(--primary-soft)',
              border: '1px solid var(--border-strong)',
              display: 'flex',
              flexDirection: 'column',
              gap: 10,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
              <div style={{ fontWeight: 700, fontSize: 14.5 }}>
                发现新版本 <span className="num">{updateStatus.latestVersion}</span>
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
                  查看 Release <ExternalLink size={12} />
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
                  maxHeight: 180,
                  overflowY: 'auto',
                  fontFamily: 'inherit',
                  color: 'var(--text-secondary)',
                }}
              >
                {updateStatus.releaseNotes}
              </pre>
            )}

            {updateStatus.message && (
              <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>{updateStatus.message}</div>
            )}

            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
              <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                {updateStatus.hotUpdateReady
                  ? '支持 SHA-256 校验与启动失败自动回滚'
                  : '当前非容器启动器环境，仅支持查看更新说明'}
              </span>
              <button
                id="apply-update-btn"
                className="btn btn-primary btn-sm"
                disabled={!updateStatus.canApply || !updateStatus.hotUpdateReady || applying}
                onClick={handleApplyUpdate}
              >
                <ArrowDownToLine size={14} /> 立即更新
              </button>
            </div>
          </div>
        ) : (
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13.5, color: 'var(--text-secondary)' }}>
            <CheckCircle2 size={16} style={{ color: 'var(--income)', flexShrink: 0 }} />
            <span>
              {updateStatus?.message ||
                (updateStatus?.latestVersion
                  ? `已是最新正式版（${updateStatus.latestVersion}）`
                  : '自动每 6 小时检测 GitHub Releases 新版本')}
            </span>
          </div>
        )}
      </section>

      {applying && (
        <div className="modal-backdrop" style={{ alignItems: 'center', zIndex: 130 }}>
          <div className="auth-card" style={{ maxWidth: 360, textAlign: 'center', alignItems: 'center', gap: 14 }}>
            <RefreshCw size={28} className="spin" style={{ color: 'var(--primary)' }} />
            <div style={{ fontWeight: 700, fontSize: 16 }}>正在执行热更新</div>
            <div style={{ fontSize: 13.5, color: 'var(--text-secondary)' }}>{restartPhase}</div>
            <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>请勿关闭页面，重启完成后将自动刷新</div>
          </div>
        </div>
      )}
    </>
  )
}
