import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { cn } from '@/lib/utils';
import {
  SFClock,
  SFCalendar,
  SFChevronDown,
  SFChevronUp,
  SFXmark,
} from '@/components/ui/AppleIcon';
import { useAnimatedPresence } from '@/hooks/useAnimatedPresence';

export interface AppleDateTimePickerProps {
  value?: string; // Format: YYYY-MM-DDTHH:mm
  onChange: (value: string) => void;
  className?: string;
  placeholder?: string;
  embedded?: boolean; // When true, renders directly inside card without collapsible trigger
  defaultOpen?: boolean;
}

const WEEKDAYS = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];
const MONTH_NAMES = [
  'Tháng 1',
  'Tháng 2',
  'Tháng 3',
  'Tháng 4',
  'Tháng 5',
  'Tháng 6',
  'Tháng 7',
  'Tháng 8',
  'Tháng 9',
  'Tháng 10',
  'Tháng 11',
  'Tháng 12',
];

const YEAR_LIST = Array.from({ length: 130 }, (_, i) => 1970 + i);

const pad = (n: number) => n.toString().padStart(2, '0');

export const toDatetimeLocalString = (date: Date): string => {
  const y = date.getFullYear();
  const m = pad(date.getMonth() + 1);
  const d = pad(date.getDate());
  const hh = pad(date.getHours());
  const mm = pad(date.getMinutes());
  return `${y}-${m}-${d}T${hh}:${mm}`;
};

export const parseDatetimeLocal = (val?: string): Date => {
  if (!val) return new Date(Date.now() + 30 * 60 * 1000);
  const parsed = new Date(val);
  return isNaN(parsed.getTime()) ? new Date(Date.now() + 30 * 60 * 1000) : parsed;
};

export const formatVietnameseDateDisplay = (date: Date): string => {
  const today = new Date();
  const tomorrow = new Date();
  tomorrow.setDate(today.getDate() + 1);

  const isToday =
    date.getDate() === today.getDate() &&
    date.getMonth() === today.getMonth() &&
    date.getFullYear() === today.getFullYear();

  const isTomorrow =
    date.getDate() === tomorrow.getDate() &&
    date.getMonth() === tomorrow.getMonth() &&
    date.getFullYear() === tomorrow.getFullYear();

  const daysOfWeek = ['Chủ Nhật', 'Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy'];
  const dayName = daysOfWeek[date.getDay()];

  if (isToday) return `Hôm nay (${pad(date.getDate())}/${pad(date.getMonth() + 1)})`;
  if (isTomorrow) return `Ngày mai (${pad(date.getDate())}/${pad(date.getMonth() + 1)})`;
  return `${dayName}, ${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${date.getFullYear()}`;
};

