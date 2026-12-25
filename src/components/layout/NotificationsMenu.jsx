import React, { useCallback, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Bell, X } from 'lucide-react';
import { formatDistanceToNow } from 'date-fns';
import { useNavigate } from 'react-router-dom';
import { collaborationApi } from '../../api/collaborationApi';
import { notificationsApi } from '../../api/notificationsApi';
import { tasksApi } from '../../api/tasksApi';
import { useAuth } from '../../hooks/useAuth';
import { useDialog } from '../../hooks/useDialog';
import { useLoaded } from '../../hooks/useLoaded';
import { showError, showNotice } from '../../utils/notices';
import { Loaded } from '../common/Loaded';
import { TableSkeleton } from '../common/loading';
import TaskTransferCard from '../collaboration/TaskTransferCard';
import TaskDetailsModal from '../tasks/TaskDetailsModal';

const NONE = [];
const isTransfer = (notification) => notification.type.startsWith('TASK_TRANSFER');

const TransferDialog = ({ transfer, onClose }) => {
  const dialogRef = useDialog(true, onClose);
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-always-black/80 p-4 animate-fadeIn" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-label="Task handover" tabIndex={-1} className="w-full max-w-md space-y-2 outline-none">
        <button type="button" onClick={onClose} aria-label="Close" className="ml-auto block rounded-lg bg-neutral-900 p-2 text-neutral-300 transition hover:text-white"><X className="h-4 w-4" /></button>
        <TaskTransferCard transfer={transfer} />
      </div>
    </div>,
    document.body
  );
};

/** The bell: tasks, handovers, requests and everything else that concerns you. */
export const NotificationsMenu = () => {
  const [isOpen, setIsOpen] = useState(false);
  const [opened, setOpened] = useState(null); // { task } or { transfer }
  const { profile } = useAuth();
  const navigate = useNavigate();
  const knownIds = useRef(null);
  const close = useCallback(() => setIsOpen(false), []);
  const panelRef = useDialog(isOpen, close);

  const load = useCallback(async () => {
    const rows = await notificationsApi.getNotifications();
    if (knownIds.current) rows.filter((row) => !row.is_read && !knownIds.current.has(row.id)).forEach((row) => showNotice(row.message));
    knownIds.current = new Set(rows.map((row) => row.id));
    return rows;
  }, []);
  const list = useLoaded(load, { tables: [`collaboration_notifications?recipient_id=eq.${profile.id}`], failure: 'The notifications could not be loaded.' });
  const notifications = list.data || NONE;
  const unread = notifications.filter((notification) => !notification.is_read);

  const markAsRead = async (ids) => {
    if (!ids.length) return;
    try {
      await notificationsApi.markAsRead(ids);
      list.setData((prev) => prev.map((row) => (ids.includes(row.id) ? { ...row, is_read: true } : row)));
    } catch (error) {
      showError(error, 'The notifications could not be marked as read.');
    }
  };

  const open = async (notification) => {
    close();
    if (!notification.is_read) markAsRead([notification.id]);
    // Only pages of this app: the address comes from the database.
    const link = notification.metadata?.link;
    if (typeof link === 'string' && /^\/(?!\/)/.test(link)) {
      navigate(link);
      return;
    }
    try {
      setOpened(isTransfer(notification)
        ? { transfer: await collaborationApi.getTransfer(notification.reference_id) }
        : { task: await tasksApi.getTaskById(notification.reference_id) });
    } catch (error) {
      showError(error, 'This task can no longer be opened.');
    }
  };

  return (
    <>
      <button type="button" onClick={() => setIsOpen(true)} aria-label={unread.length ? `Notifications, ${unread.length} unread` : 'Notifications'} aria-haspopup="dialog" aria-expanded={isOpen} className="relative rounded-xl border border-neutral-800 p-2 text-white transition hover:border-neutral-700 hover:bg-neutral-900">
        <Bell className="h-4 w-4" />
        {unread.length > 0 && <span aria-hidden="true" className="absolute -right-1.5 -top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-white px-1 text-[10px] font-bold text-black">{unread.length}</span>}
      </button>

      {isOpen && createPortal(
        <div className="fixed inset-0 z-40" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
          <div ref={panelRef} role="dialog" aria-label="Notifications" tabIndex={-1} className="absolute inset-x-3 top-[4.5rem] flex max-h-[70vh] flex-col rounded-2xl border border-neutral-800 bg-neutral-950 shadow-2xl outline-none animate-fadeIn sm:left-auto sm:right-6 sm:w-96">
            <header className="flex items-center justify-between border-b border-neutral-800 px-4 py-3">
              <h2 className="text-sm font-bold text-white">Notifications</h2>
              {unread.length > 0 && <button type="button" onClick={() => markAsRead(unread.map((row) => row.id))} className="rounded-lg px-2 py-1 text-xs font-semibold text-neutral-300 transition hover:bg-neutral-900 hover:text-white">Mark all as read</button>}
            </header>
            <div className="min-h-0 overflow-y-auto p-2">
            <Loaded {...list} isEmpty={!notifications.length} skeleton={<TableSkeleton label="the notifications" rows={3} />} empty={<p className="px-4 py-8 text-center text-sm text-neutral-400">Tasks, requests and decisions that concern you show up here.</p>}>
            <ul>
              {notifications.map((notification) => (
                <li key={notification.id}>
                  <button type="button" onClick={() => open(notification)} className="flex w-full gap-3 rounded-xl p-3 text-left transition hover:bg-neutral-900">
                    <span aria-hidden="true" className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${notification.is_read ? '' : 'bg-white'}`} />
                    <span className="min-w-0">
                      <span className={`block break-words text-sm ${notification.is_read ? 'text-neutral-400' : 'font-semibold text-white'}`}>{notification.message}</span>
                      <span className="mt-0.5 block text-xs text-neutral-400">{!notification.is_read && <span className="sr-only">Unread, </span>}{formatDistanceToNow(new Date(notification.created_at), { addSuffix: true })}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            </Loaded>
            </div>
          </div>
        </div>,
        document.body
      )}
      {opened?.task && <TaskDetailsModal task={opened.task} onClose={() => setOpened(null)} />}
      {opened?.transfer && <TransferDialog transfer={opened.transfer} onClose={() => setOpened(null)} />}
    </>
  );
};
