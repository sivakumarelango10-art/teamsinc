import React from 'react';
import { Link } from 'react-router-dom';
import {
  Trash2,
  Download,
  FileText,
  Flag,
  Shield,
  Award
} from 'lucide-react';
import { format, parseISO, isToday, isYesterday, isThisYear } from 'date-fns';
import VoiceNotePlayer from './VoiceNotePlayer';
import WhatsAppCheck from './WhatsAppCheck';
import MarkdownRenderer from '../common/MarkdownRenderer';
import Avatar from '../common/Avatar';
import PollCard from '../collaboration/PollCard';
import NoteCard from '../collaboration/NoteCard';
import ProgressReportCard from '../collaboration/ProgressReportCard';
import TaskTransferCard from '../collaboration/TaskTransferCard';
import { linkMentions } from '../../utils/mentions';
import { formatFileSize } from '../../utils/fileSize';
import { webAddress } from '../../utils/webAddress';

const formatMessageTime = (isoString) => {
  if (!isoString) return '';
  try {
    const d = typeof isoString === 'string' ? parseISO(isoString) : new Date(isoString);
    return format(d, 'h:mm a');
  } catch {
    try {
      const d = new Date(isoString);
      return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', hour12: true });
    } catch {
      return '';
    }
  }
};

const formatMessageFullDate = (isoString) => {
  if (!isoString) return '';
  try {
    const d = typeof isoString === 'string' ? parseISO(isoString) : new Date(isoString);
    if (isToday(d)) return `Today, ${format(d, 'h:mm a')}`;
    if (isYesterday(d)) return `Yesterday, ${format(d, 'h:mm a')}`;
    if (isThisYear(d)) return `${format(d, 'd MMMM')}, ${format(d, 'h:mm a')}`;
    return `${format(d, 'dd/MM/yyyy')}, ${format(d, 'h:mm a')}`;
  } catch {
    return '';
  }
};

const getRoleBadge = (role) => {
  if (role === 'FOUNDING_ADVISOR') {
    return (
      <span className="inline-flex items-center gap-0.5 text-[9px] font-bold bg-purple-950/80 text-purple-200 px-1.5 py-0.5 rounded border border-purple-800">
        <Award className="w-2.5 h-2.5" /> Advisor
      </span>
    );
  }
  if (role === 'ADMIN') {
    return (
      <span className="inline-flex items-center gap-0.5 text-[9px] font-semibold bg-neutral-800 text-neutral-300 px-1.5 py-0.5 rounded border border-neutral-700">
        <Shield className="w-2.5 h-2.5" /> Admin
      </span>
    );
  }
  return null;
};

// Always visible where there is no pointer to hover with.
const HOVER_BUTTON = 'cursor-pointer rounded p-1 text-neutral-500 transition hover:text-red-400 focus-visible:opacity-100 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 [@media(hover:hover)]:focus-visible:opacity-100';

/** Sender name and the report and delete buttons, shared by every kind of message. */
const MessageHeader = ({ msg, isSelf, canDelete, onDelete, onReport }) => {
  if (isSelf && !canDelete) return null;
  return (
    <div className={`flex items-center gap-2 px-1 ${isSelf ? 'justify-end' : 'mb-0.5 justify-between'}`}>
      {!isSelf && (
        <div className="flex min-w-0 items-center gap-1.5">
          <Link to={`/profile/${msg.sender_id}`} className="truncate text-[11px] font-bold leading-tight text-purple-400 hover:underline">
            {msg.sender_name}
          </Link>
          {getRoleBadge(msg.sender_role)}
        </div>
      )}
      <div className="flex shrink-0 items-center">
        {!isSelf && (
          <button type="button" onClick={() => onReport(msg)} className={HOVER_BUTTON} title="Report message" aria-label={`Report message from ${msg.sender_name}`}>
            <Flag className="h-3 w-3" />
          </button>
        )}
        {canDelete && !msg.isOptimistic && (
          <button type="button" onClick={() => onDelete(msg)} className={HOVER_BUTTON} title="Delete message" aria-label={`Delete message from ${isSelf ? 'you' : msg.sender_name}`}>
            <Trash2 className="h-3 w-3" />
          </button>
        )}
      </div>
    </div>
  );
};

const NO_PEOPLE = [];