export const AppleDateTimePicker: React.FC<AppleDateTimePickerProps> = ({
  value,
  onChange,
  className,
  placeholder = 'Chọn ngày giờ nhắc hẹn...',
  embedded = false,
  defaultOpen = false,
}) => {
  const [isOpen, setIsOpen] = useState(embedded || defaultOpen);
  const { shouldRender: shouldRenderDropdown, isExiting: isDropdownExiting } = useAnimatedPresence(isOpen, 220);

  // Layer 3 sub-picker state: 'month' | 'year' | null
  const [activeSubPicker, setActiveSubPicker] = useState<'month' | 'year' | null>(null);
  const lastSubPickerRef = useRef<'month' | 'year'>('month');
  if (activeSubPicker) {
    lastSubPickerRef.current = activeSubPicker;
  }
  const renderedSubPicker = activeSubPicker ?? lastSubPickerRef.current;
  const { shouldRender: shouldRenderSubPicker, isExiting: isSubPickerExiting } = useAnimatedPresence(
    activeSubPicker !== null,
    180
  );

  // Close sub-picker or popover on Escape
  useEffect(() => {
    if (!isOpen && !activeSubPicker) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (activeSubPicker) {
          setActiveSubPicker(null);
        } else if (!embedded) {
          setIsOpen(false);
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [isOpen, activeSubPicker, embedded]);

  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const currentDate = useMemo(() => parseDatetimeLocal(value), [value]);

  // Floating Popover positioning
  const [popoverCoords, setPopoverCoords] = useState<{
    top?: number;
    bottom?: number;
    left: number;
    placement: 'bottom' | 'top';
  } | null>(null);

  const calculateCoords = useCallback(() => {
    if (!triggerRef.current) return;
    const rect = triggerRef.current.getBoundingClientRect();
    const pickerWidth = 288;
    const pickerHeight = 330;
    const viewportH = window.innerHeight;
    const viewportW = window.innerWidth;

    // Check if on compact mobile viewport
    const isMobileViewport = viewportW < 480 || viewportH < 560;
    if (isMobileViewport) {
      setPopoverCoords(null); // Centered modal pop-up
      return;
    }

    const spaceBelow = viewportH - rect.bottom;
    const spaceAbove = rect.top;

    let placement: 'bottom' | 'top' = 'bottom';

    if (spaceBelow < pickerHeight && spaceAbove > spaceBelow) {
      placement = 'top';
    }

    let left = rect.left + (rect.width - pickerWidth) / 2;
    left = Math.max(12, Math.min(viewportW - pickerWidth - 12, left));

    let topVal: number | undefined;
    let bottomVal: number | undefined;

    if (placement === 'bottom') {
      topVal = rect.bottom + 6;
      if (topVal + pickerHeight > viewportH - 12) {
        topVal = Math.max(12, viewportH - pickerHeight - 12);
      }
    } else {
      bottomVal = viewportH - rect.top + 6;
      if (viewportH - bottomVal - pickerHeight < 12) {
        bottomVal = Math.max(12, viewportH - 12 - pickerHeight);
      }
    }

    setPopoverCoords({
      top: topVal,
      bottom: bottomVal,
      left,
      placement,
    });
  }, []);

  useEffect(() => {
    if (isOpen && !embedded) {
      calculateCoords();
      window.addEventListener('resize', calculateCoords);
      window.addEventListener('scroll', calculateCoords, true);
      return () => {
        window.removeEventListener('resize', calculateCoords);
        window.removeEventListener('scroll', calculateCoords, true);
      };
    }
  }, [isOpen, embedded, calculateCoords]);

  // Calendar navigation state (month & year)
  const [navYear, setNavYear] = useState(currentDate.getFullYear());
  const [navMonth, setNavMonth] = useState(currentDate.getMonth());

  // Close sub-picker if main popover closes
  useEffect(() => {
    if (!isOpen) {
      setActiveSubPicker(null);
    }
  }, [isOpen]);

  const yearListContainerRef = useRef<HTMLDivElement>(null);
  const activeYearRef = useRef<HTMLButtonElement>(null);

  // Auto-scroll to center current year when year picker opens
  useEffect(() => {
    if (activeSubPicker === 'year') {
      const timer = setTimeout(() => {
        if (activeYearRef.current && yearListContainerRef.current) {
          const container = yearListContainerRef.current;
          const target = activeYearRef.current;
          const offsetTop = target.offsetTop - container.offsetTop;
          container.scrollTo({
            top: Math.max(0, offsetTop - container.clientHeight / 2 + target.clientHeight / 2),
            behavior: 'auto',
          });
        }
      }, 40);
      return () => clearTimeout(timer);
    }
  }, [activeSubPicker, navYear]);

  // Local hours & minutes
  const [hours, setHours] = useState(currentDate.getHours());
  const [minutes, setMinutes] = useState(currentDate.getMinutes());

  // Local input string states for smooth typing
  const [hourInputStr, setHourInputStr] = useState(pad(currentDate.getHours()));
  const [minInputStr, setMinInputStr] = useState(pad(currentDate.getMinutes()));

  // Sync internal state when external value changes
  useEffect(() => {
    const d = parseDatetimeLocal(value);
    setNavYear(d.getFullYear());
    setNavMonth(d.getMonth());
    setHours(d.getHours());
    setMinutes(d.getMinutes());
    setHourInputStr(pad(d.getHours()));
    setMinInputStr(pad(d.getMinutes()));
  }, [value]);

  // Calendar day calculation
  const calendarDays = useMemo(() => {
    const firstDayOfMonth = new Date(navYear, navMonth, 1);
    const lastDayOfMonth = new Date(navYear, navMonth + 1, 0);

    let startingDay = firstDayOfMonth.getDay() - 1;
    if (startingDay === -1) startingDay = 6;

    const days = [];
    const prevMonthLastDay = new Date(navYear, navMonth, 0).getDate();

    // Previous month filler days
    for (let i = startingDay - 1; i >= 0; i--) {
      days.push({
        date: new Date(navYear, navMonth - 1, prevMonthLastDay - i),
        isCurrentMonth: false,
      });
    }

    // Current month days
    for (let i = 1; i <= lastDayOfMonth.getDate(); i++) {
      days.push({
        date: new Date(navYear, navMonth, i),
        isCurrentMonth: true,
      });
    }

    // Next month filler days (fill up to complete weeks)
    const remaining = (7 - (days.length % 7)) % 7;
    for (let i = 1; i <= remaining; i++) {
      days.push({
        date: new Date(navYear, navMonth + 1, i),
        isCurrentMonth: false,
      });
    }

    return days;
  }, [navYear, navMonth]);

  const handleSelectDay = (targetDate: Date) => {
    const newDate = new Date(targetDate);
    newDate.setHours(hours, minutes, 0, 0);
    if (newDate.getMonth() !== navMonth) {
      setNavMonth(newDate.getMonth());
      setNavYear(newDate.getFullYear());
    }
    onChange(toDatetimeLocalString(newDate));
  };

  const handleApplyPresetTime = (targetHours: number, targetMinutes: number) => {
    const clampedH = Math.max(0, Math.min(23, targetHours));
    const clampedM = Math.max(0, Math.min(59, targetMinutes));
    const target = new Date(currentDate);
    target.setHours(clampedH, clampedM, 0, 0);
    setHours(clampedH);
    setMinutes(clampedM);
    setHourInputStr(pad(clampedH));
    setMinInputStr(pad(clampedM));
    onChange(toDatetimeLocalString(target));
  };

  const handleStepMinute = (delta: number) => {
    const totalMinutes = (hours * 60 + minutes + delta + 1440) % 1440;
    const newH = Math.floor(totalMinutes / 60);
    const newM = totalMinutes % 60;
    handleApplyPresetTime(newH, newM);
  };

  const handleHourBlur = () => {
    let parsed = parseInt(hourInputStr, 10);
    if (isNaN(parsed)) parsed = hours;
    parsed = Math.max(0, Math.min(23, parsed));
    handleApplyPresetTime(parsed, minutes);
  };

  const handleMinuteBlur = () => {
    let parsed = parseInt(minInputStr, 10);
    if (isNaN(parsed)) parsed = minutes;
    parsed = Math.max(0, Math.min(59, parsed));
    handleApplyPresetTime(hours, parsed);
  };

  const prevMonth = () => {
    if (navMonth === 0) {
      setNavMonth(11);
      setNavYear((y) => y - 1);
    } else {
      setNavMonth((m) => m - 1);
    }
  };

  const nextMonth = () => {
    if (navMonth === 11) {
      setNavMonth(0);
      setNavYear((y) => y + 1);
    } else {
      setNavMonth((m) => m + 1);
    }
  };

  const prevYear = () => {
    setNavYear((y) => Math.max(0, y - 1));
  };

  const nextYear = () => {
    setNavYear((y) => Math.min(9999, y + 1));
  };

  const lastMonthWheelTimeRef = useRef<number>(0);
  const handleMonthWheel = (e: React.WheelEvent) => {
    e.stopPropagation();
    const now = Date.now();
    if (now - lastMonthWheelTimeRef.current < 180) return;
    lastMonthWheelTimeRef.current = now;
    if (e.deltaY < 0) {
      prevMonth();
    } else if (e.deltaY > 0) {
      nextMonth();
    }
  };

  const lastYearWheelTimeRef = useRef<number>(0);
  const handleYearWheel = (e: React.WheelEvent) => {
    e.stopPropagation();
    const now = Date.now();
    if (now - lastYearWheelTimeRef.current < 180) return;
    lastYearWheelTimeRef.current = now;
    if (e.deltaY < 0) {
      prevYear();
    } else if (e.deltaY > 0) {
      nextYear();
    }
  };

  const isToday = (d: Date) => {
    const now = new Date();
    return (
      d.getDate() === now.getDate() &&
      d.getMonth() === now.getMonth() &&
      d.getFullYear() === now.getFullYear()
    );
  };

  const isSelected = (d: Date) => {
    return (
      d.getDate() === currentDate.getDate() &&
      d.getMonth() === currentDate.getMonth() &&
      d.getFullYear() === currentDate.getFullYear()
    );
  };

  // Render the petite, ultra-compact square Apple picker panel
  const renderPickerBody = () => (
    <div className="relative w-[288px] mx-auto p-3.5 rounded-2xl bg-white dark:bg-[#1c1c22] border border-black/10 dark:border-white/15 shadow-[0_24px_70px_rgba(0,0,0,0.35)] space-y-2.5 select-none font-sans text-left overflow-hidden">
      {/* ─────────────────── LAYER 2: Main Calendar & Time Controls ─────────────────── */}
      {/* 1. Month & Year Navigation Header: Clean Apple Pills (Wheel Scrollable) */}
      <div className="flex items-center justify-between gap-2 px-0.5">
        {/* Month Selector Pill */}
        <button
          type="button"
          onClick={() => setActiveSubPicker(activeSubPicker === 'month' ? null : 'month')}
          onWheel={handleMonthWheel}
          className={cn(
            'flex-1 flex items-center justify-between px-3 py-1.5 rounded-xl',
            'bg-black/[0.03] dark:bg-white/[0.05] hover:bg-[#0071e3]/10 dark:hover:bg-[#0071e3]/20',
            'border border-black/5 dark:border-white/10 transition-[transform,opacity,background-color,border-color,color,box-shadow] cursor-pointer active:scale-95 group'
          )}
          title="Cuộn chuột để đổi tháng, hoặc nhấp để mở bảng chọn tháng"
        >
          <span className="text-[13px] font-semibold text-[#0071e3] dark:text-[#2997ff]">
            {MONTH_NAMES[navMonth]}
          </span>
          <SFChevronDown
            size={11}
            className={cn(
              'text-[#0071e3]/70 group-hover:text-[#0071e3] transition-transform duration-200',
              activeSubPicker === 'month' && 'rotate-180'
            )}
          />
        </button>

        {/* Year Selector Pill */}
        <button
          type="button"
          onClick={() => setActiveSubPicker(activeSubPicker === 'year' ? null : 'year')}
          onWheel={handleYearWheel}
          className={cn(
            'flex-1 flex items-center justify-between px-3 py-1.5 rounded-xl',
            'bg-black/[0.03] dark:bg-white/[0.05] hover:bg-[#0071e3]/10 dark:hover:bg-[#0071e3]/20',
            'border border-black/5 dark:border-white/10 transition-[transform,opacity,background-color,border-color,color,box-shadow] cursor-pointer active:scale-95 group'
          )}
          title="Cuộn chuột để đổi năm, hoặc nhấp để mở bảng chọn năm"
        >
          <span className="text-[13px] font-semibold text-[#0071e3] dark:text-[#2997ff] tabular-nums">
            {navYear}
          </span>
          <SFChevronDown
            size={11}
            className={cn(
              'text-[#0071e3]/70 group-hover:text-[#0071e3] transition-transform duration-200',
              activeSubPicker === 'year' && 'rotate-180'
            )}
          />
        </button>
      </div>

      {/* 2. Calendar Days Grid (Cuộn chuột để chuyển tháng nhanh chóng) */}
      <div
        onWheel={handleMonthWheel}
        className="space-y-1 animate-in fade-in duration-150 ease-out"
        title="Cuộn chuột để chuyển tháng"
      >
        {/* Weekday Row */}
        <div className="grid grid-cols-7 gap-1 text-center py-0.5">
          {WEEKDAYS.map((wd) => (
            <span key={wd} className="text-[10px] font-semibold text-[#86868b] dark:text-[#a1a1a6]">
              {wd}
            </span>
          ))}
        </div>

        {/* Days Grid: Uniform 30px Circular Hit Targets */}
        <div className="grid grid-cols-7 gap-1 place-items-center">
          {calendarDays.map((item, index) => {
            const selected = isSelected(item.date);
            const today = isToday(item.date);
            const dayNum = item.date.getDate();

            return (
              <button
                key={index}
                type="button"
                onClick={() => handleSelectDay(item.date)}
                className={cn(
                  'w-[30px] h-[30px] rounded-full text-[12px] font-medium flex items-center justify-center transition-colors cursor-pointer relative',
                  item.isCurrentMonth
                    ? 'text-[#1d1d1f] dark:text-[#f5f5f7]'
                    : 'text-[#86868b]/30 dark:text-[#a1a1a6]/25',
                  selected &&
                    'bg-[#0071e3] text-white font-semibold shadow-[0_2px_8px_rgba(0,113,227,0.4)] ring-0',
                  today &&
                    !selected &&
                    'font-bold text-[#0071e3] dark:text-[#2997ff] bg-[#0071e3]/12 ring-1 ring-[#0071e3]/30',
                  !selected && 'hover:bg-black/5 dark:hover:bg-white/10 active:scale-95'
                )}
              >
                <span className="tabular-nums leading-none">{dayNum}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* 3. Detailed Time Capsule & Done Action Bar */}
      <div className="pt-2 border-t border-black/[0.06] dark:border-white/10 flex items-center justify-between gap-2">
        {/* Detailed Time Capsule [ ⏰ HH : MM ▲/▼ ] */}
        <div className="flex items-center bg-black/[0.03] dark:bg-white/[0.05] border border-black/10 dark:border-white/15 rounded-xl px-2.5 py-1 shadow-2xs">
          <SFClock size={13} className="text-[#0071e3] dark:text-[#2997ff] mr-1.5 shrink-0" />
          
          <input
            type="text"
            inputMode="numeric"
            maxLength={2}
            value={hourInputStr}
            onChange={(e) => {
              const val = e.target.value.replace(/\D/g, '');
              setHourInputStr(val);
              if (val.length === 2) {
                const h = Math.min(23, parseInt(val, 10));
                handleApplyPresetTime(h, minutes);
              }
            }}
            onBlur={handleHourBlur}
            onKeyDown={(e) => {
              if (e.key === 'ArrowUp') {
                e.preventDefault();
                handleApplyPresetTime((hours + 1) % 24, minutes);
              } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                handleApplyPresetTime((hours + 23) % 24, minutes);
              }
            }}
            className="w-6 text-center font-semibold text-[13px] tabular-nums bg-transparent text-[#1d1d1f] dark:text-white border-0 p-0 focus:ring-0 focus:outline-none"
            title="Giờ (Gõ số hoặc phím Mũi tên Lên/Xuống)"
          />

          <span className="font-bold text-[#86868b] dark:text-[#a1a1a6] text-[13px] px-0.5">:</span>

          <input
            type="text"
            inputMode="numeric"
            maxLength={2}
            value={minInputStr}
            onChange={(e) => {
              const val = e.target.value.replace(/\D/g, '');
              setMinInputStr(val);
              if (val.length === 2) {
                const m = Math.min(59, parseInt(val, 10));
                handleApplyPresetTime(hours, m);
              }
            }}
            onBlur={handleMinuteBlur}
            onKeyDown={(e) => {
              if (e.key === 'ArrowUp') {
                e.preventDefault();
                handleStepMinute(5);
              } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                handleStepMinute(-5);
              }
            }}
            className="w-6 text-center font-semibold text-[13px] tabular-nums bg-transparent text-[#1d1d1f] dark:text-white border-0 p-0 focus:ring-0 focus:outline-none"
            title="Phút (Gõ số hoặc phím Mũi tên Lên/Xuống)"
          />

          {/* Up / Down Stepper Buttons */}
          <div className="flex flex-col ml-1.5 pl-1.5 border-l border-black/10 dark:border-white/10 gap-0.5">
            <button
              type="button"
              onClick={() => handleStepMinute(5)}
              className="w-3.5 h-2.5 flex items-center justify-center text-[#86868b] hover:text-[#0071e3] transition-colors cursor-pointer"
              title="Tăng 5 phút"
            >
              <SFChevronUp size={10} />
            </button>
            <button
              type="button"
              onClick={() => handleStepMinute(-5)}
              className="w-3.5 h-2.5 flex items-center justify-center text-[#86868b] hover:text-[#0071e3] transition-colors cursor-pointer"
              title="Giảm 5 phút"
            >
              <SFChevronDown size={10} />
            </button>
          </div>
        </div>

        {/* Done / Confirm button */}
        {!embedded && (
          <button
            type="button"
            onClick={() => setIsOpen(false)}
            className="px-4 py-1.5 rounded-xl text-[12px] font-semibold bg-[#0088FF] text-white hover:bg-[#0077ed] transition-[transform,opacity,background-color,border-color,color,box-shadow] duration-180 ease-spring cursor-pointer shadow-[0_2px_8px_rgba(0,136,255,0.35)] active:scale-95 shrink-0"
          >
            Xong
          </button>
        )}
      </div>

      {/* ─────────────────── LAYER 3: Dedicated Pop-up Box for Month / Year (Liquid Glass Blur & Apple Depth) ─────────────────── */}
      {shouldRenderSubPicker && (
        <div
          className={cn(
            'absolute inset-0 !mt-0 z-30 rounded-2xl flex items-center justify-center p-2.5',
            'bg-black/25 dark:bg-black/50 backdrop-blur-md',
            'transition-opacity duration-200 ease-out',
            isSubPickerExiting
              ? 'opacity-0 pointer-events-none'
              : 'opacity-100 pointer-events-auto animate-in fade-in duration-200'
          )}
          onClick={() => setActiveSubPicker(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={cn(
              'w-full p-3 rounded-2xl bg-white/95 dark:bg-[#252528]/95 backdrop-blur-lg shadow-[0_24px_70px_rgba(0,0,0,0.35),inset_0_1px_1px_rgba(255,255,255,0.85)] dark:shadow-[0_24px_70px_rgba(0,0,0,0.65),inset_0_1px_1px_rgba(255,255,255,0.15)] border border-black/10 dark:border-white/15 flex flex-col gap-2',
              'transition-[transform,opacity,background-color,border-color,color,box-shadow] duration-200 ease-out',
              isSubPickerExiting
                ? 'scale-95 opacity-0'
                : 'scale-100 opacity-100 animate-in fade-in zoom-in-95 duration-200'
            )}
          >
            {/* Header: Clean Title + Close Button (Không mũi tên trái phải) */}
            <div className="flex items-center justify-between pb-1.5 border-b border-black/5 dark:border-white/10">
              <span className="text-[13px] font-semibold text-[#1d1d1f] dark:text-white px-1">
                {renderedSubPicker === 'month' ? 'Chọn tháng' : 'Chọn năm'}
              </span>

              <button
                type="button"
                onClick={() => setActiveSubPicker(null)}
                className="w-6 h-6 rounded-full bg-black/5 dark:bg-white/10 hover:bg-black/10 dark:hover:bg-white/20 text-[#86868b] hover:text-[#1d1d1f] dark:hover:text-white flex items-center justify-center transition-colors cursor-pointer active:scale-90"
                title="Đóng"
              >
                <SFXmark size={12} />
              </button>
            </div>

            {/* Body: Month Grid or Scrollable Year Grid (Cuộn chuột lên xuống mượt mà) */}
            {renderedSubPicker === 'month' ? (
              <div className="grid grid-cols-3 gap-1.5 py-1">
                {MONTH_NAMES.map((mName, mIdx) => {
                  const isCurrMonth = mIdx === navMonth;
                  return (
                    <button
                      key={mName}
                      type="button"
                      onClick={() => {
                        setNavMonth(mIdx);
                        const newD = new Date(currentDate);
                        newD.setFullYear(navYear);
                        newD.setMonth(mIdx);
                        onChange(toDatetimeLocalString(newD));
                        setActiveSubPicker(null);
                      }}
                      className={cn(
                        'py-2 rounded-xl text-[11.5px] font-medium transition-colors cursor-pointer text-center',
                        isCurrMonth
                          ? 'bg-[#0071e3] text-white font-semibold shadow-2xs'
                          : 'hover:bg-black/5 dark:hover:bg-white/10 text-[#1d1d1f] dark:text-[#f5f5f7]'
                      )}
                    >
                      {mName}
                    </button>
                  );
                })}
              </div>
            ) : (
              <div
                ref={yearListContainerRef}
                className="grid grid-cols-3 gap-1.5 py-1 max-h-[195px] overflow-y-auto scrollbar-thin pr-1 select-none"
              >
                {YEAR_LIST.map((y) => {
                  const isCurrYear = y === navYear;
                  return (
                    <button
                      key={y}
                      ref={isCurrYear ? activeYearRef : undefined}
                      type="button"
                      onClick={() => {
                        setNavYear(y);
                        const newD = new Date(currentDate);
                        newD.setFullYear(y);
                        newD.setMonth(navMonth);
                        onChange(toDatetimeLocalString(newD));
                        setActiveSubPicker(null);
                      }}
                      className={cn(
                        'py-2 rounded-xl text-[12px] font-medium transition-colors cursor-pointer tabular-nums text-center',
                        isCurrYear
                          ? 'bg-[#0071e3] text-white font-semibold shadow-2xs'
                          : 'hover:bg-black/5 dark:hover:bg-white/10 text-[#1d1d1f] dark:text-[#f5f5f7]'
                      )}
                    >
                      {y}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );

  // If embedded mode is active, render picker directly
  if (embedded) {
    return (
      <div ref={containerRef} className={cn('relative w-full', className)}>
        {renderPickerBody()}
      </div>
    );
  }

  return (
    <div ref={containerRef} className={cn('relative w-full select-none font-sans', className)}>
      {/* ─────────────────── Apple Liquid Glass Trigger Capsule ─────────────────── */}
      <button
        ref={triggerRef}
        type="button"
        onClick={() => {
          calculateCoords();
          setIsOpen(!isOpen);
        }}
        className={cn(
          'w-full flex items-center justify-between px-3.5 py-2.5 rounded-2xl text-[12.5px] font-medium active:scale-95 transition-[transform,opacity,background-color,border-color,color,box-shadow] duration-200 ease-spring cursor-pointer shadow-2xs focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0088FF]/50 dark:focus-visible:ring-[#0091FF]/60 focus-visible:shadow-[0_0_12px_rgba(0,136,255,0.3)]',
          'bg-white/85 dark:bg-[#1c1c22]/85 backdrop-blur-xl border border-black/10 dark:border-white/12',
          'text-[#1d1d1f] dark:text-[#f5f5f7] hover:border-black/20 dark:hover:border-white/25',
          isOpen && 'border-[#0088FF] ring-2 ring-[#0088FF]/30 dark:border-[#0091FF] dark:ring-[#0091FF]/30 shadow-[0_0_14px_rgba(0,136,255,0.25)]'
        )}
      >
        <span className="flex items-center gap-2 truncate">
          <SFCalendar size={14} className="text-[#0088FF] dark:text-[#0091FF] shrink-0" />
          <span className="truncate font-semibold">
            {formatVietnameseDateDisplay(currentDate)}
          </span>
          <span className="text-[#86868b] dark:text-[#a1a1a6]">•</span>
          <SFClock size={13} className="text-[#0088FF] dark:text-[#0091FF] shrink-0" />
          <span className="font-semibold text-[#0088FF] dark:text-[#0091FF] tabular-nums">
            {pad(hours)}:{pad(minutes)}
          </span>
        </span>

        <SFChevronDown
          size={14}
          className={cn(
            'text-[#86868b] dark:text-[#a1a1a6] transition-transform duration-260 ease-spring shrink-0 ml-2',
            isOpen && 'rotate-180 text-[#0088FF] dark:text-[#0091FF]'
          )}
        />
      </button>

      {/* ─────────────────── Floating Apple Spring Popover (Portal-based) ─────────────────── */}
      {shouldRenderDropdown &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Chọn thời gian nhắc việc"
            className={cn(
              'fixed inset-0 z-[10060] pointer-events-auto select-none',
              popoverCoords
                ? 'overflow-visible'
                : 'flex items-center justify-center p-4 bg-black/30 dark:bg-black/60 backdrop-blur-xs'
            )}
            onClick={() => setIsOpen(false)}
          >
            {/* Click-outside backdrop in anchored mode */}
            {popoverCoords && (
              <div
                className="fixed inset-0 bg-transparent pointer-events-auto"
                onClick={() => setIsOpen(false)}
              />
            )}

            <div
              style={
                popoverCoords
                  ? {
                      position: 'fixed',
                      top: popoverCoords.placement === 'bottom' ? `${popoverCoords.top}px` : 'auto',
                      bottom: popoverCoords.placement === 'top' ? `${popoverCoords.bottom}px` : 'auto',
                      left: `${popoverCoords.left}px`,
                      transformOrigin: popoverCoords.placement === 'top' ? 'bottom center' : 'top center',
                    }
                  : undefined
              }
              className={cn(
                'relative z-10',
                isDropdownExiting
                  ? popoverCoords?.placement === 'top'
                    ? 'apple-picker-close-up pointer-events-none'
                    : 'apple-picker-close pointer-events-none'
                  : popoverCoords?.placement === 'top'
                  ? 'apple-picker-open-up pointer-events-auto'
                  : 'apple-picker-open pointer-events-auto'
              )}
              onClick={(e) => e.stopPropagation()}
            >
              {renderPickerBody()}
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};
