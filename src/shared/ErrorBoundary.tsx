import { Component, type ErrorInfo, type ReactNode } from "react";

interface State {
  error: Error | null;
  componentStack: string | null;
}

/** Shows a readable message instead of a blank page when rendering fails. */
export class ErrorBoundary extends Component<{ children: ReactNode; where: string }, State> {
  state: State = { error: null, componentStack: null };

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    this.setState({ componentStack: info.componentStack ?? null });
    console.error(`[DealAgent] ${this.props.where} render error:`, error, info.componentStack);
  }

  render() {
    const { error, componentStack } = this.state;
    if (!error) return this.props.children;
    return (
      <div className="app">
        <div className="error">
          <strong>Something went wrong in the {this.props.where}.</strong>
          <p style={{ margin: "6px 0" }}>{error.message}</p>
          <p className="small" style={{ margin: 0 }}>
            Your spending and settings are saved. Reload to continue; details are in the console.
          </p>
        </div>
        <details className="small">
          <summary>Technical details</summary>
          <pre style={{ whiteSpace: "pre-wrap", fontSize: 11 }}>
            {error.stack}
            {componentStack}
          </pre>
        </details>
        <button className="primary" onClick={() => location.reload()}>
          Reload
        </button>
      </div>
    );
  }
}
