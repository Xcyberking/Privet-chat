import { Component } from 'react';

/**
 * Safety net: any unexpected render error shows a recovery screen
 * instead of a blank white page.
 */
export default class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    console.error('UI crashed:', error, info?.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="splash">
        <h2 style={{ margin: 0 }}>Something went wrong</h2>
        <p style={{ maxWidth: 360, textAlign: 'center' }}>
          The app hit an unexpected error. Your messages are safe. Reload to continue.
        </p>
        <div className="row-actions">
          <button type="button" className="btn btn-primary" onClick={() => window.location.reload()}>
            Reload app
          </button>
          <button type="button" className="btn btn-ghost" onClick={() => this.setState({ error: null })}>
            Try again
          </button>
        </div>
        <details style={{ maxWidth: 420, opacity: 0.7, fontSize: 12 }}>
          <summary>Technical details</summary>
          <pre style={{ whiteSpace: 'pre-wrap' }}>{String(this.state.error?.message || this.state.error)}</pre>
        </details>
      </div>
    );
  }
}
