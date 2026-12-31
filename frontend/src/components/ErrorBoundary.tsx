import React from 'react'
import { reportClientError } from '../lib/errorReporter'

interface State {
  hasError: boolean
  message: string
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  state: State = { hasError: false, message: '' }

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error?.message || '页面渲染异常' }
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    reportClientError('js_error', error, `ErrorBoundary:${info.componentStack?.slice(0, 120) || ''}`)
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="auth-page">
          <div className="auth-card" style={{ textAlign: 'center', alignItems: 'center', gap: 14 }}>
            <h1 style={{ margin: 0, fontSize: 19, fontWeight: 700 }}>页面出现了一点小问题</h1>
            <p style={{ margin: 0, fontSize: 13.5, color: 'var(--text-secondary)' }}>
              {this.state.message}
            </p>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => window.location.reload()}
            >
              重新加载页面
            </button>
          </div>
        </div>
      )
    }
    return this.props.children
  }
}
