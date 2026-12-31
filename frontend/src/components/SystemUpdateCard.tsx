import { useEffect, useState } from 'react'
import { ArrowDownToLine, CheckCircle2, ExternalLink, RefreshCw, ShieldCheck, Smartphone, Sparkles } from 'lucide-react'
import { api } from '../lib/api'
import { useApp } from '../context/AppContext'
import { isSamsungInternet } from '../lib/pwaInstall'

export function SystemUpdateCard() {
  const { updateStatus, checkingUpdate, refreshUpdateStatus, toast, canInstallPWA, isStandalone, promptInstallPWA, confirmDialog } = useApp()
  const [applying, setApplying] = useState(false)
  const [restartPhase, setRestartPhase] = useState('')
  const [swReady, setSwReady] = useState(false)

  useEffect(() => {
    if (!('serviceWorker' in navigator)) return
    navigator.serviceWorker
      .getRegistration()
      .then((reg) => setSwReady(Boolean(reg?.active || reg?.waiting || reg?.installing)))
      .catch(() => setSwReady(false))
  }, [])

  const isSecure = typeof window !== 'undefined' ? window.isSecureContext : false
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
      toast('当前已是最新版本')
    }
  }

  const handleApplyUpdate = async () => {
    if (!updateStatus?.updateAvailable) return
    const ok = await confirmDialog({
      title: `热更新至 ${updateStatus.latestVersion}？`,
      message: '服务端将自动下载并校验 SHA-256，期间会短暂重启约 2–3 秒。',
      confirmText: '立即更新',
    })
    if (!ok) {
      return
    }
    setApplying(true)
    setRestartPhase(`正在下载并校验 ${updateStatus.latestVersion}...`)
    try {
      const res = await api.applyUpdate()
      setRestartPhase(`正在热重启至 ${res.targetVersion}，请稍候...`)

      // Wait briefly for graceful shutdown & launcher restart, then poll /api/health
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
          // Server still restarting
          sawDown = true
        }
        await new Promise((r) => setTimeout(r, 1200))
      }

      if (ready) {
        setRestartPhase('更新完成，正在刷新 PWA 缓存...')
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
            {canInstallPWA && !isStandalone && (
              <button
                id="install-pwa-btn"
                className="btn btn-primary btn-sm"
                onClick={promptInstallPWA}
              >
                <Smartphone size={14} /> 安装独立应用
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

        {/* Standalone PWA Mode & Samsung Internet Guide */}
        <div
          style={{
            marginTop: 14,
            paddingTop: 14,
            borderTop: '1px solid var(--border)',
          }}
        >
          {isStandalone ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 13, color: 'var(--text-secondary)' }}>
              <ShieldCheck size={15} style={{ color: 'var(--income)', flexShrink: 0 }} />
              <span>当前已运行在独立应用（PWA）无地址栏模式</span>
            </div>
          ) : (
            <div
              style={{
                padding: '12px 14px',
                borderRadius: 14,
                background: 'var(--bg)',
                border: '1px solid var(--border)',
                display: 'flex',
                flexDirection: 'column',
                gap: 9,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                <div style={{ fontWeight: 600, fontSize: 13.5, display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Smartphone size={15} style={{ color: 'var(--primary)' }} />
                  桌面独立全屏应用（隐藏地址栏与导航栏）
                </div>
                {canInstallPWA && (
                  <button
                    className="btn btn-primary btn-sm"
                    onClick={promptInstallPWA}
                  >
                    <Smartphone size={13} /> 一键安装独立应用
                  </button>
                )}
              </div>

              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, fontSize: 12 }}>
                <span className="pill pill-personal">
                  {isSecure ? '✓ HTTPS 安全连接' : '✕ 需 HTTPS 域名'}
                </span>
                <span className="pill pill-personal">
                  {swReady ? '✓ 离线引擎已就绪' : '… 离线引擎加载中'}
                </span>
                <span className="pill pill-personal">
                  当前：浏览器标签页{isSamsung ? '（三星浏览器）' : ''}
                </span>
              </div>

              <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', lineHeight: 1.65 }}>
                <div>
                  <strong>三星默认浏览器隐藏地址栏步骤：</strong>
                </div>
                <div>
                  1. 若桌面已有旧的 OurTab 图标（打开会显示地址栏或带浏览器小角标），请先<strong>删除旧快捷方式</strong>（网页更新不会把旧书签自动转为独立应用）。
                </div>
                <div>
                  2. 点击上方「一键安装独立应用」，或点击三星浏览器地址栏右侧的 <strong>「↓ 安装图标」</strong> / 菜单「添加页面至 → 主屏幕」，并在弹窗中选择 <strong>「安装」</strong>。
                </div>
                <div>
                  3. 若部分国行系统下三星浏览器仅提供书签「添加」而非「安装」，可在三星浏览器 <strong>设置 → 布局和菜单</strong> 开启「隐藏状态栏 / 滚动时隐藏工具栏」，或使用 <strong>Chrome 浏览器</strong>「安装应用」获得完全无栏全屏体验。
                </div>
              </div>
            </div>
          )}
        </div>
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
