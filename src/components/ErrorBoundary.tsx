import { Component, type ReactNode } from "react";
import { CircleAlert } from "lucide-react";
import Button, { buttonClass } from "./ui/Button";

/** A render error anywhere below shows this instead of a white page. The error itself is never shown: it may carry personal data. */
export default class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-surface p-4 text-center text-sm text-ink-muted">
        <CircleAlert className="h-10 w-10 text-danger" aria-hidden />
        <p role="alert">화면을 표시하지 못했습니다. 저장하지 않은 입력은 사라질 수 있습니다.</p>
        <div className="flex gap-2">
          <Button variant="primary" onClick={() => window.location.reload()}>새로고침</Button>
          {/* A full page load, not a router link: the way out when this address keeps failing */}
          <a href="/" className={buttonClass()}>
            처음 화면으로
          </a>
        </div>
      </div>
    );
  }
}
