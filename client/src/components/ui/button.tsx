import React from 'react';
import { cn } from '@/lib/utils';
import { SFArrowClockwise } from 'sf-symbols-lib';

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?:
    | 'primary'
    | 'secondary'
    | 'outline'
    | 'ghost'
    | 'danger'
    | 'success'
    | 'glass'
    | 'glassProminent'
    | 'liquiGlass'
    | 'macosProminent'
    | 'macosBordered'
    | 'macosBorderedTinted'
    | 'macosBorderedDestructive'
    | 'macosProminentDestructive';
  size?: 'sm' | 'md' | 'lg' | 'icon';
  loading?: boolean;
  icon?: React.ReactNode;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  (
    {
      className,
      variant = 'primary',
      size = 'md',
      loading,
      icon,
      children,
      disabled,
      style,
      ...props
    },
    ref
  ) => {
    const baseStyles =
      'group touch-manipulation transform-gpu inline-flex items-center justify-center font-medium transition-[transform,box-shadow,background-color,border-color,opacity,filter] duration-180 ease-spring active:duration-120 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0088FF]/50 dark:focus-visible:ring-[#0091FF]/60 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-[#1c1c21] focus-visible:shadow-[0_0_12px_rgba(0,136,255,0.35)] disabled:opacity-40 disabled:cursor-not-allowed select-none hover:scale-[1.015] active:scale-[0.96] disabled:hover:scale-100 disabled:active:scale-100 disabled:hover:brightness-100 tracking-tight relative overflow-hidden shrink-0 font-sans cursor-pointer';

    const variants = {
      primary:
        'fm-primary-pill-surface text-white hover:brightness-[1.04] rounded-full shadow-[0_2px_8px_rgba(0,136,255,0.28),inset_0_1px_0_rgba(255,255,255,0.45)] hover:shadow-[0_5px_16px_rgba(0,136,255,0.38),inset_0_1px_0_rgba(255,255,255,0.65)]',
      secondary:
        'bg-white/90 dark:bg-[#272729]/90 backdrop-blur-md text-[#1d1d1f] dark:text-white hover:bg-white dark:hover:bg-[#303036] border border-black/10 dark:border-white/12 rounded-full shadow-[0_1px_2px_rgba(0,0,0,0.05),inset_0_1px_0_rgba(255,255,255,0.8)] dark:shadow-[0_1px_2px_rgba(0,0,0,0.25),inset_0_1px_0_rgba(255,255,255,0.1)] hover:shadow-[0_3px_10px_rgba(0,0,0,0.08),inset_0_1px_0_rgba(255,255,255,0.95)] dark:hover:shadow-[0_3px_10px_rgba(0,0,0,0.35),inset_0_1px_0_rgba(255,255,255,0.16)]',
      outline:
        'border border-[#0088FF]/40 dark:border-[#0091FF]/40 bg-transparent text-[#0088FF] dark:text-[#0091FF] hover:bg-[#0088FF]/10 dark:hover:bg-[#0091FF]/15 hover:border-[#0088FF] dark:hover:border-[#0091FF] hover:shadow-[0_2px_10px_rgba(0,136,255,0.16)] rounded-full',
      ghost:
        'bg-transparent text-[#1d1d1f] dark:text-[#cccccc] hover:bg-black/[0.06] dark:hover:bg-white/[0.1] active:bg-black/[0.09] dark:active:bg-white/[0.14] rounded-full',
      danger:
        'bg-[#FF383C] dark:bg-[#FF4245] text-white hover:brightness-[1.05] rounded-full border border-white/25 shadow-[0_2px_8px_rgba(255,56,60,0.28),inset_0_1px_0_rgba(255,255,255,0.4)] hover:shadow-[0_5px_16px_rgba(255,56,60,0.38),inset_0_1px_0_rgba(255,255,255,0.55)]',
      success:
        'bg-[#34C759] dark:bg-[#30D158] text-white hover:brightness-[1.05] rounded-full border border-white/25 shadow-[0_2px_8px_rgba(52,199,89,0.28),inset_0_1px_0_rgba(255,255,255,0.4)] hover:shadow-[0_5px_16px_rgba(52,199,89,0.38),inset_0_1px_0_rgba(255,255,255,0.55)]',
      glass:
        'glass-btn rounded-full shadow-[inset_0_1px_0_rgba(255,255,255,0.75)] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.14)]',
      glassProminent:
        'glass-btn-prominent rounded-full shadow-[0_3px_10px_rgba(0,113,227,0.28),inset_0_1px_0_rgba(255,255,255,0.48)] hover:shadow-[0_6px_18px_rgba(0,113,227,0.38),inset_0_1px_0_rgba(255,255,255,0.65)]',
      liquiGlass:
        'liquid-lens-pill text-[#1d1d1f] dark:text-white hover:scale-[1.025] border border-white/60 dark:border-white/15',
      // macOS 27 Official Layer Styles
      macosProminent: 'macos-btn-prominent',
      macosBordered: 'macos-btn-bordered',
      macosBorderedTinted: 'macos-btn-bordered-tinted',
      macosBorderedDestructive: 'macos-btn-bordered-destructive',
      macosProminentDestructive: 'macos-btn-prominent-destructive',
    };

    const sizes = {
      sm: 'text-[13px] px-3.5 py-1.5 min-h-[40px] sm:min-h-0 sm:h-8 gap-1.5',
      md: 'text-[14px] px-4.5 py-2 min-h-[42px] sm:min-h-0 sm:h-9.5 gap-2',
      lg: 'text-[16px] px-6 py-2.5 h-11 gap-2.5',
      icon: 'w-10 h-10 sm:w-9 sm:h-9 p-0 rounded-full',
    };

    const contentGaps = {
      sm: 'gap-1.5',
      md: 'gap-2',
      lg: 'gap-2.5',
      icon: 'gap-0',
    };

    const hasSpecularSheen = variant !== 'ghost' && variant !== 'outline';

    return (
      <button
        ref={ref}
        disabled={disabled || loading}
        aria-busy={loading ? 'true' : undefined}
        style={style}
        className={cn(baseStyles, variants[variant as keyof typeof variants] || variants.primary, sizes[size], className)}
        {...props}
      >
        {hasSpecularSheen && (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 rounded-[inherit] bg-gradient-to-b from-white/25 via-white/[0.04] to-transparent opacity-0 transition-opacity duration-180 ease-spring group-hover:opacity-100 group-active:opacity-0 group-disabled:opacity-0"
          />
        )}
        <span className={cn('relative z-10 inline-flex items-center justify-center', contentGaps[size])}>
          {loading ? (
            <SFArrowClockwise size={15} className="animate-spin text-current shrink-0" />
          ) : icon ? (
            <span className="shrink-0 transition-transform duration-180 ease-spring group-active:scale-95">{icon}</span>
          ) : null}
          {children}
        </span>
      </button>
    );
  }
);

Button.displayName = 'Button';
