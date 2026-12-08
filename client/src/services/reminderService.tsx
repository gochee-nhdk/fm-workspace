import React from 'react';
import { noteService } from './noteService';
import { QuickNoteItem, TaskReminder, EmailProviderType } from '@/types/workspace';
import { useNoteStore } from '@/stores/note-store';
import { api } from '@/lib/api';
import toast from 'react-hot-toast';

const PREFERRED_EMAIL_KEY = 'fm_user_preferred_reminder_email';
const PREFERRED_PROVIDER_KEY = 'fm_user_preferred_email_provider';
const LOCAL_SMTP_KEY = 'fm_user_smtp_vault';

interface StoredSmtpConfig {
  user: string;
  pass: string;
  host: string;
  port: number;
  senderName: string;
  configured: boolean;
}

function getLocalSmtp(): StoredSmtpConfig | null {
  try {
    const raw = localStorage.getItem(LOCAL_SMTP_KEY);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch (_) {
    return null;
  }
}

function saveLocalSmtp(config: StoredSmtpConfig): void {
  try {
    localStorage.setItem(LOCAL_SMTP_KEY, JSON.stringify(config));
  } catch (_) {}
}

function removeLocalSmtp(): void {
  try {
    localStorage.removeItem(LOCAL_SMTP_KEY);
  } catch (_) {}
}

function hasCloudAuthToken(): boolean {
  if (typeof localStorage === 'undefined') return false;
  const token = localStorage.getItem('token');
  return Boolean(token && token !== 'cloud-web-session');
}

function stripHtmlToText(html?: string | null): string {
  if (!html) return '';
  return html
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<\/(?:p|div|li|h[1-6])>/gi, ' ')
    .replace(/<[^>]*>?/gm, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Sound effects disabled per user request
 */
export const playAppleChime = () => {
  // Silent no-op: sound effects disabled across app
};

class ReminderService {
  private timer: ReturnType<typeof setInterval> | null = null;
  private isChecking = false;

  /**
   * Request browser notification permission
   */
  async requestNotificationPermission(): Promise<boolean> {
    if (!('Notification' in window)) {
      return false;
    }
    if (Notification.permission === 'granted') {
      return true;
    }
    if (Notification.permission !== 'denied') {
      const permission = await Notification.requestPermission();
      return permission === 'granted';
    }
    return false;
  }

  /**
   * Get user's preferred email from storage (defaults to user's specified email)
   */
  getPreferredEmail(): string {
    try {
      const stored = localStorage.getItem(PREFERRED_EMAIL_KEY);
      if (stored) return stored;
      const userStr = localStorage.getItem('user');
      if (userStr) {
        const user = JSON.parse(userStr);
        if (user?.email) return user.email;
      }
      return '';
    } catch (_) {
      return '';
    }
  }

  /**
   * Save user's preferred email
   */
  setPreferredEmail(email: string): void {
    try {
      localStorage.setItem(PREFERRED_EMAIL_KEY, email);
    } catch (_) {}
  }

  /**
   * Get preferred email client provider (stored for compatibility)
   */
  getPreferredProvider(): EmailProviderType {
    try {
      return (localStorage.getItem(PREFERRED_PROVIDER_KEY) as EmailProviderType) || 'gmail';
    } catch (_) {
      return 'gmail';
    }
  }

  /**
   * Save preferred email client provider
   */
  setPreferredProvider(provider: EmailProviderType): void {
    try {
      localStorage.setItem(PREFERRED_PROVIDER_KEY, provider);
    } catch (_) {}
  }

  /**
   * Get SMTP configuration status (Checking both local vault and serverless endpoint)
   */
  async getSmtpStatus(): Promise<{
    configured: boolean;
    smtpHost?: string;
    smtpPort?: number;
    smtpUser?: string | null;
    fullUser?: string | null;
    senderName?: string;
  }> {
    const local = getLocalSmtp();
    if (hasCloudAuthToken()) {
      try {
        const res = await api.get('/notifications/smtp-status');
        if (res.data?.configured) {
          return {
            configured: true,
            smtpHost: res.data?.smtpHost,
            smtpPort: res.data?.smtpPort,
            smtpUser: res.data?.smtpUser,
            fullUser: res.data?.fullUser,
            senderName: res.data?.senderName,
          };
        }
      } catch (err) {
        console.warn('[ReminderService] Failed to fetch SMTP status, using local fallback:', err);
      }
    }

    if (local && local.user) {
      const maskedUser = local.user.replace(/^(.)(.*)(@.*)$/, (_, first, mid, last) => 
        `${first}${'*'.repeat(Math.max(mid.length, 3))}${last}`
      );
      return {
        configured: true,
        smtpHost: local.host || 'smtp.gmail.com',
        smtpPort: local.port || 587,
        smtpUser: maskedUser,
        fullUser: local.user,
        senderName: local.senderName || 'Trợ Lý Thu Mua • Farmers Market',
      };
    }

    return { configured: false };
  }

  /**
   * Save and verify SMTP configuration
   */
  async configureSmtp(config: {
    user: string;
    pass: string;
    host?: string;
    port?: number;
    senderName?: string;
  }): Promise<{ success: boolean; message: string; configured?: boolean }> {
    const cleanUser = config.user.trim();
    const cleanPass = config.pass.trim().replace(/\s+/g, '');
    const cleanHost = config.host || 'smtp.gmail.com';
    const cleanPort = Number(config.port) || 587;
    const cleanSender = config.senderName || 'Trợ Lý Thu Mua • Farmers Market';

    if (!hasCloudAuthToken()) {
      return {
        success: false,
        configured: false,
        message: 'Vui lòng đăng nhập tài khoản Cloud để xác thực và kích hoạt tính năng gửi email tự động.',
      };
    }

    // 1. Verify credentials live against SMTP server first
    try {
      await api.post('/notifications/verify-smtp', {
        user: cleanUser,
        pass: cleanPass,
        host: cleanHost,
        port: cleanPort,
      });
    } catch (verifyErr: any) {
      const errMsg = verifyErr.response?.data?.message || verifyErr.message;
      return {
        success: false,
        message: errMsg || 'Xác thực tài khoản gửi email thất bại. Vui lòng kiểm tra lại Google App Password.',
      };
    }

    // 2. Verified successfully! Save into local secure vault
    saveLocalSmtp({
      user: cleanUser,
      pass: cleanPass,
      host: cleanHost,
      port: cleanPort,
      senderName: cleanSender,
      configured: true,
    });

    // 3. Sync to server system settings if user is Admin
    try {
      await api.post('/notifications/smtp-config', {
        user: cleanUser,
        pass: cleanPass,
        host: cleanHost,
        port: cleanPort,
        senderName: cleanSender,
      });
    } catch (_) {
      // Non-admins getting 403 is normal; verified personal vault is active!
    }

    return {
      success: true,
      message: 'Cấu hình SMTP thành công! Đã kết nối và xác thực tài khoản Google Mail.',
      configured: true,
    };
  }

  /**
   * Disconnect / Remove SMTP configuration
   */
  async disconnectSmtp(): Promise<{ success: boolean; message: string }> {
    removeLocalSmtp();
    if (hasCloudAuthToken()) {
      try {
        await api.post('/notifications/smtp-disconnect');
      } catch (_) {}
    }
    return {
      success: true,
      message: 'Đã ngắt kết nối cấu hình gửi thư',
    };
  }

  /**
   * Send automated system email notification via backend/serverless
   */
  async sendAutomatedEmail(options: {
    to: string;
    subject?: string;
    content?: string;
    noteTitle?: string;
    taskText?: string;
  }): Promise<{ success: boolean; message?: string; configured?: boolean }> {
    const local = getLocalSmtp();
    if (!hasCloudAuthToken()) {
      return {
        success: false,
        configured: Boolean(local),
        message: 'Tính năng gửi email nhắc nhở tự động yêu cầu đăng nhập tài khoản Cloud.',
      };
    }
    try {
      const payload = {
        ...options,
        smtpConfig: local || undefined,
      };
      const res = await api.post('/notifications/send-reminder-email', payload);
      return {
        success: res.data?.success ?? true,
        message: res.data?.message || 'Đã gửi email thông báo thành công',
        configured: true,
      };
    } catch (err: any) {
      console.warn('sendAutomatedEmail dispatch error:', err);
      const serverMsg = err.response?.data?.message;
      return {
        success: false,
        configured: Boolean(local),
        message: serverMsg || 'Không thể kết nối máy chủ gửi email. Vui lòng kiểm tra lại mạng hoặc App Password.',
      };
    }
  }

  /**
   * Start background monitoring
   */
  startMonitoring(): () => void {
    if (this.timer) {
      return () => this.stopMonitoring();
    }

    // Check immediately on startup
    void this.checkDueReminders().catch(() => {});

    // Check every 20 seconds
    this.timer = setInterval(() => {
      void this.checkDueReminders().catch(() => {});
    }, 20000);

    return () => this.stopMonitoring();
  }

  /**
   * Stop background monitoring
   */
  stopMonitoring(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  /**
   * Scan for notes and individual checklist items that have reached reminder time
   */
  async checkDueReminders(): Promise<void> {
    if (this.isChecking) return;
    this.isChecking = true;

    try {
      // Read from in-memory Zustand store to avoid running DOMPurify + IDB + localStorage.setItem every 20s
      const storeNotes = useNoteStore.getState().notes;
      const notes = storeNotes.length > 0 ? storeNotes : await noteService.getAllNotes();
      const now = Date.now();

      for (const note of notes) {
        try {
          // 1. Note-level reminder check
          if (note.reminderAt && !note.reminderCompleted) {
            const reminderTime = new Date(note.reminderAt).getTime();
            if (reminderTime <= now) {
              const isOverdue = now - reminderTime > 4 * 60 * 60 * 1000;
              await this.fireNoteReminder(note, isOverdue);
            }
          }

          // 2. Checklist task-level reminders check
          if (note.taskReminders && note.taskReminders.length > 0) {
            let updated = false;
            for (const tr of note.taskReminders) {
              if (tr.reminderAt && !tr.reminderCompleted) {
                const reminderTime = new Date(tr.reminderAt).getTime();
                if (reminderTime <= now) {
                  const isOverdue = now - reminderTime > 4 * 60 * 60 * 1000;
                  tr.reminderCompleted = true;
                  updated = true;
                  await this.fireTaskReminder(note, tr, isOverdue);
                }
              }
            }
            if (updated) {
              const updatedTaskReminders = note.taskReminders.map((t) => ({ ...t }));
              await noteService.saveNote({
                id: note.id,
                taskReminders: updatedTaskReminders,
              });
              // Patch store surgically instead of full loadNotes() reload to avoid clobbering active typing
              useNoteStore.setState((state) => ({
                notes: state.notes.map((n) =>
                  n.id === note.id ? { ...n, taskReminders: updatedTaskReminders } : n
                ),
              }));
            }
          }
        } catch (noteErr) {
          console.warn(`Error processing reminder for note ${note.id}:`, noteErr);
        }
      }
    } catch (err) {
      console.warn('Reminder check error:', err);
    } finally {
      this.isChecking = false;
    }
  }

  /**
   * Fire note-level reminder
   */
  async fireNoteReminder(note: QuickNoteItem, isOverdue = false): Promise<void> {
    await noteService.saveNote({
      id: note.id,
      reminderCompleted: true,
    });
    // Patch store surgically instead of full loadNotes() reload
    useNoteStore.setState((state) => ({
      notes: state.notes.map((n) =>
        n.id === note.id ? { ...n, reminderCompleted: true } : n
      ),
    }));

    playAppleChime();

    const titlePrefix = isOverdue ? '⚠️ Nhắc nhở quá hạn: ' : '⏰ Nhắc nhở: ';
    const plainContent = stripHtmlToText(note.content);

    // 1. Desktop Notification
    if (note.reminderNotifyDesktop !== false && 'Notification' in window && Notification.permission === 'granted') {
      try {
        const notif = new Notification(`${titlePrefix}${note.title || 'Ghi chú công việc'}`, {
          body: plainContent ? plainContent.slice(0, 140) : (isOverdue ? 'Công việc này đã quá hạn bạn đặt.' : 'Đã đến thời gian nhắc nhở công việc bạn đã đặt.'),
          icon: '/logo.png',
        });
        notif.onclick = () => {
          window.focus();
          useNoteStore.getState().openNote(note.id);
        };
      } catch (_) {}
    }

    // 2. In-App Apple HUD Alert
    toast(
      (t) => (
        <div className="flex items-center gap-3 p-1">
          <div className={`w-9 h-9 rounded-2xl ${isOverdue ? 'bg-rose-500/15 border-rose-500/25 text-rose-600' : 'bg-amber-500/15 border-amber-500/25 text-amber-600'} border flex items-center justify-center shrink-0 shadow-xs`}>
            {isOverdue ? '⚠️' : '⏰'}
          </div>
          <div className="flex-1 min-w-0">
            <span className={`text-[10px] font-bold uppercase tracking-wider ${isOverdue ? 'text-rose-600' : 'text-amber-600'}`}>
              {isOverdue ? 'Đã quá hạn' : 'Đến giờ nhắc hẹn'}
            </span>
            <p className="font-bold text-[13px] text-[#1d1d1f] dark:text-[#f5f5f7] truncate">
              {note.title || 'Ghi chú công việc'}
            </p>
            <p className="text-[11.5px] text-[#86868b] dark:text-[#a1a1a6] truncate">
              {plainContent ? plainContent.slice(0, 60) : 'Nhấp để mở xem chi tiết công việc'}
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              onClick={() => {
                toast.dismiss(t.id);
                useNoteStore.getState().openNote(note.id);
              }}
              className="px-3 py-1 rounded-full text-[11.5px] font-semibold bg-[#0071e3] text-white hover:bg-[#0077ed] transition-colors cursor-pointer"
            >
              Mở xem
            </button>
          </div>
        </div>
      ),
      {
        id: `reminder-${note.id}`,
        duration: 12000,
      }
    );

    // 3. Automated Email Notification
    const targetEmail = (note.reminderEmail && note.reminderEmail.trim()) || this.getPreferredEmail();
    if (note.reminderNotifyEmail && targetEmail) {
      this.sendAutomatedEmail({
        to: targetEmail,
        subject: `${titlePrefix}${note.title || 'Ghi chú công việc'}`,
        content: plainContent ? plainContent.slice(0, 500) : 'Đã đến thời gian nhắc nhở công việc bạn đã hẹn.',
        noteTitle: note.title || 'Ghi chú công việc',
      }).then((res) => {
        if (res.success) {
          toast.success(`📧 Đã gửi email nhắc việc tới ${targetEmail}`, { id: `email-sent-${note.id}` });
        }
      }).catch((err) => {
        console.warn('Auto send note reminder email failed:', err);
      });
    }
  }

  /**
   * Fire task-level reminder for a specific checklist item
   */
  async fireTaskReminder(note: QuickNoteItem, task: TaskReminder, isOverdue = false): Promise<void> {
    playAppleChime();

    const titlePrefix = isOverdue ? '⚠️ Nhắc việc quá hạn: ' : '⏰ Nhắc việc: ';

    // 1. Desktop Notification
    if (note.reminderNotifyDesktop !== false && 'Notification' in window && Notification.permission === 'granted') {
      try {
        const notif = new Notification(`${titlePrefix}${task.taskText}`, {
          body: `Ghi chú: "${note.title || 'Ghi chú mới'}" • ${isOverdue ? 'Đầu việc này đã quá hạn!' : 'Đã đến giờ thực hiện.'}`,
          icon: '/logo.png',
        });
        notif.onclick = () => {
          window.focus();
          useNoteStore.getState().openNote(note.id);
        };
      } catch (_) {}
    }

    // 2. In-App Apple HUD Alert
    toast(
      (t) => (
        <div className="flex items-center gap-3 p-1">
          <div className={`w-9 h-9 rounded-2xl ${isOverdue ? 'bg-rose-500/15 border-rose-500/25 text-rose-600' : 'bg-emerald-500/15 border-emerald-500/25 text-emerald-600'} border flex items-center justify-center shrink-0 shadow-xs`}>
            {isOverdue ? '⚠️' : '☑️'}
          </div>
          <div className="flex-1 min-w-0">
            <span className={`text-[10px] font-bold uppercase tracking-wider ${isOverdue ? 'text-rose-600' : 'text-emerald-600'}`}>
              {isOverdue ? 'Việc đã quá hạn' : 'Việc cần làm'}
            </span>
            <p className="font-bold text-[13px] text-[#1d1d1f] dark:text-[#f5f5f7] truncate">
              {task.taskText}
            </p>
            <p className="text-[11px] text-[#86868b] dark:text-[#a1a1a6] truncate">
              Trong: {note.title || 'Ghi chú mới'}
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              onClick={() => {
                toast.dismiss(t.id);
                useNoteStore.getState().openNote(note.id);
              }}
              className="px-3 py-1 rounded-full text-[11.5px] font-semibold bg-[#0071e3] text-white hover:bg-[#0077ed] transition-colors cursor-pointer"
            >
              Mở note
            </button>
          </div>
        </div>
      ),
      {
        id: `task-reminder-${note.id}-${task.id}`,
        duration: 12000,
      }
    );

    // 3. Automated Email Notification
    const targetEmail = (note.reminderEmail && note.reminderEmail.trim()) || this.getPreferredEmail();
    if (note.reminderNotifyEmail && targetEmail) {
      this.sendAutomatedEmail({
        to: targetEmail,
        subject: `${titlePrefix}${task.taskText}`,
        content: `Mục việc: "${task.taskText}" trong ghi chú "${note.title || 'Ghi chú công việc'}" đã đến hạn hoàn thành.`,
        noteTitle: note.title || 'Ghi chú công việc',
        taskText: task.taskText,
      }).then((res) => {
        if (res.success) {
          toast.success(`📧 Đã gửi email nhắc việc tới ${targetEmail}`, { id: `email-sent-task-${task.id}` });
        }
      }).catch((err) => {
        console.warn('Auto send task reminder email failed:', err);
      });
    }
  }
}

export const reminderService = new ReminderService();
