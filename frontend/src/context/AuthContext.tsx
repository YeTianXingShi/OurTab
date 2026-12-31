import React, { createContext, useCallback, useContext, useEffect, useState } from 'react'
import { api, ApiError } from '../lib/api'
import type { AuthStatus, User } from '../types'

interface AuthContextValue {
  loading: boolean
  status: AuthStatus | null
  user: User | null
  partner: User | null
  inviteCode: string
  refreshMe: () => Promise<void>
  logout: () => Promise<void>
  setInviteCode: (code: string) => void
}

const AuthContext = createContext<AuthContextValue | null>(null)

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [loading, setLoading] = useState(true)
  const [status, setStatus] = useState<AuthStatus | null>(null)
  const [user, setUser] = useState<User | null>(null)
  const [partner, setPartner] = useState<User | null>(null)
  const [inviteCode, setInviteCode] = useState('')

  const refreshMe = useCallback(async () => {
    try {
      const st = await api.authStatus()
      setStatus(st)
      if (!st.initialized) {
        setUser(null)
        setPartner(null)
        return
      }
      try {
        const res = await api.me()
        setUser(res.user)
        setPartner(res.partner)
        setInviteCode(res.inviteCode || '')
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          setUser(null)
          setPartner(null)
        }
      }
    } catch {
      // Offline with cached session: keep current state if any
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    refreshMe()
  }, [refreshMe])

  const logout = useCallback(async () => {
    try {
      await api.logout()
    } catch {
      // ignore
    }
    setUser(null)
    setPartner(null)
    setInviteCode('')
  }, [])

  return (
    <AuthContext.Provider
      value={{ loading, status, user, partner, inviteCode, refreshMe, logout, setInviteCode }}
    >
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider')
  return ctx
}
