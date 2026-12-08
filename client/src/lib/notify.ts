import React from 'react';
import toast from 'react-hot-toast';
import { MESSAGES_VI } from './messages.vi';

export const notify = {
  success: (message: string, id?: string) =>
    toast.success(message, { duration: 3000, ...(id ? { id } : {}) }),

  error: (message: string, id?: string) =>
    toast.error(message, { duration: 4500, ...(id ? { id } : {}) }),

  info: (message: string, id?: string) =>
    toast(message, { duration: 3000, ...(id ? { id } : {}) }),

  undo: (message: string, onUndo: () => void | Promise<void>) =>
    toast(
      (t) =>
        React.createElement(
          'div',
          { className: 'flex items-center gap-3 text-[13px]' },
          React.createElement('span', null, message),
          React.createElement(
            'button',
            {
              type: 'button',
              onClick: async () => {
                toast.dismiss(t.id);
                await onUndo();
                toast.success(MESSAGES_VI.actions.restored);
              },
              className:
                'px-2.5 py-1 rounded-full bg-[#0071e3] text-white text-[12px] font-medium cursor-pointer hover:bg-[#0062c4] transition-colors',
            },
            MESSAGES_VI.actions.undo
          )
        ),
      { duration: 5000 }
    ),
};
