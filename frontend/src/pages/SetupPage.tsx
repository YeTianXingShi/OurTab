import React, { useState } from 'react'
import { HeartHandshake, KeyRound, LogIn, RefreshCw, UserPlus, WifiOff } from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import { useApp } from '../context/AppContext'
import { api } from '../lib/api'
import { AVATAR_OPTIONS } from '../lib/icons'

export function SetupPage() {
  const { status, offlineColdStart, refreshMe } = useAuth()
  const { toast } = useApp()

  const isFirstSetup = Boolean(status && !status.initialized)
  const canJoin = Boolean(status?.initialized && status?.registrationOpen)

  const [mode, setMode] = useState<'login' | 'join'>('login')
  const [username, setUsername] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [password, setPassword] = useState('')
  const [inviteCode, setInviteCode] = useState('')
  const [avatar, setAvatar] = useState(isFirstSetup ? '🍑' : '🥑')
  const [busy, setBusy] = useState(false)

  if (!status && offlineColdStart) {
    return (
      <div className="auth-page">
        <div className="auth-card" style={{ textAlign: 'center', alignItems: 'center', gap: 14 }}>
          <WifiOff size={32} style={{ color: 'var(--primary)' }} />
          <div>
            <h1 style={{ margin: 0, fontSize: 19, fontWeight: 700 }}>暂时无法连接到服务器</h1>
            <p style={{ margin: '6px 0 0', fontSize: 13.5, color: 'var(--text-secondary)' }}>
              当前处于离线状态或服务正在重启，请检查网络后重试。
            </p>
          </div>
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy}
            onClick={async () => {
              setBusy(true)
              try {
                await refreshMe()
              } finally {
                setBusy(false)
              }
            }}
          >
            <RefreshCw size={15} className={busy ? 'spin' : ''} /> {busy ? '连接中...' : '重新连接'}
          </button>
        </div>
      </div>
    )
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    try {
      if (isFirstSetup) {
        await api.setup({
          username: username.trim(),
          displayName: displayName.trim() || username.trim(),
          password,
          avatar,
        })
        toast('欢迎来到 OurTab！已为另一半生成配对邀请码')
        await refreshMe()
      } else if (mode === 'join' && canJoin) {
        await api.join({
          inviteCode: inviteCode.trim(),
          username: username.trim(),
          displayName: displayName.trim() || username.trim(),
          password,
          avatar,
        })
        toast('配对成功！开始一起记录生活吧')
        await refreshMe()
      } else {
        await api.login({
          username: username.trim(),
          password,
        })
        toast('欢迎回来')
        await refreshMe()
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : '操作失败', 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="auth-page">
      <div className="auth-card">
        <div style={{ textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10 }}>
          <img src="/favicon.svg" alt="OurTab" style={{ width: 58, height: 58, borderRadius: 18 }} />
          <div>
            <h1 style={{ margin: 0, fontSize: 22, fontWeight: 800, letterSpacing: '-0.02em' }}>
              {isFirstSetup ? '初始化 OurTab' : mode === 'join' ? '使用配对码加入' : '登录 OurTab'}
            </h1>
            <p style={{ margin: '4px 0 0', fontSize: 13.5, color: 'var(--text-secondary)' }}>
              {isFirstSetup
                ? '创建第一位成员账号，完成后将自动生成一次性配对邀请码'
                : mode === 'join'
                  ? '输入另一半发给你的配对邀请码，开启双人账本'
                  : '温暖简约的情侣双人记账与预算管理'}
            </p>
          </div>
        </div>

        {!isFirstSetup && canJoin && (
          <div className="segmented" style={{ width: '100%', justifyContent: 'center' }}>
            <button
              type="button"
              id="auth-tab-login"
              className={`segmented-btn ${mode === 'login' ? 'active' : ''}`}
              style={{ flex: 1, justifyContent: 'center' }}
              onClick={() => setMode('login')}
            >
              <LogIn size={14} /> 已有账号登录
            </button>
            <button
              type="button"
              id="auth-tab-join"
              className={`segmented-btn ${mode === 'join' ? 'active' : ''}`}
              style={{ flex: 1, justifyContent: 'center' }}
              onClick={() => setMode('join')}
            >
              <HeartHandshake size={14} /> 伴侣配对加入
            </button>
          </div>
        )}

        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {!isFirstSetup && mode === 'join' && canJoin && (
            <div className="field">
              <label className="field-label" htmlFor="auth-invite">
                配对邀请码
              </label>
              <input
                id="auth-invite"
                className="input"
                type="text"
                placeholder="例如 ABCD-EFGH"
                value={inviteCode}
                onChange={(e) => setInviteCode(e.target.value.toUpperCase())}
                required
              />
            </div>
          )}

          <div className="field">
            <label className="field-label" htmlFor="auth-username">
              登录用户名
            </label>
            <input
              id="auth-username"
              className="input"
              type="text"
              autoComplete="username"
              placeholder="英文或数字，如 xiaotao"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              required
            />
          </div>

          {(isFirstSetup || mode === 'join') && (
            <>
              <div className="field">
                <label className="field-label" htmlFor="auth-displayname">
                  展示昵称
                </label>
                <input
                  id="auth-displayname"
                  className="input"
                  type="text"
                  placeholder="给对方看的称呼，如 小桃"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                />
              </div>

              <div className="field">
                <span className="field-label">选一个可爱头像</span>
                <div className="emoji-picker">
                  {AVATAR_OPTIONS.map((em) => (
                    <button
                      key={em}
                      type="button"
                      className={`emoji-opt ${avatar === em ? 'selected' : ''}`}
                      onClick={() => setAvatar(em)}
                    >
                      {em}
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}

          <div className="field">
            <label className="field-label" htmlFor="auth-password">
              密码
            </label>
            <input
              id="auth-password"
              className="input"
              type="password"
              autoComplete={isFirstSetup || mode === 'join' ? 'new-password' : 'current-password'}
              placeholder="至少 6 位"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              minLength={6}
            />
          </div>

          <button id="auth-submit-btn" type="submit" className="btn btn-primary btn-block" disabled={busy}>
            {isFirstSetup ? (
              <>
                <UserPlus size={16} /> {busy ? '初始化中...' : '创建首位成员'}
              </>
            ) : mode === 'join' ? (
              <>
                <KeyRound size={16} /> {busy ? '配对加入中...' : '确认加入'}
              </>
            ) : (
              <>
                <LogIn size={16} /> {busy ? '登录中...' : '登录'}
              </>
            )}
          </button>
        </form>

        {!isFirstSetup && !canJoin && (
          <div style={{ textAlign: 'center', fontSize: 12, color: 'var(--text-muted)' }}>
            两位成员已全部注册完成，新用户注册入口已自动关闭
          </div>
        )}
      </div>
    </div>
  )
}
