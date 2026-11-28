import React from "react";
import { AlertTriangle, RotateCcw } from "lucide-react";

interface State {
  hasError: boolean;
  message: string;
}

export class GlassErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: "" };
  }

  static getDerivedStateFromError(err: unknown): State {
    return {
      hasError: true,
      message: err instanceof Error ? err.message : "Unexpected interface error",
    };
  }

  override render() {
    if (this.state.hasError) {
      return (
        <div className="db-ambient-bg flex min-h-screen items-center justify-center p-6">
          <div className="db-glass-panel max-w-md rounded-2xl p-6 text-center">
            <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-2xl bg-red-500/10 text-red-600 dark:text-red-400">
              <AlertTriangle className="h-5 w-5" />
            </div>
            <h2 className="text-base font-bold text-ink dark:text-white">Interface View Recovered</h2>
            <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">{this.state.message}</p>
            <button
              onClick={() => this.setState({ hasError: false, message: "" })}
              className="db-btn-primary mt-4"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reload Workspace View
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
