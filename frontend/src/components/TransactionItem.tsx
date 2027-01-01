import { CloudOff } from 'lucide-react'
import type { Transaction } from '../types'
import { formatMoney } from '../lib/format'
import { CategoryIcon } from '../lib/icons'
import { useAuth } from '../context/AuthContext'
import { useApp } from '../context/AppContext'

interface Props {
  tx: Transaction
  showOwner?: boolean
}

export function TransactionItem({ tx, showOwner = false }: Props) {
  const { user } = useAuth()
  const { openEditSheet, setLightboxUrl } = useApp()

  const isOwn = user?.id === tx.userId && !tx.pendingSync
  const imgUrl = tx.localImageUrl || (tx.imagePath ? `/api/uploads/${tx.imagePath}` : '')

  return (
    <div
      className="tx-row"
      style={{ cursor: isOwn ? 'pointer' : 'default' }}
      onClick={() => {
        if (isOwn) openEditSheet(tx)
      }}
    >
      <div
        className="cat-badge"
        style={{ backgroundColor: `${tx.categoryColor || '#D97757'}1E` }}
      >
        <CategoryIcon name={tx.categoryIcon} size={19} color={tx.categoryColor || '#D97757'} />
      </div>

      <div className="tx-main">
        <div className="tx-title-line">
          <span className="tx-cat-name">{tx.categoryName || '未分类'}</span>
          <span className={`pill ${tx.scope === 'shared' ? 'pill-shared' : 'pill-personal'}`}>
            {tx.scope === 'shared' ? '公共' : '个人'}
          </span>
          {tx.type === 'expense' && (tx.amortizeMonths || 1) > 1 && (
            <span className="pill pill-amortize num">
              分摊 {tx.amortizeMonths} 期 · {formatMoney(Math.floor(tx.amountCents / (tx.amortizeMonths || 1)))}/月
            </span>
          )}
          {showOwner && tx.userName && (
            <span className="pill pill-personal">
              {tx.userAvatar} {tx.userName}
            </span>
          )}
          {tx.pendingSync && (
            <span className="pill pill-pending">
              <CloudOff size={11} /> 待同步
            </span>
          )}
        </div>
        {tx.note && <div className="tx-note">{tx.note}</div>}
      </div>

      <div className="tx-right">
        {imgUrl && (
          <img
            src={imgUrl}
            alt="账单照片"
            className="tx-thumb"
            loading="lazy"
            onClick={(e) => {
              e.stopPropagation()
              setLightboxUrl(imgUrl)
            }}
          />
        )}
        <div className={`tx-amount num ${tx.type}`}>
          {tx.type === 'income' ? '+' : '-'}
          {formatMoney(tx.amountCents)}
        </div>
      </div>
    </div>
  )
}
