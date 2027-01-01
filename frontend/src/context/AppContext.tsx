import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { api, ApiError, NetworkOfflineError } from '../lib/api'
import {
  enqueueOfflineTransaction,
  listOfflineTransactions,
  type QueuedTransaction,
  removeOfflineTransaction,
  updateOfflineTransaction,
} from '../lib/offlineQueue'
import type { Category, CategoryBudgetItem, NavTab, Transaction, UpdateStatus, ViewScope } from '../types'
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
  budgetedCategoryIds: Set<string>
  syncBudgetedCategories: (categoryBudgets: CategoryBudgetItem[]) => void
  refreshBudgetedCategories: () => Promise<void>
  theme: ThemeMode
  resolvedTheme: 'light' | 'dark'
  sunInfo: ChengduSunInfo
  setTheme: (t: ThemeMode) => void
  isOnline: boolean
  pendingOffline: QueuedTransaction[]
  syncingOffline: boolean
  syncOfflineQueue: (includeFailed?: boolean) => Promise<void>
  retryOfflineItem: (clientId: string) => Promise<void>
  discardOfflineItem: (clientId: string) => Promise<void>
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
  const [budgetedCategoryIds, setBudgetedCategoryIds] = useState<Set<string>>(() => new Set())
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
  const lastForegroundRefreshRef = useRef(0)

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

  const updateSunIfChanged = useCallback(() => {
    const next = getChengduSunInfo()
    setSunInfo((prev) => {
      if (
        prev.isDaytime === next.isDaytime &&
        prev.sunriseLabel === next.sunriseLabel &&
        prev.sunsetLabel === next.sunsetLabel
      ) {
        return prev
      }
      return next
    })
  }, [])

  const setTheme = useCallback(
    (t: ThemeMode) => {
      setThemeState(t)
      localStorage.setItem('ourtab_theme', t)
      updateSunIfChanged()
    },
    [updateSunIfChanged],
  )

  const resolvedTheme: 'light' | 'dark' =
    theme === 'auto' ? (sunInfo.isDaytime ? 'light' : 'dark') : theme

  // Re-evaluate Chengdu sunrise/sunset every minute without re-rendering when unchanged
  useEffect(() => {
    updateSunIfChanged()
    const timer = window.setInterval(updateSunIfChanged, 60_000)
    return () => {
      window.clearInterval(timer)
    }
  }, [updateSunIfChanged])

  // Apply resolved theme deterministically across all browsers (including Samsung Internet)
  useEffect(() => {
    const root = document.documentElement
    root.setAttribute('data-theme', resolvedTheme)
    root.style.colorScheme = resolvedTheme
    const meta = document.getElementById('theme-color-meta') as HTMLMetaElement | null
    if (meta) {
      meta.content = resolvedTheme === 'dark' ? '#110E1A' : '#F6F4FB'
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
    try {
      await installPromptEvent.prompt()
      const choice = await installPromptEvent.userChoice
      if (choice.outcome === 'accepted') {
        toast('已开始安装独立应用')
      }
    } catch {
      // ignore already-consumed prompt errors
    } finally {
      // BeforeInstallPromptEvent can only be prompted once regardless of outcome
      clearDeferredInstallPrompt()
      setInstallPromptEvent(null)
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

  const applyBudgetedCategoryIds = useCallback((userId: string, rawIds: string[]) => {
    const uniqueIds = Array.from(new Set(rawIds.filter(Boolean)))
    setBudgetedCategoryIds((prev) => {
      if (prev.size === uniqueIds.length && uniqueIds.every((id) => prev.has(id))) {
        return prev
      }
      return new Set(uniqueIds)
    })
    try {
      localStorage.setItem(`ourtab_budgeted_cats_${userId}`, JSON.stringify(uniqueIds))
    } catch {
      // ignore storage quota errors
    }
  }, [])

  const currentUserId = user?.id

  const syncBudgetedCategories = useCallback(
    (categoryBudgets: CategoryBudgetItem[]) => {
      if (!currentUserId) return
      const ids = categoryBudgets.filter((cb) => cb.budgetCents > 0).map((cb) => cb.categoryId)
      applyBudgetedCategoryIds(currentUserId, ids)
    },
    [currentUserId, applyBudgetedCategoryIds],
  )

  const refreshBudgetedCategories = useCallback(async () => {
    if (!currentUserId) {
      setBudgetedCategoryIds((prev) => (prev.size === 0 ? prev : new Set()))
      return
    }
    try {
      const res = await api.getBudgetSummary('mine')
      const ids = res.categoryBudgets.filter((cb) => cb.budgetCents > 0).map((cb) => cb.categoryId)
      applyBudgetedCategoryIds(currentUserId, ids)
    } catch {
      // fallback to per-user cache already hydrated on login
    }
  }, [currentUserId, applyBudgetedCategoryIds])

  useEffect(() => {
    if (!currentUserId) {
      setBudgetedCategoryIds((prev) => (prev.size === 0 ? prev : new Set()))
      return
    }
    const cached = localStorage.getItem(`ourtab_budgeted_cats_${currentUserId}`)
    if (cached) {
      try {
        const parsed = JSON.parse(cached)
        if (Array.isArray(parsed)) {
          const valid = parsed.filter((id): id is string => typeof id === 'string' && id.length > 0)
          setBudgetedCategoryIds(new Set(valid))
        }
      } catch {
        // ignore corrupt cache
      }
    } else {
      setBudgetedCategoryIds(new Set())
    }
    void refreshBudgetedCategories()
  }, [currentUserId, refreshBudgetedCategories])

  const reloadOfflineQueue = useCallback(async () => {
    try {
      const list = await listOfflineTransactions()
      setPendingOffline(list)
    } catch {
      // ignore
    }
  }, [])

  const syncOfflineQueue = useCallback(
    async (includeFailed = false) => {
      if (!user || syncingRef.current) return
      const items = await listOfflineTransactions()
      if (items.length === 0) {
        setPendingOffline([])
        return
      }
      syncingRef.current = true
      setSyncingOffline(true)
      let syncedCount = 0
      let permanentFailCount = 0
      try {
        for (const item of items) {
          if (item.userId !== user.id) continue
          if (item.failedPermanent && !includeFailed) continue
          try {
            let imagePath = item.uploadedImagePath || ''
            if (!imagePath && item.imageBlob) {
              const up = await api.uploadImage(item.imageBlob)
              imagePath = up.filename
              // Persist uploadedImagePath immediately so a mid-sync disconnect never re-uploads a duplicate image
              await updateOfflineTransaction({
                ...item,
                uploadedImagePath: imagePath,
                lastError: undefined,
                failedPermanent: false,
              })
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
              amortizeMonths: item.type === 'expense' ? item.amortizeMonths || 1 : 1,
            })
            await removeOfflineTransaction(item.clientId)
            syncedCount++
          } catch (err) {
            if (err instanceof NetworkOfflineError) {
              break
            }
            if (err instanceof ApiError && err.status === 401) {
              break
            }
            const errMsg = err instanceof Error ? err.message : '同步失败'
            const isPermanent = err instanceof ApiError && err.status >= 400 && err.status < 500
            await updateOfflineTransaction({
              ...item,
              lastError: errMsg,
              failedPermanent: isPermanent,
            })
            if (isPermanent) {
              permanentFailCount++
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
        } else if (permanentFailCount > 0) {
          toast(`有 ${permanentFailCount} 笔离线账单同步失败，请在顶部提示中查看`, 'error')
        }
      }
    },
    [user, reloadOfflineQueue, bumpDataVersion, toast],
  )

  const retryOfflineItem = useCallback(
    async (clientId: string) => {
      const items = await listOfflineTransactions()
      const target = items.find((item) => item.clientId === clientId)
      if (!target) return
      await updateOfflineTransaction({
        ...target,
        failedPermanent: false,
        lastError: undefined,
      })
      await reloadOfflineQueue()
      await syncOfflineQueue(true)
    },
    [reloadOfflineQueue, syncOfflineQueue],
  )

  const discardOfflineItem = useCallback(
    async (clientId: string) => {
      await removeOfflineTransaction(clientId)
      await reloadOfflineQueue()
      bumpDataVersion()
      toast('已放弃该笔待同步账单')
    },
    [reloadOfflineQueue, bumpDataVersion, toast],
  )

  // When returning to foreground in PWA/browser, re-check sun times, refresh partner/own data, and retry offline sync
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState !== 'visible') return
      updateSunIfChanged()
      if (!user) return
      const now = Date.now()
      if (now - lastForegroundRefreshRef.current > 15_000) {
        lastForegroundRefreshRef.current = now
        if (navigator.onLine) {
          bumpDataVersion()
          void refreshBudgetedCategories()
          void syncOfflineQueue(false)
        }
      }
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [user, updateSunIfChanged, bumpDataVersion, refreshBudgetedCategories, syncOfflineQueue])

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
      void syncOfflineQueue(false)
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
      void syncOfflineQueue(false)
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

  const contextValue = useMemo<AppContextValue>(
    () => ({
      tab,
      setTab,
      viewScope,
      setViewScope,
      categories,
      refreshCategories,
      budgetedCategoryIds,
      syncBudgetedCategories,
      refreshBudgetedCategories,
      theme,
      resolvedTheme,
      sunInfo,
      setTheme,
      isOnline,
      pendingOffline,
      syncingOffline,
      syncOfflineQueue,
      retryOfflineItem,
      discardOfflineItem,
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
    }),
    [
      tab,
      setTab,
      viewScope,
      categories,
      refreshCategories,
      budgetedCategoryIds,
      syncBudgetedCategories,
      refreshBudgetedCategories,
      theme,
      resolvedTheme,
      sunInfo,
      setTheme,
      isOnline,
      pendingOffline,
      syncingOffline,
      syncOfflineQueue,
      retryOfflineItem,
      discardOfflineItem,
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
      updateStatus,
      checkingUpdate,
      refreshUpdateStatus,
      installPromptEvent,
      isStandalone,
      promptInstallPWA,
      confirmDialog,
    ],
  )

  return (
    <AppContext.Provider value={contextValue}>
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