const ChatMessageItemComponent = ({
  msg,
  isSelf,
  isOnline,
  canDelete,
  onDelete,
  onReport,
  isNew = false,
  currentUserId,
  mentionedPeople = NO_PEOPLE,
  onOpenTask
}) => {
  const { poll_id: pollId, question, note, report, transfer } = msg.metadata || {};
  // Messages from before groups existed name only the poll; the card loads the rest.
  const poll = msg.metadata?.poll || (pollId && { id: pollId, question });
  const isCollabCard = Boolean(poll || note || report || transfer);

  // Check if message is a voice note / audio note
  const isAudioNote = Boolean(
    msg.file_type === 'audio' ||
    (msg.file_name && (/^voice_note/i.test(msg.file_name) || (msg.file_name.endsWith('.webm') && msg.content?.startsWith('Voice message')))) ||
    (msg.content && /^Voice message/i.test(msg.content) && msg.file_url)
  );

  const fileUrl = webAddress(msg.file_url);
  const isPureVideo = msg.file_type === 'video' && !isAudioNote;

  return (
    <div className={`flex items-end gap-2 group ${isSelf ? 'justify-end' : 'justify-start'} ${isNew ? 'animate-msg-enter' : ''}`}>
      {/* Compact Round Avatar for standard incoming messages */}
      {!isSelf && !isAudioNote && (
        <Link to={`/profile/${msg.sender_id}`} className="mb-0.5 shrink-0 rounded-full" aria-label={`View ${msg.sender_name}'s profile`}>
          <Avatar
            src={msg.sender_avatar_url}
            name={msg.sender_name}
            size="sm"
            rounded="rounded-full"
            showStatus={true}
            status={isOnline ? 'online' : 'offline'}
            statusSize="xs"
          />
        </Link>
      )}

      {/* ─────────────────────────────────────────────────────────────────────────
          CASE 0: Interactive Collaboration Cards (Polls, Notes, Reports, Transfers)
          ───────────────────────────────────────────────────────────────────────── */}
      {isCollabCard ? (
        <div className={`max-w-[95%] sm:max-w-[420px] ${isSelf ? 'ml-auto' : 'mr-auto'}`}>
          <MessageHeader msg={msg} isSelf={isSelf} canDelete={canDelete} onDelete={onDelete} onReport={onReport} />

          <div className="my-2">
            {poll && <PollCard poll={poll} />}
            {note && <NoteCard note={note} onOpenTask={onOpenTask} />}
            {report && <ProgressReportCard report={report} onOpenTask={onOpenTask} />}
            {transfer && <TaskTransferCard transfer={transfer} onOpenTask={onOpenTask} />}
          </div>

          <div className="flex items-center justify-end gap-1 px-1 text-[10px] text-neutral-500">
            <span>{formatMessageTime(msg.created_at)}</span>
            {isSelf && (
              <WhatsAppCheck
                isOptimistic={msg.isOptimistic}
                status={msg.is_read ? 'read' : 'sent'}
              />
            )}
          </div>
        </div>
      ) : isAudioNote ? (
        <div
          className={`rounded-2xl px-2.5 py-1.5 relative shadow-sm transition-all max-w-[90%] sm:max-w-[340px] ${
            isSelf
              ? 'bg-neutral-900 border border-neutral-750 text-white rounded-br-sm ml-auto'
              : 'bg-neutral-950 border border-neutral-800 text-neutral-100 rounded-bl-sm mr-auto'
          }`}
        >
          <MessageHeader msg={msg} isSelf={isSelf} canDelete={canDelete} onDelete={onDelete} onReport={onReport} />

          {/* Compact WhatsApp Voice Note Bar */}
          <VoiceNotePlayer
            audioUrl={msg.file_url}
            isSelf={isSelf}
            senderAvatar={msg.sender_avatar_url}
            senderInitial={msg.sender_name?.charAt(0) || 'U'}
            seconds={Number(msg.content?.match(/\((\d+)s\)/)?.[1]) || 0}
            timestamp={formatMessageTime(msg.created_at)}
            isOptimistic={msg.isOptimistic}
            status={msg.is_read ? 'read' : 'sent'}
          />
        </div>
      ) : (
        /* ─────────────────────────────────────────────────────────────────────────
           CASE B: Standard Text / Image / Document / Video Message Bubble
           ───────────────────────────────────────────────────────────────────────── */
        <div
          className={`max-w-[85%] sm:max-w-[70%] rounded-2xl px-3 py-1.5 relative shadow-sm transition-all duration-150 ${
            isSelf
              ? 'bg-neutral-900 border border-neutral-750 text-white rounded-br-sm'
              : `bg-neutral-950 border text-neutral-100 rounded-bl-sm ${msg.mentions?.includes(currentUserId) ? 'border-violet-500/70' : 'border-neutral-800'}`
          }`}
        >
          <MessageHeader msg={msg} isSelf={isSelf} canDelete={canDelete} onDelete={onDelete} onReport={onReport} />

          {/* Attachment Preview (Image, Video, or Document) */}
          {fileUrl && (
            <div className="mb-1.5 mt-0.5">
              {msg.file_type === 'image' ? (
                <div className="rounded-xl overflow-hidden border border-neutral-800 bg-black/40">
                  <img
                    src={fileUrl}
                    alt={msg.file_name || 'Attached image'}
                    loading="lazy"
                    className="max-h-64 w-full object-cover cursor-pointer hover:opacity-95 transition"
                    onClick={() => window.open(fileUrl, '_blank', 'noopener')}
                  />
                  <div className="p-1.5 bg-neutral-950 flex items-center justify-between text-[11px] text-neutral-400">
                    <span className="truncate max-w-[180px]">{msg.file_name}</span>
                    <a
                      href={fileUrl}
                      download={msg.file_name || 'image'}
                      target="_blank"
                      rel="noreferrer"
                      className="text-white hover:underline flex items-center gap-1 font-semibold"
                    >
                      <Download className="w-3 h-3" />
                      Save
                    </a>
                  </div>
                </div>
              ) : isPureVideo ? (
                <div className="rounded-xl overflow-hidden border border-neutral-800 bg-black">
                  <video
                    src={fileUrl}
                    controls
                    preload="metadata"
                    className="max-h-64 w-full rounded-t-xl bg-black"
                  />
                  <div className="p-1.5 bg-neutral-950 flex items-center justify-between text-[11px] text-neutral-400">
                    <span className="truncate max-w-[180px]">{msg.file_name}</span>
                    <a
                      href={fileUrl}
                      download={msg.file_name || 'video'}
                      target="_blank"
                      rel="noreferrer"
                      className="text-white hover:underline flex items-center gap-1 font-semibold"
                    >
                      <Download className="w-3 h-3" />
                      Save
                    </a>
                  </div>
                </div>
              ) : (
                <div className="flex items-center gap-2.5 p-2 bg-neutral-900 border border-neutral-800 rounded-xl hover:border-neutral-700 transition my-1">
                  <div className="w-7 h-7 rounded-lg bg-neutral-800 border border-neutral-700 flex items-center justify-center text-white shrink-0">
                    <FileText className="w-4 h-4 text-white" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-semibold text-white truncate max-w-[160px]">
                      {msg.file_name}
                    </p>
                    <p className="text-[10px] text-neutral-400">
                      {formatFileSize(msg.file_size)}
                    </p>
                  </div>
                  <a
                    href={fileUrl}
                    download={msg.file_name || 'document'}
                    target="_blank"
                    rel="noreferrer"
                    className="px-2.5 py-1 bg-white text-black hover:bg-neutral-200 rounded-lg text-xs font-bold transition flex items-center gap-1 shrink-0 shadow-sm"
                  >
                    <Download className="w-3 h-3" />
                    <span>Get</span>
                  </a>
                </div>
              )}
            </div>
          )}

          {/* Text Message Content + Inline WhatsApp Timestamp */}
          {msg.content && msg.content !== 'Voice message' ? (
            <div className="text-[13px] text-neutral-100 leading-snug break-words">
              <MarkdownRenderer content={linkMentions(msg.content, mentionedPeople)} className="inline-block" />
              <span
                title={formatMessageFullDate(msg.created_at)}
                className="inline-flex items-center gap-1 ml-2 float-right mt-0.5 text-[10px] text-neutral-400 select-none cursor-default"
              >
                <span>{formatMessageTime(msg.created_at)}</span>
                {isSelf && (
                  <WhatsAppCheck
                    isOptimistic={msg.isOptimistic}
                    status={msg.is_read ? 'read' : 'sent'}
                  />
                )}
              </span>
            </div>
          ) : (
            <div
              title={formatMessageFullDate(msg.created_at)}
              className="flex items-center justify-end gap-1 mt-0.5 text-[10px] text-neutral-400 select-none cursor-default"
            >
              <span>{formatMessageTime(msg.created_at)}</span>
              {isSelf && (
                <WhatsAppCheck
                  isOptimistic={msg.isOptimistic}
                  status={msg.is_read ? 'read' : 'sent'}
                />
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

const ChatMessageItem = React.memo(ChatMessageItemComponent);
export default ChatMessageItem;
