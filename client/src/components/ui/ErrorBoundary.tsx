import React from 'react';
import { SFExclamationmarkTriangleFill, SFArrowClockwise } from 'sf-symbols-lib';

interface ErrorBoundaryProps {
  children: React.ReactNode;
  fallbackTitle?: string;
  compact?: boolean;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || 'Đã xảy ra lỗi hiển thị không mong muốn.',
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('[ErrorBoundary] Caught runtime error:', error, info.componentStack);
  }

  handleReset = () => {
    this.setState({ hasError: false, errorMessage: '' });
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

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
            onClick={this.handleReset}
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
        className="min-h-[100dvh] w-full flex items-center justify-center p-6 bg-[#f5f5f7] dark:bg-[#121216] text-[#1d1d1f] dark:text-white"
      >
        <div className="w-full max-w-md p-7 rounded-[24px] bg-white dark:bg-[#1c1c24] border border-black/10 dark:border-white/12 shadow-2xl text-center space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-rose-500/12 text-rose-600 dark:text-rose-400 flex items-center justify-center mx-auto">
            <SFExclamationmarkTriangleFill size={24} />
          </div>
          <div className="space-y-1.5">
            <h1 className="text-[18px] font-bold tracking-tight">
              {this.props.fallbackTitle || 'FM Workspace gặp sự cố hiển thị'}
            </h1>
            <p className="text-[13px] text-[#6e6e73] dark:text-[#a1a1a6] leading-relaxed">
              Toàn bộ dữ liệu cục bộ (IndexedDB) của bạn vẫn được bảo toàn. Bấm nút bên dưới để khôi phục giao diện.
            </p>
          </div>
          <div className="flex items-center justify-center gap-2.5 pt-2">
            <button
              type="button"
              onClick={this.handleReset}
              className="px-4 py-2 rounded-full text-[13px] font-medium bg-black/[0.06] dark:bg-white/10 hover:bg-black/10 dark:hover:bg-white/15 cursor-pointer"
            >
              Thử khôi phục
            </button>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-[13px] font-semibold bg-[#0071e3] text-white hover:bg-[#0066cc] cursor-pointer"
            >
              <SFArrowClockwise size={14} />
              <span>Tải lại trang</span>
            </button>
          </div>
        </div>
      </div>
    );
  }
}
