import { Component, type ErrorInfo, type ReactNode } from "react";

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false, errorMessage: "" };

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      errorMessage: error?.message || String(error),
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("[All Set ErrorBoundary]", error, info.componentStack);
  }

  handleExportEmergencyBackup = () => {
    try {
      const raw =
        localStorage.getItem("allset.workspace.v3") ??
        localStorage.getItem("allset.workspace.v2") ??
        "{}";
      const blob = new Blob([raw], { type: "application/json;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `all-set-recovery-${Date.now()}.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      // ignore
    }
  };

  render() {
    if (!this.state.hasError) return this.props.children;
    return (
      <div className="as-canvas flex h-screen w-screen items-center justify-center p-6">
        <div className="as-sheet max-w-md space-y-4 rounded-2xl p-6">
          <h2 className="text-base font-semibold">界面发生异常，已保护本地数据</h2>
          <p
            className="rounded-xl p-3 font-mono text-xs break-all"
            style={{
              backgroundColor: "var(--as-surface-subtle)",
              color: "var(--as-ink-secondary)",
            }}
          >
            {this.state.errorMessage || "Unknown render error"}
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="as-btn-primary rounded-xl px-4 py-2 text-xs font-medium"
            >
              重新加载界面
            </button>
            <button
              type="button"
              onClick={this.handleExportEmergencyBackup}
              className="as-btn-ghost rounded-xl px-4 py-2 text-xs font-medium"
            >
              导出应急备份 JSON
            </button>
          </div>
        </div>
      </div>
    );
  }
}
