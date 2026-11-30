import React from "react";
import { AlertTriangle, RotateCcw } from "lucide-react";
import { AmbientMesh, IconTile } from "@/components/apple/LiquidPrimitives";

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
        <div className="apple-canvas relative flex min-h-screen items-center justify-center p-6">
          <AmbientMesh />
          <div className="db-glass-panel relative z-10 max-w-md rounded-[28px] p-6 text-center">
            <IconTile tone="red" size="lg" className="mx-auto mb-3">
              <AlertTriangle className="h-5 w-5" />
            </IconTile>
            <h2 className="font-display text-base font-bold text-[#111113] dark:text-white">
              Interface View Recovered
            </h2>
            <p className="mt-1.5 text-xs text-[#6E6E73] dark:text-[#8E8E93]">{this.state.message}</p>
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
