import type { TxScope, TxType } from '../types'

const DB_NAME = 'ourtab_offline_v1'
const STORE_NAME = 'pending_transactions'

export interface QueuedTransaction {
  clientId: string
  userId: string
  type: TxType
  amountCents: number
  categoryId: string
  scope: TxScope
  occurredOn: string
  note: string
  amortizeMonths?: number
  imageBlob?: Blob
  uploadedImagePath?: string
  lastError?: string
  failedPermanent?: boolean
  createdAt: string
}

let dbPromise: Promise<IDBDatabase> | null = null

function openDB(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise
  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'clientId' })
      }
    }
    req.onsuccess = () => {
      const db = req.result
      db.onclose = () => {
        dbPromise = null
      }
      db.onversionchange = () => {
        db.close()
        dbPromise = null
      }
      resolve(db)
    }
    req.onerror = () => {
      dbPromise = null
      reject(req.error)
    }
  })
  return dbPromise
}

export async function enqueueOfflineTransaction(item: QueuedTransaction): Promise<void> {
  const db = await openDB()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite')
    tx.objectStore(STORE_NAME).put(item)
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
  })
}

export async function updateOfflineTransaction(item: QueuedTransaction): Promise<void> {
  return enqueueOfflineTransaction(item)
}

export async function listOfflineTransactions(): Promise<QueuedTransaction[]> {
  if (typeof indexedDB === 'undefined') return []
  const db = await openDB()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly')
    const req = tx.objectStore(STORE_NAME).getAll()
    req.onsuccess = () => resolve((req.result as QueuedTransaction[]) || [])
    req.onerror = () => reject(req.error)
  })
}

export async function removeOfflineTransaction(clientId: string): Promise<void> {
  const db = await openDB()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite')
    tx.objectStore(STORE_NAME).delete(clientId)
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
  })
}
