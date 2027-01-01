import React, { useState } from 'react'
import {
  ArrowsClockwise,
  Eye,
  EyeSlash,
  Handshake,
  Key,
  SignIn,
  UserPlus,
  WifiSlash,
} from '@phosphor-icons/react'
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
  const [showPassword, setShowPassword] = useState(false)
  const [inviteCode, setInviteCode] = useState('')
  const [avatar, setAvatar] = useState(isFirstSetup ? '🍑' : '🥑')
  const [busy, setBusy] = useState(false)

  if (!status && offlineColdStart) {
    return (
      <div className="auth-page">
        <div className="auth-card" style={{ textAlign: 'center', alignItems: 'center', gap: 14 }}>
          <WifiSlash size={32} weight="duotone" style={{ color: 'var(--primary)' }} aria-hidden="true" />
          <div>
            <h1 style={{ margin: 0, fontSize: 19, fontWeight: 700 }}>无法连接服务器</h1>
            <p style={{ margin: '6px 0 0', fontSize: 13.5, color: 'var(--text-secondary)' }}>
              当前离线或服务正在重启，请检查网络后重试。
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
            <ArrowsClockwise size={15} weight="bold" className={busy ? 'spin' : ''} aria-hidden="true" /> {busy ? '连接中...' : '重新连接'}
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
        toast('初始化完成，已生成伴侣配对码')
        await refreshMe()
      } else if (mode === 'join' && canJoin) {
        await api.join({
          inviteCode: inviteCode.trim(),
          username: username.trim(),
          displayName: displayName.trim() || username.trim(),
          password,
          avatar,
        })
        toast('配对成功')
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
              {isFirstSetup ? '初始化 OurTab' : mode === 'join' ? '伴侣配对加入' : '登录 OurTab'}
            </h1>
            {(isFirstSetup || mode === 'join') && (
              <p style={{ margin: '4px 0 0', fontSize: 13.5, color: 'var(--text-secondary)' }}>
                {isFirstSetup ? '创建首位账号后将生成一次性配对码' : '输入伴侣分享的一次性配对码'}
              </p>
            )}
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
              <SignIn size={14} weight="bold" aria-hidden="true" /> 登录
            </button>
            <button
              type="button"
              id="auth-tab-join"
              className={`segmented-btn ${mode === 'join' ? 'active' : ''}`}
              style={{ flex: 1, justifyContent: 'center' }}
              onClick={() => setMode('join')}
            >
              <Handshake size={14} weight="bold" aria-hidden="true" /> 配对加入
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
                className="input num"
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
              用户名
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
                  昵称
                </label>
                <input
                  id="auth-displayname"
                  className="input"
                  type="text"
                  placeholder="如 小桃"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                />
              </div>

              <div className="field">
                <span className="field-label">头像</span>
                <div className="emoji-picker">
                  {AVATAR_OPTIONS.map((em) => (
                    <button
                      key={em}
                      type="button"
                      aria-label={`选择头像 ${em}`}
                      aria-pressed={avatar === em}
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
            <div className="password-input-wrap">
              <input
                id="auth-password"
                className="input"
                type={showPassword ? 'text' : 'password'}
                autoComplete={isFirstSetup || mode === 'join' ? 'new-password' : 'current-password'}
                placeholder="至少 6 位"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                minLength={6}
              />
              <button
                type="button"
                className="password-toggle-btn"
                aria-label={showPassword ? '隐藏密码' : '显示密码'}
                onClick={() => setShowPassword((v) => !v)}
              >
                {showPassword ? <EyeSlash size={17} aria-hidden="true" /> : <Eye size={17} aria-hidden="true" />}
              </button>
            </div>
          </div>

          <button id="auth-submit-btn" type="submit" className="btn btn-primary btn-block" disabled={busy}>
            {isFirstSetup ? (
              <>
                <UserPlus size={16} weight="bold" aria-hidden="true" /> {busy ? '初始化中...' : '创建首位成员'}
              </>
            ) : mode === 'join' ? (
              <>
                <Key size={16} weight="bold" aria-hidden="true" /> {busy ? '加入中...' : '确认加入'}
              </>
            ) : (
              <>
                <SignIn size={16} weight="bold" aria-hidden="true" /> {busy ? '登录中...' : '登录'}
              </>
            )}
          </button>
        </form>
      </div>
    </div>
  )
}
