import { Component, type ReactNode } from "react";

/** A render error anywhere below shows this instead of a white page. The error itself is never shown: it may carry personal data. */
export default class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    const button = "rounded-md border border-slate-300 px-3 py-1.5 hover:bg-slate-100";
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 p-4 text-center text-sm text-slate-700">
        <p role="alert">화면을 표시하지 못했습니다. 저장하지 않은 입력은 사라질 수 있습니다.</p>
        <div className="flex gap-2">
          <button type="button" onClick={() => window.location.reload()} className={button}>
            새로고침
          </button>
          {/* A full page load, not a router link: the way out when this address keeps failing */}
          <a href="/" className={button}>
            처음 화면으로
          </a>
        </div>
      </div>
    );
  }
}
