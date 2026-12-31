import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { api, ApiError, NetworkOfflineError, setUnauthorizedHandler } from '../lib/api'
import type { AuthStatus, User } from '../types'

interface AuthContextValue {
  loading: boolean
  offlineColdStart: boolean
  status: AuthStatus | null
  user: User | null
  partner: User | null
  inviteCode: string
  refreshMe: () => Promise<void>
  logout: () => Promise<void>
  setInviteCode: (code: string) => void
}

const AuthContext = createContext<AuthContextValue | null>(null)

async function clearRuntimeCaches() {
  try {
    localStorage.removeItem('ourtab_categories_cache')
  } catch {
    // ignore
  }
  if (typeof caches !== 'undefined') {
    try {
      await Promise.all([
        caches.delete('ourtab-api-cache'),
        caches.delete('ourtab-uploads-cache'),
      ])
    } catch {
      // ignore
    }
  }
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [loading, setLoading] = useState(true)
  const [offlineColdStart, setOfflineColdStart] = useState(false)
  const [status, setStatus] = useState<AuthStatus | null>(null)
  const [user, setUser] = useState<User | null>(null)
  const [partner, setPartner] = useState<User | null>(null)
  const [inviteCode, setInviteCode] = useState('')

  const refreshMe = useCallback(async () => {
    try {
      const st = await api.authStatus()
      setStatus(st)
      setOfflineColdStart(false)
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
    } catch (err) {
      // Offline cold-start when authStatus was never loaded: avoid misrendering first-time setup
      if (err instanceof NetworkOfflineError) {
        setOfflineColdStart(true)
      }
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    refreshMe()
  }, [refreshMe])

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setUser(null)
      setPartner(null)
      setInviteCode('')
    })
    return () => setUnauthorizedHandler(null)
  }, [])

  const logout = useCallback(async () => {
    try {
      await api.logout()
    } catch {
      // ignore
    }
    await clearRuntimeCaches()
    setUser(null)
    setPartner(null)
    setInviteCode('')
  }, [])

  const value = useMemo(
    () => ({ loading, offlineColdStart, status, user, partner, inviteCode, refreshMe, logout, setInviteCode }),
    [loading, offlineColdStart, status, user, partner, inviteCode, refreshMe, logout],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider')
  return ctx
}
