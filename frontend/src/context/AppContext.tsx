import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { api, NetworkOfflineError } from '../lib/api'
import {
  enqueueOfflineTransaction,
  listOfflineTransactions,
  type QueuedTransaction,
  removeOfflineTransaction,
} from '../lib/offlineQueue'
import type { Category, NavTab, Transaction, UpdateStatus, ViewScope } from '../types'
import { installGlobalErrorHandlers, reportClientError } from '../lib/errorReporter'
import {
  clearDeferredInstallPrompt,
  getDeferredInstallPrompt,
  isStandalonePWA,
  subscribeInstallPrompt,
  type BeforeInstallPromptEvent,
} from '../lib/pwaInstall'
import { getChengduSunInfo, type ChengduSunInfo } from '../lib/sunTimes'
import { ConfirmModal, type ConfirmOptions } from '../components/CustomPickers'
import { useAuth } from './AuthContext'

export type ThemeMode = 'auto' | 'light' | 'dark'

interface ToastMessage {
  id: number
  text: string
  kind: 'info' | 'error'
}

interface AppContextValue {
  tab: NavTab
  setTab: (t: NavTab) => void
  viewScope: ViewScope
  setViewScope: (v: ViewScope) => void
  categories: Category[]
  refreshCategories: () => Promise<void>
  theme: ThemeMode
  resolvedTheme: 'light' | 'dark'
  sunInfo: ChengduSunInfo
  setTheme: (t: ThemeMode) => void
  isOnline: boolean
  pendingOffline: QueuedTransaction[]
  syncingOffline: boolean
  syncOfflineQueue: () => Promise<void>
  queueOfflineTx: (tx: QueuedTransaction) => Promise<void>
  dataVersion: number
  bumpDataVersion: () => void
  toast: (text: string, kind?: 'info' | 'error') => void
  openCreateSheet: (defaultDate?: string) => void
  openEditSheet: (tx: Transaction) => void
  sheetOpen: boolean
  sheetDefaultDate: string | undefined
  editingTx: Transaction | null
  closeSheet: () => void
  lightboxUrl: string | null
  setLightboxUrl: (url: string | null) => void
  updateStatus: UpdateStatus | null
  checkingUpdate: boolean
  refreshUpdateStatus: (force?: boolean) => Promise<UpdateStatus | null>
  canInstallPWA: boolean
  isStandalone: boolean
  promptInstallPWA: () => Promise<void>
  confirmDialog: (options: ConfirmOptions) => Promise<boolean>
}

const AppContext = createContext<AppContextValue | null>(null)

