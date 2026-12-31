import { AuthProvider, useAuth } from './context/AuthContext'
import { AppProvider, useApp } from './context/AppContext'
import { ErrorBoundary } from './components/ErrorBoundary'
import { Layout } from './components/Layout'
import { TransactionSheet } from './components/TransactionSheet'
import { ImageLightbox } from './components/ImageLightbox'
import { SetupPage } from './pages/SetupPage'
import { HomePage } from './pages/HomePage'
import { CalendarPage } from './pages/CalendarPage'
import { StatsPage } from './pages/StatsPage'
import { BudgetPage } from './pages/BudgetPage'
import { SettingsPage } from './pages/SettingsPage'

function AuthenticatedApp() {
  const { tab } = useApp()

  return (
    <Layout>
      {tab === 'home' && <HomePage />}
      {tab === 'calendar' && <CalendarPage />}
      {tab === 'stats' && <StatsPage />}
      {tab === 'budget' && <BudgetPage />}
      {tab === 'settings' && <SettingsPage />}
      <TransactionSheet />
      <ImageLightbox />
    </Layout>
  )
}

function RootRouter() {
  const { loading, user } = useAuth()

  if (loading) {
    return (
      <div className="auth-page">
        <div style={{ textAlign: 'center', color: 'var(--text-muted)', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12 }}>
          <img src="/favicon.svg" alt="OurTab" style={{ width: 52, height: 52, borderRadius: 16 }} />
          <div style={{ fontSize: 14, fontWeight: 500 }}>正在打开 OurTab...</div>
        </div>
      </div>
    )
  }

  if (!user) {
    return <SetupPage />
  }

  return <AuthenticatedApp />
}

export default function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <AppProvider>
          <RootRouter />
        </AppProvider>
      </AuthProvider>
    </ErrorBoundary>
  )
}
