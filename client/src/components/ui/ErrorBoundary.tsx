import React from 'react';
import {
  SFExclamationmarkTriangleFill,
  SFArrowCounterclockwise,
  SFArrowClockwise,
  SFHouse,
  SFChevronDown,
  SFChevronUp,
  SFSquareOnSquare,
  SFCheckmark,
  SFTrash,
} from 'sf-symbols-lib';

export interface ErrorBoundaryProps {
  children: React.ReactNode;
  fallback?: React.ReactNode;
  fallbackTitle?: string;
  compact?: boolean;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error?: Error;
  showDetails: boolean;
  copied: boolean;
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  private copyTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, showDetails: false, copied: false };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      error,
      showDetails: false,
      copied: false,
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('[ErrorBoundary] Caught runtime error:', error, info.componentStack);
  }

  componentWillUnmount(): void {
    if (this.copyTimer) {
      clearTimeout(this.copyTimer);
      this.copyTimer = null;
    }
  }

  handleRecover = () => {
    this.setState({ hasError: false, error: undefined, showDetails: false, copied: false });
  };

  handleReload = () => {
    this.setState({ hasError: false, error: undefined });
    window.location.reload();
  };

  handleGoHome = () => {
    this.setState({ hasError: false, error: undefined });
    window.location.href = '/';
  };

  handleClearTransientAndReload = () => {
    try {
      sessionStorage.clear();
      localStorage.removeItem('fm_sidebar_collapsed');
    } catch (_) {}
    window.location.href = '/';
  };

  handleCopyError = () => {
    const errorText = `${this.state.error?.name || 'Error'}: ${this.state.error?.message || 'Unknown error'}\n${this.state.error?.stack || ''}`;
    navigator.clipboard?.writeText(errorText).catch(() => {});
    this.setState({ copied: true });
    if (this.copyTimer) clearTimeout(this.copyTimer);
    this.copyTimer = setTimeout(() => {
      this.setState({ copied: false });
      this.copyTimer = null;
    }, 2000);
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    if (this.props.fallback) {
      return this.props.fallback;
    }

    const errMsg = this.state.error?.message || 'Đã xảy ra lỗi hiển thị không mong muốn.';
    const isChunkLoad = errMsg.includes('Loading chunk') || errMsg.includes('dynamically imported');

    if (this.props.compact) {
      return (
        <div
          role="alert"
          className="fixed bottom-5 right-5 z-[10070] max-w-sm p-4 rounded-2xl bg-white dark:bg-[#1c1c24] border border-rose-500/25 shadow-xl space-y-2.5"
        >
          <div className="flex items-center gap-2 text-rose-600 dark:text-rose-400 font-semibold text-[13px]">
            <SFExclamationmarkTriangleFill size={16} />
            <span>{this.props.fallbackTitle || 'Đã xảy ra lỗi tạm thời'}</span>
          </div>
          <p className="text-[12px] text-[#6e6e73] dark:text-[#a1a1a6] leading-relaxed">
            Dữ liệu của bạn trong bộ nhớ cục bộ vẫn an toàn. Hãy thử mở lại cửa sổ này.
          </p>
          <button
            type="button"
            onClick={this.handleRecover}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[12px] font-semibold bg-[#0071e3] text-white hover:bg-[#0066cc] cursor-pointer"
          >
            <SFArrowClockwise size={13} />
            <span>Thử lại</span>
          </button>
        </div>
      );
    }

    return (
      <div
        role="alert"
        className="relative min-h-[100dvh] w-full flex items-center justify-center p-4 sm:p-8 bg-[#f5f5f7] dark:bg-[#121216] font-sans select-none overflow-hidden"
      >
        <div className="ambient-glow-azure opacity-50 pointer-events-none" />
        <div className="ambient-glow-sunset opacity-35 pointer-events-none" />

        <div className="apple-modal-panel-enter relative w-full max-w-lg p-6 sm:p-8 rounded-[28px] backdrop-blur-xl bg-white/92 dark:bg-[#18181e]/92 border border-white/80 dark:border-white/15 shadow-[0_24px_80px_rgba(0,0,0,0.12),inset_0_1.5px_1px_rgba(255,255,255,1),inset_0_-1px_1.5px_rgba(0,0,0,0.06)] dark:shadow-[0_28px_90px_rgba(0,0,0,0.85),inset_0_1px_1px_rgba(255,255,255,0.18)] flex flex-col items-center text-center z-10">
          <div className="relative w-16 h-16 rounded-2xl bg-gradient-to-b from-amber-400/25 to-rose-500/15 dark:from-amber-400/20 dark:to-rose-500/20 border border-amber-500/30 flex items-center justify-center text-amber-500 dark:text-amber-400 shadow-lg shadow-amber-500/15 mb-4">
            <SFExclamationmarkTriangleFill size={30} className="drop-shadow-xs" />
          </div>

          <h1 className="text-[19px] font-bold text-[#1d1d1f] dark:text-[#f5f5f7] tracking-tight mb-2">
            {isChunkLoad
              ? 'Có phiên bản ứng dụng mới'
              : this.props.fallbackTitle || 'FM Workspace gặp sự cố hiển thị'}
          </h1>

          <p className="text-[13.5px] text-[#86868b] dark:text-[#a1a1a6] leading-relaxed max-w-sm mb-4">
            {isChunkLoad
              ? 'Hệ thống vừa cập nhật phiên bản mới. Vui lòng tải lại trang để nạp giao diện mới nhất.'
              : 'Hệ thống đã tự động cách ly sự cố hiển thị để bảo vệ dữ liệu công việc của bạn an toàn. Mọi dữ liệu trong IndexedDB không bị ảnh hưởng.'}
          </p>

          <div className="w-full mb-5">
            <div className="px-3.5 py-2.5 rounded-xl bg-black/[0.03] dark:bg-white/[0.05] border border-black/[0.06] dark:border-white/[0.08] text-[12px] font-mono text-[#d70015] dark:text-[#ff6961] truncate flex items-center justify-center gap-1.5">
              <span>⚠️</span>
              <span className="truncate">{errMsg}</span>
            </div>

            <button
              type="button"
              aria-expanded={this.state.showDetails}
              onClick={() => this.setState((prev) => ({ showDetails: !prev.showDetails }))}
              className="mt-2 text-[11.5px] font-medium text-[#0071e3] dark:text-[#2997ff] hover:underline inline-flex items-center gap-1 cursor-pointer transition-colors"
            >
              {this.state.showDetails ? (
                <>
                  <span>Ẩn chi tiết kỹ thuật</span>
                  <SFChevronUp size={12} />
                </>
              ) : (
                <>
                  <span>Xem chi tiết lỗi kỹ thuật</span>
                  <SFChevronDown size={12} />
                </>
              )}
            </button>

            {this.state.showDetails && (
              <div className="mt-2.5 p-3.5 rounded-xl bg-black/[0.04] dark:bg-white/[0.06] border border-black/[0.06] dark:border-white/10 text-left relative">
                <button
                  type="button"
                  onClick={this.handleCopyError}
                  className="absolute top-2.5 right-2.5 px-2.5 py-1 rounded-lg text-[10.5px] font-medium bg-white/90 dark:bg-black/60 hover:bg-white dark:hover:bg-black/80 text-[#1d1d1f] dark:text-white border border-black/10 dark:border-white/10 flex items-center gap-1.5 cursor-pointer shadow-xs transition-colors"
                  title="Sao chép lỗi"
                >
                  {this.state.copied ? (
                    <>
                      <SFCheckmark size={12} className="text-[#34c759]" />
                      <span className="text-[#34c759] font-semibold">Đã chép</span>
                    </>
                  ) : (
                    <>
                      <SFSquareOnSquare size={12} />
                      <span>Sao chép</span>
                    </>
                  )}
                </button>
                <pre className="text-[11px] font-mono text-slate-700 dark:text-slate-300 overflow-x-auto max-h-40 pr-20 select-text whitespace-pre-wrap break-words leading-relaxed">
                  {this.state.error?.stack || this.state.error?.message || 'No stack trace available'}
                </pre>
              </div>
            )}
          </div>

          <div className="flex flex-col sm:flex-row items-center gap-2.5 w-full justify-center">
            <button
              type="button"
              onClick={this.handleReload}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-full bg-gradient-to-b from-[#0088FF] to-[#0062cc] text-white font-semibold text-[13px] shadow-[0_6px_20px_rgba(0,136,255,0.35),inset_0_1.5px_1px_rgba(255,255,255,0.65)] hover:scale-[1.02] active:scale-[0.98] transition-[transform,opacity,background-color,border-color,color,box-shadow] cursor-pointer"
            >
              <SFArrowCounterclockwise size={14} />
              <span>Tải lại trang</span>
            </button>

            <button
              type="button"
              onClick={this.handleGoHome}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-full bg-black/[0.04] dark:bg-white/[0.08] hover:bg-black/[0.08] dark:hover:bg-white/[0.14] text-[#1d1d1f] dark:text-[#f5f5f7] font-medium text-[13px] border border-black/[0.06] dark:border-white/10 active:scale-[0.98] transition-[transform,opacity,background-color,border-color,color,box-shadow] cursor-pointer"
            >
              <SFHouse size={14} />
              <span>Về trang chủ</span>
            </button>

            <button
              type="button"
              onClick={this.handleClearTransientAndReload}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 rounded-full text-[#76767b] hover:text-[#1d1d1f] dark:hover:text-white text-[12px] font-medium hover:bg-black/[0.03] dark:hover:bg-white/[0.05] transition-colors cursor-pointer"
              title="Xóa trạng thái tạm và tải lại"
            >
              <SFTrash size={12} />
              <span>Khôi phục sạch</span>
            </button>
          </div>
        </div>
      </div>
    );
  }
}
