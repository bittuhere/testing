// Arcade Hub — error boundary: a crash in one screen never blanks the app
import { Component } from 'react'
import { AlertTriangle, RotateCcw, Home } from 'lucide-react'

export default class ErrorBoundary extends Component {
  constructor(props) {
    super(props)
    this.state = { hasError: false, error: null }
  }
  static getDerivedStateFromError(error) {
    return { hasError: true, error }
  }
  componentDidCatch(error, info) {
    // Hook for a real crash reporter later (Sentry etc.)
    console.error('[Arcade Hub] Uncaught error:', error, info?.componentStack)
  }
  render() {
    if (!this.state.hasError) return this.props.children
    const message = String(this.state.error?.message || this.state.error || 'Unknown error').slice(0, 300)
    const isChunkError = /Loading chunk|Failed to fetch dynamically imported module|Importing a module script failed/i.test(message)
    return (
      <div className="error-boundary" role="alert">
        <div className="error-card">
          <AlertTriangle size={44} strokeWidth={1.6} />
          <h1>{isChunkError ? 'Update available' : 'Game over… sort of'}</h1>
          <p>
            {isChunkError
              ? 'A newer version of Arcade Hub was deployed or a module failed to load over your connection. Reload the page to continue.'
              : 'Something unexpected crashed on this screen — your account and scores are safe. Try reloading, or head back to the lobby.'}
          </p>
          <pre>{message}</pre>
          <div className="error-actions">
            <button className="btn btn-primary" onClick={() => window.location.reload()}><RotateCcw size={17} /> Reload page</button>
            <a className="btn btn-ghost" href="#/" onClick={() => this.setState({ hasError: false, error: null })}><Home size={17} /> Back to home</a>
          </div>
          <p style={{ marginTop: 12, fontSize: '0.78rem', opacity: 0.72 }}>
            If this keeps happening, try clearing cached site data or contact support from the footer.
          </p>
        </div>
      </div>
    )
  }
}