export function AppProvider({ children }: { children: React.ReactNode }) {
  const { user, partner } = useAuth()
  const [tab, setTabState] = useState<NavTab>('home')
  const setTab = useCallback((next: NavTab) => {
    setTabState(next)
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior })
  }, [])
  const [viewScope, setViewScope] = useState<ViewScope>('mine')
  const [categories, setCategories] = useState<Category[]>([])
  const [theme, setThemeState] = useState<ThemeMode>(() => {
    const saved = localStorage.getItem('ourtab_theme')
    if (saved === 'light' || saved === 'dark' || saved === 'auto') return saved
    return 'auto'
  })
  const [sunInfo, setSunInfo] = useState<ChengduSunInfo>(() => getChengduSunInfo())
  const [installPromptEvent, setInstallPromptEvent] = useState<BeforeInstallPromptEvent | null>(() =>
    getDeferredInstallPrompt(),
  )
  const [isStandalone, setIsStandalone] = useState<boolean>(() => isStandalonePWA())
  const [isOnline, setIsOnline] = useState(() => (typeof navigator !== 'undefined' ? navigator.onLine : true))
  const [pendingOffline, setPendingOffline] = useState<QueuedTransaction[]>([])
  const [syncingOffline, setSyncingOffline] = useState(false)
  const [dataVersion, setDataVersion] = useState(0)
  const [toasts, setToasts] = useState<ToastMessage[]>([])
  const [sheetOpen, setSheetOpen] = useState(false)
  const [sheetDefaultDate, setSheetDefaultDate] = useState<string | undefined>(undefined)
  const [editingTx, setEditingTx] = useState<Transaction | null>(null)
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null)
  const toastIdRef = useRef(1)
  const syncingRef = useRef(false)

  const toast = useCallback((text: string, kind: 'info' | 'error' = 'info') => {
    const id = toastIdRef.current++
    setToasts((prev) => [...prev, { id, text, kind }])
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((item) => item.id !== id))
    }, 2800)
  }, [])

  const bumpDataVersion = useCallback(() => {
    setDataVersion((v) => v + 1)
  }, [])

  const setTheme = useCallback((t: ThemeMode) => {
    setThemeState(t)
    localStorage.setItem('ourtab_theme', t)
    setSunInfo(getChengduSunInfo())
  }, [])

  const resolvedTheme: 'light' | 'dark' =
    theme === 'auto' ? (sunInfo.isDaytime ? 'light' : 'dark') : theme

  // Re-evaluate Chengdu sunrise/sunset every minute and whenever returning to foreground
  useEffect(() => {
    const updateSun = () => setSunInfo(getChengduSunInfo())
    updateSun()
    const timer = window.setInterval(updateSun, 60_000)
    const onVisibility = () => {
      if (document.visibilityState === 'visible') updateSun()
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [])

  // Apply resolved theme deterministically across all browsers (including Samsung Internet)
  useEffect(() => {
    const root = document.documentElement
    root.setAttribute('data-theme', resolvedTheme)
    root.style.colorScheme = resolvedTheme
    const meta = document.getElementById('theme-color-meta') as HTMLMetaElement | null
    if (meta) {
      meta.content = resolvedTheme === 'dark' ? '#12101B' : '#F8F6FC'
    }
  }, [resolvedTheme])

  // Subscribe to early-captured beforeinstallprompt & display-mode changes
  useEffect(() => {
    const unsub = subscribeInstallPrompt((ev) => setInstallPromptEvent(ev))
    const mql = window.matchMedia?.('(display-mode: standalone)')
    const onModeChange = () => setIsStandalone(isStandalonePWA())
    mql?.addEventListener?.('change', onModeChange)
    return () => {
      unsub()
      mql?.removeEventListener?.('change', onModeChange)
    }
  }, [])

  const promptInstallPWA = useCallback(async () => {
    if (!installPromptEvent) return
    await installPromptEvent.prompt()
    const choice = await installPromptEvent.userChoice
    if (choice.outcome === 'accepted') {
      clearDeferredInstallPrompt()
      toast('已开始安装 OurTab 独立应用到主屏幕')
    }
  }, [installPromptEvent, toast])

  // If partner hasn't joined yet, prevent stuck partner scope
  useEffect(() => {
    if (!partner && viewScope === 'partner') {
      setViewScope('mine')
    }
  }, [partner, viewScope])

  const refreshCategories = useCallback(async () => {
    if (!user) return
    try {
      const res = await api.listCategories()
      setCategories(res.categories)
      localStorage.setItem('ourtab_categories_cache', JSON.stringify(res.categories))
    } catch {
      const cached = localStorage.getItem('ourtab_categories_cache')
      if (cached) {
        try {
          setCategories(JSON.parse(cached))
        } catch {
          // ignore
        }
      }
    }
  }, [user])

  useEffect(() => {
    refreshCategories()
  }, [refreshCategories])

  const reloadOfflineQueue = useCallback(async () => {
    try {
      const list = await listOfflineTransactions()
      setPendingOffline(list)
    } catch {
      // ignore
    }
  }, [])

  const syncOfflineQueue = useCallback(async () => {
    if (!user || syncingRef.current) return
    const items = await listOfflineTransactions()
    if (items.length === 0) {
      setPendingOffline([])
      return
    }
    syncingRef.current = true
    setSyncingOffline(true)
    let syncedCount = 0
    try {
      for (const item of items) {
        if (item.userId !== user.id) continue
        try {
          let imagePath = ''
          if (item.imageBlob) {
            const up = await api.uploadImage(item.imageBlob)
            imagePath = up.filename
          }
          await api.createTransaction({
            clientId: item.clientId,
            type: item.type,
            amountCents: item.amountCents,
            categoryId: item.categoryId,
            scope: item.scope,
            occurredOn: item.occurredOn,
            note: item.note,
            imagePath,
          })
          await removeOfflineTransaction(item.clientId)
          syncedCount++
        } catch (err) {
          if (err instanceof NetworkOfflineError) {
            break
          }
          reportClientError('pwa_sync', err, 'syncOfflineQueue')
        }
      }
    } finally {
      syncingRef.current = false
      setSyncingOffline(false)
      await reloadOfflineQueue()
      if (syncedCount > 0) {
        bumpDataVersion()
        toast(`已自动同步 ${syncedCount} 笔离线账单`)
      }
    }
  }, [user, reloadOfflineQueue, bumpDataVersion, toast])

  const [updateStatus, setUpdateStatus] = useState<UpdateStatus | null>(null)
  const [checkingUpdate, setCheckingUpdate] = useState(false)

  const refreshUpdateStatus = useCallback(
    async (force = false): Promise<UpdateStatus | null> => {
      if (!user) return null
      setCheckingUpdate(true)
      try {
        const res = await api.checkUpdate(force)
        setUpdateStatus(res)
        return res
      } catch {
        return null
      } finally {
        setCheckingUpdate(false)
      }
    },
    [user],
  )

  useEffect(() => {
    if (user) {
      installGlobalErrorHandlers()
      refreshUpdateStatus(false)
    } else {
      setUpdateStatus(null)
    }
  }, [user, refreshUpdateStatus])

  const queueOfflineTx = useCallback(
    async (tx: QueuedTransaction) => {
      await enqueueOfflineTransaction(tx)
      await reloadOfflineQueue()
      bumpDataVersion()
    },
    [reloadOfflineQueue, bumpDataVersion],
  )

  useEffect(() => {
    reloadOfflineQueue()
    const onOnline = () => {
      setIsOnline(true)
      syncOfflineQueue()
    }
    const onOffline = () => setIsOnline(false)
    window.addEventListener('online', onOnline)
    window.addEventListener('offline', onOffline)
    return () => {
      window.removeEventListener('online', onOnline)
      window.removeEventListener('offline', onOffline)
    }
  }, [reloadOfflineQueue, syncOfflineQueue])

  useEffect(() => {
    if (user && isOnline) {
      syncOfflineQueue()
    }
  }, [user, isOnline, syncOfflineQueue])

  const openCreateSheet = useCallback((defaultDate?: string) => {
    setEditingTx(null)
    setSheetDefaultDate(defaultDate)
    setSheetOpen(true)
  }, [])

  const openEditSheet = useCallback((tx: Transaction) => {
    setEditingTx(tx)
    setSheetDefaultDate(undefined)
    setSheetOpen(true)
  }, [])

  const closeSheet = useCallback(() => {
    setSheetOpen(false)
    setEditingTx(null)
    setSheetDefaultDate(undefined)
  }, [])

  const [confirmState, setConfirmState] = useState<{
    options: ConfirmOptions
    resolve: (accepted: boolean) => void
  } | null>(null)

  const confirmDialog = useCallback((options: ConfirmOptions): Promise<boolean> => {
    return new Promise<boolean>((resolve) => {
      setConfirmState({ options, resolve })
    })
  }, [])

  const handleConfirmResolve = useCallback((accepted: boolean) => {
    setConfirmState((prev) => {
      if (prev) prev.resolve(accepted)
      return null
    })
  }, [])

  return (
    <AppContext.Provider
      value={{
        tab,
        setTab,
        viewScope,
        setViewScope,
        categories,
        refreshCategories,
        theme,
        resolvedTheme,
        sunInfo,
        setTheme,
        isOnline,
        pendingOffline,
        syncingOffline,
        syncOfflineQueue,
        queueOfflineTx,
        dataVersion,
        bumpDataVersion,
        toast,
        openCreateSheet,
        openEditSheet,
        sheetOpen,
        sheetDefaultDate,
        editingTx,
        closeSheet,
        lightboxUrl,
        setLightboxUrl,
        updateStatus,
        checkingUpdate,
        refreshUpdateStatus,
        canInstallPWA: Boolean(installPromptEvent),
        isStandalone,
        promptInstallPWA,
        confirmDialog,
      }}
    >
      {children}
      <ConfirmModal options={confirmState?.options || null} onResolve={handleConfirmResolve} />
      <div className="toast-stack" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast-item ${t.kind === 'error' ? 'error' : ''}`}>
            {t.text}
          </div>
        ))}
      </div>
    </AppContext.Provider>
  )
}

export function useApp() {
  const ctx = useContext(AppContext)
  if (!ctx) throw new Error('useApp must be used inside AppProvider')
  return ctx
}
