import { Component } from 'react'
import type { ErrorInfo, ReactNode } from 'react'
import { ShieldCheck } from 'lucide-react'

interface Props {
  children: ReactNode
}

interface State {
  hasError: boolean
  message: string
}

export class ErrorBoundary extends Component<Props, State> {
  constructor(props: Props) {
    super(props)
    this.state = { hasError: false, message: '' }
  }

  static getDerivedStateFromError(error: Error): State {
    let readable = error.message || 'An unexpected error occurred.'
    try {
      const parsed = JSON.parse(error.message) as { error?: string; path?: string; operationType?: string }
      if (parsed.error) {
        if (parsed.error.toLowerCase().includes('quota exceeded')) {
          readable = 'Daily Firestore free-tier quota exceeded. Quota resets at midnight Pacific.'
        } else {
          readable = `${parsed.error}${parsed.path ? ` (${parsed.operationType ?? 'access'} on ${parsed.path})` : ''}`
        }
      }
    } catch {
      // Plain error message
    }
    return { hasError: true, message: readable }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('UniTrack ErrorBoundary caught:', error, info)
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="boot-screen" style={{ padding: '24px' }}>
          <div className="panel" style={{ maxWidth: '480px', padding: '28px', textAlign: 'center' }}>
            <div className="metric-icon violet" style={{ margin: '0 auto 14px' }}>
              <ShieldCheck size={18} />
            </div>
            <h2 style={{ margin: '0 0 8px', fontFamily: 'Manrope, sans-serif', fontSize: '18px', color: '#2c2b3c' }}>
              Workspace unavailable
            </h2>
            <p style={{ margin: '0 0 18px', color: '#737281', fontSize: '12px', lineHeight: 1.6 }}>
              {this.state.message}
            </p>
            <button
              className="button button-primary"
              type="button"
              onClick={() => window.location.reload()}
            >
              Reload workspace
            </button>
          </div>
        </div>
      )
    }
    return this.props.children
  }
}
