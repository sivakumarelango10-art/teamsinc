import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useAuth } from '../../hooks/useAuth';
import { usePresence } from '../../context/PresenceContext';
import { useCallNotification } from '../../context/CallNotificationContext';
import { chatApi, getAttachmentType } from '../../api/chatApi';
import { sendRoomMessage } from '../../api/roomMessages';
import { directChatApi } from '../../api/directChatApi';
import { openPrivateChannel } from '../../api/privateChannel';
import { supabase } from '../../api/supabase';
import notificationService from '../../utils/notificationService';
import LoadingSpinner from '../../components/common/LoadingSpinner';
import VoiceRecorderBar from '../../components/chat/VoiceRecorderBar';
import ChatMessageItem from '../../components/chat/ChatMessageItem';
import ActiveCallBanner from '../../components/call/ActiveCallBanner';
import CallHistoryModal from '../../components/call/CallHistoryModal';
import NewChatModal from '../../components/chat/NewChatModal';
import CreateGroupModal from '../../components/chat/CreateGroupModal';
import GroupInfoPanel from '../../components/chat/GroupInfoPanel';
import GroupAvatar from '../../components/chat/GroupAvatar';
import MentionSuggestions from '../../components/chat/MentionSuggestions';
import ConfirmModal from '../../components/common/ConfirmModal';
import useChatGroups from '../../hooks/useChatGroups';
import { groupChatApi, getGroupPermissions } from '../../api/groupChatApi';
import { findMentionQuery, getMentionedIds, matchPeople } from '../../utils/mentions';
import Avatar from '../../components/common/Avatar';
import { usersApi } from '../../api/usersApi';
import { tasksApi } from '../../api/tasksApi';
import CreatePollModal from '../../components/collaboration/CreatePollModal';
import CreateNoteModal from '../../components/collaboration/CreateNoteModal';
import CreateProgressReportModal from '../../components/collaboration/CreateProgressReportModal';
import TaskTransferModal from '../../components/collaboration/TaskTransferModal';
import TaskDetailsModal from '../../components/tasks/TaskDetailsModal';
import {
  Plus,
  Smile,
  Mic,
  Send,
  FileText,
  Image as ImageIcon,
  X,
  Shield,
  Users,
  UsersRound,
  Info,
  MessageSquare,
  Video,
  Phone,
  Clock,
  Clock3,
  Loader2,
  Search,
  ChevronLeft,
  PanelLeftClose,
  PanelLeftOpen,
  BarChart2,
  CheckSquare,
  TrendingUp,
  ArrowRightLeft
} from 'lucide-react';
import { format, parseISO, isToday, isYesterday, isThisYear, isSameDay } from 'date-fns';
import { describeError } from '../../utils/notices';
import { formatFileSize } from '../../utils/fileSize';

const QUICK_EMOJIS = ['😀', '😂', '😍', '👍', '🙏', '🎉', '🔥', '🚀', '❤️', '✅', '👏', '💯', '🎯', '💡', '✨', '🙌'];

// WhatsApp-style Date Divider Label (Today, Yesterday, September 1, 2026, 14/08/2025)
const formatDayDividerLabel = (isoString) => {
  if (!isoString) return '';
  try {
    const d = typeof isoString === 'string' ? parseISO(isoString) : new Date(isoString);
    if (isNaN(d.getTime())) return '';
    if (isToday(d)) return 'Today';
    if (isYesterday(d)) return 'Yesterday';
    if (isThisYear(d)) return format(d, 'MMMM d, yyyy');
    return format(d, 'dd/MM/yyyy');
  } catch {
    return '';
  }
};

const formatConversationTime = (isoString) => {
  if (!isoString) return '';
  try {
    const d = typeof isoString === 'string' ? parseISO(isoString) : new Date(isoString);
    if (isNaN(d.getTime())) return '';
    if (isToday(d)) return format(d, 'h:mm a');
    if (isYesterday(d)) return 'Yesterday';
    if (isThisYear(d)) return format(d, 'MMM d');
    return format(d, 'dd/MM/yy');
  } catch {
    return '';
  }
};

const isDifferentDay = (d1, d2) => {
  if (!d1 || !d2) return true;
  try {
    const date1 = typeof d1 === 'string' ? parseISO(d1) : new Date(d1);
    const date2 = typeof d2 === 'string' ? parseISO(d2) : new Date(d2);
    if (isNaN(date1.getTime()) || isNaN(date2.getTime())) return true;
    return !isSameDay(date1, date2);
  } catch {
    return true;
  }
};

const COLLABORATION_TOOLS = [
  { dialog: 'poll', label: 'Poll', hint: 'Let people vote', icon: BarChart2 },
  { dialog: 'note', label: 'Note', hint: 'For you or for this chat', icon: FileText },
  { dialog: 'todo', label: 'To-do list', hint: 'A checklist to work through', icon: CheckSquare },
  { dialog: 'report', label: 'Progress report', hint: 'Where a task stands', icon: TrendingUp },
  { dialog: 'transfer', label: 'Task handover', hint: 'Ask someone to take over', icon: ArrowRightLeft }
];

const NO_PARAMS = new URLSearchParams();
const keepUrl = () => {};

/** All chats. With `groupId` it shows only that group, inside another page whose URL it leaves alone. */
const TeamChat = ({ groupId = null }) => {
  const isEmbedded = Boolean(groupId);
  const [urlParams, setUrlParams] = useSearchParams();
  const searchParams = isEmbedded ? NO_PARAMS : urlParams;
  const setSearchParams = isEmbedded ? keepUrl : setUrlParams;
  const { profile, isFounder, isAdmin, isFoundingAdvisor } = useAuth();
  const { isUserOnline, onlineCount } = usePresence();

  // All team users directory for avatar and profile enrichment
  const [usersList, setUsersList] = useState([]);
  useEffect(() => {
    usersApi.getUsers().then(setUsersList).catch((err) => console.error('Failed to load people:', err));
  }, []);

  const usersMap = useMemo(() => {
    const map = {};
    usersList.forEach(u => {
      if (u.id) map[u.id] = u;
      if (u.email) map[u.email.toLowerCase()] = u;
    });
    return map;
  }, [usersList]);

  // Role channel permissions (Founding Advisor can ONLY access Leadership chat)
  const isAdvisor = profile?.role === 'FOUNDING_ADVISOR' || Boolean(isFoundingAdvisor);
  const canAccessLeadership = isFounder || isAdmin || isAdvisor;
  const canAccessGeneral = !isAdvisor;

  // Chat Mode & Active Target
  // chatMode: 'channel' | 'direct' | 'group'
  const [chatMode, setChatMode] = useState(isEmbedded ? 'group' : 'channel');
  const defaultChannel = isAdvisor ? 'leadership' : 'general';
  const [activeChannel, setActiveChannel] = useState(defaultChannel);
  const [activeDirectConv, setActiveDirectConv] = useState(null);
  const activeDirectConvId = activeDirectConv?.id;
  const [activeGroupId, setActiveGroupId] = useState(groupId);

  // Direct conversations list & modal
  const [directConversations, setDirectConversations] = useState([]);
  const loadDirectConversationsRequestRef = useRef(0);
  const [isNewChatModalOpen, setIsNewChatModalOpen] = useState(false);

  // Group chats
  const [isCreateGroupOpen, setIsCreateGroupOpen] = useState(false);
  const [isGroupInfoOpen, setIsGroupInfoOpen] = useState(false);
  const {
    groups,
    status: groupsStatus,
    membersVersion: groupMembersVersion,
    reload: reloadGroups,
    markRead: markGroupRead
  } = useChatGroups({
    profileId: profile?.id,
    activeGroupId: chatMode === 'group' ? activeGroupId : null,
    onMessage: (msg) => {
      // The open group shows and announces its own messages.
      if (msg.sender_id === profile?.id || (chatMode === 'group' && activeGroupId === msg.group_id)) return;
      const group = groups.find((g) => g.id === msg.group_id);
      notificationService.notifyChatMessage({
        senderName: msg.mentions?.includes(profile?.id)
          ? `${msg.sender_name} mentioned you${group ? ` in ${group.name}` : ''}`
          : group ? `${msg.sender_name} in ${group.name}` : msg.sender_name,
        content: msg.content || msg.file_name || 'Sent a message',
        currentPath: window.location.pathname,
        messageId: msg.id
      });
    }
  });
  const activeGroup = useMemo(() => groups.find((g) => g.id === activeGroupId) || null, [groups, activeGroupId]);
  const isGroupMode = chatMode === 'group' && Boolean(activeGroupId);
  const canSendHere = !isGroupMode || !activeGroup || getGroupPermissions(activeGroup).canSend;
  // Names the open chat for typing signals, calls and stored files.
  const roomId = chatMode === 'direct'
    ? (activeDirectConv ? `dm_${activeDirectConv.id}` : null)
    : isGroupMode ? `group_${activeGroupId}` : activeChannel;

  // People who can be mentioned here: the group's participants, or everyone in the channel.
  const [groupMemberIds, setGroupMemberIds] = useState([]);
  useEffect(() => {
    if (!isGroupMode) return undefined;
    let isCurrent = true;
    setGroupMemberIds([]);
    groupChatApi.getMembers(activeGroupId)
      .then((members) => { if (isCurrent) setGroupMemberIds(members.map((m) => m.user_id)); })
      .catch((err) => console.error('Failed to load participants:', err));
    return () => { isCurrent = false; };
  }, [isGroupMode, activeGroupId, groupMembersVersion]);
  const mentionablePeople = useMemo(() => {
    if (chatMode === 'direct') return [];
    return usersList.filter((u) => u.is_active !== false && u.id !== profile?.id && (
      isGroupMode ? groupMemberIds.includes(u.id)
        : activeChannel === 'leadership' ? ['FOUNDER', 'ADMIN', 'FOUNDING_ADVISOR'].includes(u.role)
          : u.role !== 'FOUNDING_ADVISOR'
    ));
  }, [chatMode, isGroupMode, activeChannel, groupMemberIds, usersList, profile?.id]);

  // Ensure Founding Advisor is locked away from general channel if in channel mode
  useEffect(() => {
    if (isAdvisor && chatMode === 'channel' && activeChannel !== 'leadership') {
      setActiveChannel('leadership');
    }
  }, [isAdvisor, chatMode, activeChannel]);

  // Chat sidebar collapse/hide state & Mobile animated state
  const [isChatListOpen, setIsChatListOpen] = useState(true);
  const [isMobileChatOpen, setIsMobileChatOpen] = useState(true);
  const [chatSearchQuery, setChatSearchQuery] = useState('');

  // Messages & Composer State
  const [messages, setMessages] = useState([]);
  const [loading, setLoading] = useState(true);
  const [inputValue, setInputValue] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');

  // Collaboration Modals & Inspection State
  const [collaborationDialog, setCollaborationDialog] = useState(null); // 'poll' | 'note' | 'todo' | 'report' | 'transfer'
  const [taskToInspect, setTaskToInspect] = useState(null);

  const handleOpenTaskDetails = async (taskId) => {
    if (!taskId) return;
    try {
      setTaskToInspect(await tasksApi.getTaskById(taskId));
    } catch (err) {
      setError(describeError(err, 'The task could not be opened.'));
    }
  };

  // Replace the optimistic copy, unless Realtime already delivered the stored message.
  const settleOptimisticMessage = (optId, savedMsg) => {
    processedMsgIdsRef.current.add(savedMsg.id);
    setMessages(prev => prev.some(m => m.id === savedMsg.id)
      ? prev.filter(m => m.id !== optId)
      : prev.map(m => (m.id === optId ? savedMsg : m)));
  };

  /** Shows the message at once, stores it, and takes it back if that fails. Returns whether it was sent. */
  const deliverMessage = async ({ content, file = null, previewUrl = null, metadata = {}, mentions = [] }) => {
    const conversation = chatMode === 'direct' ? activeDirectConv : null;
    const optId = `opt-${crypto.randomUUID()}`;
    newlyArrivedIdsRef.current.add(optId);
    setMessages(prev => [...prev, {
      id: optId,
      content,
      sender_id: profile.id,
      sender_name: profile.full_name,
      sender_email: profile.email,
      sender_role: profile.role,
      file_url: previewUrl,
      file_name: file?.name,
      file_size: file?.size,
      file_type: file ? getAttachmentType(file) : null,
      metadata,
      mentions,
      created_at: new Date().toISOString(),
      isOptimistic: true
    }]);
    setTimeout(() => scrollToBottom(true, true), 20);

    try {
      const savedMsg = await sendRoomMessage({
        roomId,
        sender: profile,
        recipientId: conversation?.otherParticipant.id,
        content,
        file,
        mentions,
        metadata
      });
      settleOptimisticMessage(optId, savedMsg);
      if (conversation) showInConversationList(savedMsg);
      if (isGroupMode) reloadGroups();
      return true;
    } catch (err) {
      console.error('Failed to send message:', err);
      setError(err.message || 'The message could not be sent. Please try again.');
      setMessages(prev => prev.filter(m => m.id !== optId));
      return false;
    }
  };

  const showInConversationList = (msg) => setDirectConversations(prev => prev.map(c => (
    c.id === msg.conversation_id ? { ...c, lastMessageAt: msg.created_at, lastMessagePreview: msg.content } : c
  )));

  const collaborationDialogProps = {
    chat: {
      channel: chatMode === 'channel' ? activeChannel : null,
      conversation_id: chatMode === 'direct' ? activeDirectConv?.id : null,
      group_id: isGroupMode ? activeGroupId : null
    },
    onClose: () => setCollaborationDialog(null)
  };

  const postPoll = (poll) => deliverMessage({ content: `📊 Poll: ${poll.question}`, metadata: { type: 'poll', poll_id: poll.id, poll } });

  const postNote = (note, isShared) => {
    if (isShared) deliverMessage({ content: `📝 ${note.category === 'TODO' ? 'To-do list' : 'Note'}: ${note.title}`, metadata: { type: 'note', note_id: note.id, note } });
  };

  const postReport = (report, isShared) => {
    if (!isShared) return;
    deliverMessage({
      content: `📈 Progress report: ${report.task.title} (${report.progress_percentage}%)`,
      metadata: { type: 'task_progress_report', report_id: report.id, report }
    });
  };

  const postTransfer = (transfer, isShared) => {
    if (isShared) deliverMessage({ content: `🔄 Task handover: ${transfer.task.title}`, metadata: { type: 'task_transfer', transfer_id: transfer.id, transfer } });
  };

  // Global Call Notification Context (handles multi-route calls and ringing)
  const { startCall, joinCall, ongoingCalls, activeCall } = useCallNotification();
  const ongoingCall = ongoingCalls.find((call) => call.room_id === roomId);
  const [dismissedCallId, setDismissedCallId] = useState(null);
  const [isHistoryModalOpen, setIsHistoryModalOpen] = useState(false);

  // Live Typing Indicator State & Broadcast
  const [typingUsers, setTypingUsers] = useState({}); // { [email]: { name, time } }
  const typingTimeoutRef = useRef(null);
  const lastTypingBroadcastRef = useRef(0);
  const typingChannelRef = useRef(null);

  // Stable refs so global-inbox handler can access volatile state without
  // being in the global-inbox effect's dependency array (prevents re-subscribe
  // on every chatMode/conversation/usersMap change).
  const chatModeRef = useRef(chatMode);
  const activeDirectConvRef = useRef(activeDirectConv);
  const usersMapRef = useRef(usersMap);
  // The callback is declared later in this component; initialize the ref safely, then sync it after declaration.
  const loadDirectConversationsRef = useRef(null);
  useEffect(() => { chatModeRef.current = chatMode; }, [chatMode]);
  useEffect(() => { activeDirectConvRef.current = activeDirectConv; }, [activeDirectConv]);
  useEffect(() => { usersMapRef.current = usersMap; }, [usersMap]);

  // Pagination & Smart Scroll State
  const [hasMoreOlder, setHasMoreOlder] = useState(true);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const processedMsgIdsRef = useRef(new Set());
  const newlyArrivedIdsRef = useRef(new Set());
  // Ignore out-of-order responses when users switch chats before a fetch completes.
  const loadMessagesRequestRef = useRef(0);
  const loadOlderRequestRef = useRef(0);

  // Voice recording state
  const [isRecordingVoice, setIsRecordingVoice] = useState(false);

  // Attachment state
  const [selectedFile, setSelectedFile] = useState(null);
  const [attachmentPreview, setAttachmentPreview] = useState(null);
  const [isAttachMenuOpen, setIsAttachMenuOpen] = useState(false);
  const [isEmojiPickerOpen, setIsEmojiPickerOpen] = useState(false);

  const scrollContainerRef = useRef(null);
  const inputRef = useRef(null);
  const fileInputRef = useRef(null);
  const imageInputRef = useRef(null);
  const videoInputRef = useRef(null);
  const attachMenuRef = useRef(null);
  const emojiPickerRef = useRef(null);

  // Close menus on outside click
  useEffect(() => {
    const handleClickOutside = (e) => {
      if (attachMenuRef.current && !attachMenuRef.current.contains(e.target)) {
        setIsAttachMenuOpen(false);
      }
      if (emojiPickerRef.current && !emojiPickerRef.current.contains(e.target)) {
        setIsEmojiPickerOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Smart Scroll detection: Only auto-scroll if already near bottom or user forced
  const isNearBottom = useCallback(() => {
    const el = scrollContainerRef.current;
    if (!el) return true;
    return el.scrollHeight - el.scrollTop - el.clientHeight < 140;
  }, []);

  const scrollToBottom = useCallback((smooth = true, force = false) => {
    requestAnimationFrame(() => {
      if (force || isNearBottom()) {
        // Only the message list may move, not the page around it.
        const el = scrollContainerRef.current;
        el?.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
      }
    });
  }, [isNearBottom]);

  // Load Direct Conversations for Current User
  const loadDirectConversations = useCallback(async () => {
    const requestId = ++loadDirectConversationsRequestRef.current;
    if (!profile?.id) {
      setDirectConversations([]);
      return [];
    }

    try {
      const list = await directChatApi.getConversations(profile.id);
      if (requestId !== loadDirectConversationsRequestRef.current) return [];

      // Enrich otherParticipant details with usersMap if missing full_name/avatar
      const enriched = list.map(c => {
        const enrichedOther = usersMap[c.otherParticipant?.id] || c.otherParticipant;
        return {
          ...c,
          otherParticipant: {
            ...c.otherParticipant,
            ...enrichedOther
          }
        };
      });
      setDirectConversations(enriched);
      return enriched;
    } catch (err) {
      if (requestId === loadDirectConversationsRequestRef.current) {
        console.error('Failed to load direct conversations:', err);
      }
      return [];
    }
  }, [profile?.id, usersMap]);

  // Sync only after the callback's const binding has been initialized.
  useEffect(() => {
    loadDirectConversationsRef.current = loadDirectConversations;
  }, [loadDirectConversations]);

  useEffect(() => {
    loadDirectConversations();
  }, [loadDirectConversations]);

  // Open a group from its link (?group=<id>) once the group list is known.
  const groupParam = searchParams.get('group');
  useEffect(() => {
    if (!groupParam || groupsStatus !== 'ready') return;
    if (groups.some(g => g.id === groupParam)) {
      if (chatMode !== 'group' || activeGroupId !== groupParam) handleSelectGroup(groupParam);
    } else {
      setError('This group does not exist or you are not a member of it.');
      setSearchParams({}, { replace: true });
    }
    // Only a new link or the first list load may switch chats; list refreshes must not.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groupParam, groupsStatus]);

  // Removed from the open group (by an admin or in another tab): stop showing it.
  useEffect(() => {
    if (isEmbedded || chatMode !== 'group' || groupsStatus !== 'ready' || activeGroup) return;
    setIsGroupInfoOpen(false);
    handleSelectChannel(defaultChannel);
    setError('That group was deleted or you are no longer a participant.');
    // The handlers are new on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isEmbedded, chatMode, groupsStatus, activeGroup]);

  // Handle URL query parameters (e.g. ?dm=userId or ?channel=leadership)
  useEffect(() => {
    const dmUserId = searchParams.get('dm');
    const channelParam = searchParams.get('channel');

    if (dmUserId && profile?.id && dmUserId !== profile.id && usersList.length > 0) {
      const targetUser = usersList.find(u => u.id === dmUserId);
      if (targetUser) {
        handleStartChatWithMember(targetUser);
      }
    } else if (channelParam) {
      if (channelParam === 'leadership' && canAccessLeadership) {
        setChatMode('channel');
        setActiveChannel('leadership');
        setActiveDirectConv(null);
        setActiveGroupId(null);
      } else if (channelParam === 'general' && canAccessGeneral) {
        setChatMode('channel');
        setActiveChannel('general');
        setActiveDirectConv(null);
        setActiveGroupId(null);
      }
    }
    // The handlers are new on every render; only a new link may switch chats.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams, profile?.id, usersList, canAccessLeadership, canAccessGeneral]);

  // Load Messages for Active Channel or Active Direct Conversation
  const loadMessages = useCallback(async () => {
    const requestId = ++loadMessagesRequestRef.current;
    try {
      setLoading(true);
      processedMsgIdsRef.current.clear();
      newlyArrivedIdsRef.current.clear();

      let list = [];
      if (chatMode === 'channel') {
        list = await chatApi.getMessages(50, null, activeChannel);
      } else if (chatMode === 'direct' && activeDirectConvId) {
        list = await directChatApi.getMessages(activeDirectConvId, { limit: 50 });
      } else if (chatMode === 'group' && activeGroupId) {
        list = await chatApi.getMessages(50, null, 'group', activeGroupId);
      }

      // A slower response for a previously selected chat must never replace
      // the messages for the conversation currently on screen.
      if (requestId !== loadMessagesRequestRef.current) return;

      if (chatMode === 'direct' && activeDirectConvId && profile?.id) {
        await directChatApi.markAsRead(activeDirectConvId, profile.id);
        if (requestId !== loadMessagesRequestRef.current) return;
        setDirectConversations(prev =>
          prev.map(c => c.id === activeDirectConvId ? { ...c, unreadCount: 0 } : c)
        );
      }

      if (chatMode === 'group' && activeGroupId) markGroupRead(activeGroupId);

      list.forEach(m => processedMsgIdsRef.current.add(m.id));
      setMessages(list);
      setHasMoreOlder(list.length >= 50);
    } catch (err) {
      if (requestId === loadMessagesRequestRef.current) {
        console.error('Failed to load chat messages:', err);
        // Never leave the previous chat's messages under this chat's title.
        setMessages([]);
        setHasMoreOlder(false);
        setError('Messages could not be loaded. Check your connection and open the chat again.');
      }
    } finally {
      if (requestId === loadMessagesRequestRef.current) {
        setLoading(false);
      }
    }
  }, [chatMode, activeChannel, activeDirectConvId, activeGroupId, profile?.id, markGroupRead]);

  useEffect(() => {
    loadOlderRequestRef.current += 1;
    setLoadingOlder(false);
  }, [chatMode, activeChannel, activeDirectConv?.id, activeGroupId]);

  const loadOlderMessages = async () => {
    if (loadingOlder || messages.length === 0) return;
    const requestId = ++loadOlderRequestRef.current;
    setLoadingOlder(true);
    try {
      const oldestDate = messages[0]?.created_at;
      let olderList = [];

      if (chatMode === 'channel') {
        olderList = await chatApi.getMessages(50, oldestDate, activeChannel);
      } else if (chatMode === 'direct' && activeDirectConv) {
        olderList = await directChatApi.getMessages(activeDirectConv.id, { limit: 50, before: oldestDate });
      } else if (chatMode === 'group' && activeGroupId) {
        olderList = await chatApi.getMessages(50, oldestDate, 'group', activeGroupId);
      }

      if (requestId !== loadOlderRequestRef.current) return;

      if (olderList.length < 50) {
        setHasMoreOlder(false);
      }
      if (olderList.length > 0) {
        setMessages(prev => {
          const existingIds = new Set(prev.map(m => m.id));
          const newOlder = olderList.filter(m => !existingIds.has(m.id));
          newOlder.forEach(m => processedMsgIdsRef.current.add(m.id));
          return [...newOlder, ...prev];
        });
      }
    } catch (err) {
      setError(describeError(err, 'Older messages could not be loaded.'));
    } finally {
      if (requestId === loadOlderRequestRef.current) {
        setLoadingOlder(false);
      }
    }
  };

  const broadcastTyping = useCallback((isTyping) => {
    typingChannelRef.current?.send('typing', { id: profile?.id, name: profile?.full_name, isTyping });
  }, [profile?.id, profile?.full_name]);

  // Only people in this chat can join its private topic.
  useEffect(() => {
    setTypingUsers({});
    if (!roomId || !profile?.id) return undefined;
    const typingChannel = openPrivateChannel(`chat:${roomId}`, {
      listen: (channel) => channel.on('broadcast', { event: 'typing' }, ({ payload }) => {
        if (!payload?.id || payload.id === profile.id) return;
        setTypingUsers(({ [payload.id]: _previous, ...others }) => (
          payload.isTyping ? { ...others, [payload.id]: { name: payload.name, time: Date.now() } } : others
        ));
      })
    });
    typingChannelRef.current = typingChannel;
    return () => {
      typingChannelRef.current = null;
      typingChannel.close();
    };
  }, [roomId, profile?.id]);

  const handleInputChange = (val) => {
    setInputValue(val);
    const now = Date.now();
    if (now - lastTypingBroadcastRef.current > 1500) {
      lastTypingBroadcastRef.current = now;
      broadcastTyping(true);
    }

    if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
    typingTimeoutRef.current = setTimeout(() => {
      broadcastTyping(false);
    }, 2500);
  };

  // Clean stale typing users after 3s
  useEffect(() => {
    const interval = setInterval(() => {
      const now = Date.now();
      setTypingUsers(prev => {
        let changed = false;
        const next = { ...prev };
        Object.keys(next).forEach(k => {
          if (now - next[k].time > 3200) {
            delete next[k];
            changed = true;
          }
        });
        return changed ? next : prev;
      });
    }, 1500);
    return () => clearInterval(interval);
  }, []);

  // Mobile Back button smooth close handler
  const handleMobileBack = () => setIsMobileChatOpen(false);

  // Channel & Conversation Switchers
  const handleSelectChannel = (channelId) => {
    setChatMode('channel');
    setActiveChannel(channelId);
    setActiveDirectConv(null);
    setActiveGroupId(null);
    setIsMobileChatOpen(true);
    setInputValue('');
    setError('');
    removeAttachment();
    setSearchParams(channelId === 'leadership' ? { channel: 'leadership' } : {});
  };

  const handleSelectGroup = (groupId) => {
    setChatMode('group');
    setActiveGroupId(groupId);
    setActiveDirectConv(null);
    setIsMobileChatOpen(true);
    setInputValue('');
    setError('');
    removeAttachment();
    setSearchParams({ group: groupId });
  };

  const handleGroupCreated = async (groupId) => {
    await reloadGroups();
    handleSelectGroup(groupId);
  };

  const handleSelectDirectConversation = async (conv) => {
    setChatMode('direct');
    setActiveGroupId(null);
    setActiveDirectConv(conv);
    setIsMobileChatOpen(true);
    setInputValue('');
    setError('');
    removeAttachment();
    if (conv.otherParticipant?.id) {
      setSearchParams({ dm: conv.otherParticipant.id });
    }

    if (profile?.id) {
      await directChatApi.markAsRead(conv.id, profile.id);
      setDirectConversations(prev =>
        prev.map(c => c.id === conv.id ? { ...c, unreadCount: 0 } : c)
      );
    }
  };

  const handleStartChatWithMember = async (member) => {
    if (!profile?.id || !member?.id) return;
    try {
      setLoading(true);
      const conv = await directChatApi.getOrCreateConversation(profile.id, member.id);
      const formattedConv = {
        ...conv,
        otherParticipant: {
          ...conv.otherParticipant,
          ...member
        }
      };

      setDirectConversations(prev => {
        const existingIdx = prev.findIndex(c => c.id === conv.id);
        if (existingIdx !== -1) {
          const updated = [...prev];
          updated[existingIdx] = formattedConv;
          return updated;
        }
        return [formattedConv, ...prev];
      });

      await handleSelectDirectConversation(formattedConv);
    } catch (err) {
      console.error('Failed to open direct conversation:', err);
      setError('Unable to open direct chat. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  // Real-time Subscriptions (Channel + Direct Messages)
  useEffect(() => {
    notificationService.setForegroundState(true);

    const handleVisibilityChange = () => {
      notificationService.setForegroundState(!document.hidden);
      if (!document.hidden && isGroupMode) markGroupRead(activeGroupId);
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    loadMessages();

    let rtChannel = null;
    if (supabase && roomId) {
      const isDirect = chatMode === 'direct';
      const table = isDirect ? 'direct_messages' : 'messages';
      const filter = isDirect
        ? `conversation_id=eq.${activeDirectConv.id}`
        : isGroupMode ? `group_id=eq.${activeGroupId}` : `channel=eq.${activeChannel}`;

      const handleInsert = ({ new: newMsg }) => {
        if (processedMsgIdsRef.current.has(newMsg.id)) return;
        processedMsgIdsRef.current.add(newMsg.id);
        newlyArrivedIdsRef.current.add(newMsg.id);
        setMessages(prev => {
          const optIndex = prev.findIndex(
            m => m.isOptimistic && m.sender_id === newMsg.sender_id && m.content === newMsg.content
          );
          return optIndex === -1 ? [...prev, newMsg] : prev.map((m, i) => (i === optIndex ? newMsg : m));
        });
        setTimeout(() => scrollToBottom(true, false), 40);

        if (isDirect) showInConversationList(newMsg);
        if (newMsg.sender_id === profile?.id) return;
        if (isDirect) {
          directChatApi.markAsRead(activeDirectConv.id, profile.id);
          return;
        }
        if (isGroupMode && !document.hidden) markGroupRead(activeGroupId);
        notificationService.notifyChatMessage({
          senderName: newMsg.mentions?.includes(profile?.id) ? `${newMsg.sender_name} mentioned you` : newMsg.sender_name,
          content: newMsg.content,
          currentPath: window.location.pathname,
          messageId: newMsg.id
        });
      };

      rtChannel = supabase
        // A unique name: supabase.channel() would return the previous chat's channel while it closes.
        .channel(`messages-${roomId}-${crypto.randomUUID()}`)
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table, filter }, handleInsert)
        .on('postgres_changes', { event: 'UPDATE', schema: 'public', table, filter }, ({ new: updatedMsg }) => {
          setMessages(prev => prev.map(m => (m.id === updatedMsg.id ? { ...m, ...updatedMsg } : m)));
        })
        // Delete events carry only the primary key, so a filter would drop them all.
        .on('postgres_changes', { event: 'DELETE', schema: 'public', table }, ({ old }) => {
          processedMsgIdsRef.current.delete(old.id);
          setMessages(prev => prev.filter(m => m.id !== old.id));
        })
        .subscribe();
    }

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      if (rtChannel) supabase.removeChannel(rtChannel);
      if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
      notificationService.setForegroundState(false);
    };
    // roomId stands for the chat mode and the open channel, group or conversation.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomId, profile?.id, loadMessages, scrollToBottom, markGroupRead]);

  // Direct messages for conversations that are not open. Kept apart from the open chat's
  // subscription so that switching chats never re-subscribes it; handlers read current state
  // through refs.
  useEffect(() => {
    if (!supabase || !profile?.id) return;

    const userId = profile.id;
    const topic = `global-direct-inbox-${userId}`;

    // Ensure no stale channel with this topic is left in the SDK's registry
    // before we create a fresh one.  supabase.channel() would return the old
    // instance if we didn't remove it first.
    const stale = supabase.getChannels().find(c => c.topic === `realtime:${topic}`);
    if (stale) {
      supabase.removeChannel(stale);
    }

    const globalDirectChannel = supabase
      .channel(topic)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'direct_messages'
        },
        (payload) => {
          if (!payload.new) return;
          const msg = payload.new;
          // Only act on messages addressed to the currently authenticated user
          if (msg.recipient_id !== userId) return;

          // Read volatile state through refs — no extra effect dependencies needed
          const currentChatMode = chatModeRef.current;
          const currentActiveDirectConv = activeDirectConvRef.current;
          const currentUsersMap = usersMapRef.current;
          const currentLoadDirectConversations = loadDirectConversationsRef.current;

          // Only notify when the message belongs to a conversation not currently open
          if (currentChatMode !== 'direct' || currentActiveDirectConv?.id !== msg.conversation_id) {
            setDirectConversations(prev => {
              const exists = prev.some(c => c.id === msg.conversation_id);
              if (!exists) {
                currentLoadDirectConversations?.();
                return prev;
              }
              return prev.map(c =>
                c.id === msg.conversation_id
                  ? {
                      ...c,
                      lastMessageAt: msg.created_at,
                      lastMessagePreview: msg.content || msg.file_name || 'Attachment',
                      unreadCount: (c.unreadCount || 0) + 1
                    }
                  : c
              );
            });

            // System notification via the notification service
            const senderInfo = currentUsersMap[msg.sender_id];
            notificationService.notifyChatMessage({
              senderName: senderInfo?.full_name || 'Team Member',
              content: msg.content || msg.file_name || 'Sent you a private message',
              currentPath: window.location.pathname,
              messageId: msg.id
            });
          }
        }
      )
      .subscribe((status, err) => {
        if (err) {
          console.warn('[GlobalInbox] Subscription error:', err);
        }
      });

    return () => {
      if (supabase) {
        supabase.removeChannel(globalDirectChannel);
      }
    };
  }, [profile?.id]); // ← only re-subscribe when authenticated user changes

  useEffect(() => {
    if (!loading) {
      scrollToBottom(false, true);
    }
  }, [loading, chatMode, activeChannel, activeDirectConv?.id, activeGroupId, scrollToBottom]);

  // File Upload Handlers
  const handleFileSelect = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const isVideo = file.type.startsWith('video/') || /\.(mp4|webm|mov|avi|mkv)$/i.test(file.name);
    const isImage = file.type.startsWith('image/');
    const maxLimit = isVideo ? 50 * 1024 * 1024 : (isImage ? 10 * 1024 * 1024 : 25 * 1024 * 1024);

    if (file.size > maxLimit) {
      setError(`File is too large (Limit: ${Math.round(maxLimit / (1024 * 1024))}MB).`);
      if (fileInputRef.current) fileInputRef.current.value = '';
      if (imageInputRef.current) imageInputRef.current.value = '';
      if (videoInputRef.current) videoInputRef.current.value = '';
      return;
    }

    setSelectedFile(file);
    setIsAttachMenuOpen(false);
    setError('');

    if (isImage) {
      const reader = new FileReader();
      reader.onload = () => {
        setAttachmentPreview({
          url: reader.result,
          name: file.name,
          size: file.size,
          type: 'image'
        });
      };
      reader.readAsDataURL(file);
    } else if (isVideo) {
      setAttachmentPreview({
        url: URL.createObjectURL(file),
        name: file.name,
        size: file.size,
        type: 'video'
      });
    } else {
      setAttachmentPreview({
        url: null,
        name: file.name,
        size: file.size,
        type: 'document'
      });
    }

    inputRef.current?.focus();
  };

  const clearAttachment = () => {
    setSelectedFile(null);
    setAttachmentPreview(null);
    for (const ref of [fileInputRef, imageInputRef, videoInputRef]) {
      if (ref.current) ref.current.value = '';
    }
  };

  const removeAttachment = () => {
    if (attachmentPreview?.url?.startsWith('blob:')) URL.revokeObjectURL(attachmentPreview.url);
    clearAttachment();
  };

  const handleSendMessage = async (e) => {
    if (e) e.preventDefault();
    if ((!inputValue.trim() && !selectedFile) || sending) return;

    const content = inputValue.trim();
    const file = selectedFile;
    const previewUrl = attachmentPreview?.url || null;

    broadcastTyping(false);
    if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
    setInputValue('');
    setMention(null);
    // The preview address stays valid: the message on screen uses it until the stored one arrives.
    clearAttachment();
    setError('');
    setIsEmojiPickerOpen(false);

    setSending(true);
    const isSent = await deliverMessage({
      content: content || file.name, file, previewUrl, mentions: getMentionedIds(content, mentionablePeople)
    });
    if (previewUrl?.startsWith('blob:')) URL.revokeObjectURL(previewUrl);
    // Give the text back so nothing has to be typed twice.
    if (!isSent) setInputValue(prev => prev || content);
    setSending(false);
    setTimeout(() => scrollToBottom(true, false), 40);
  };

  const handleSendVoice = async (audioFile, duration) => {
    setIsRecordingVoice(false);
    const previewUrl = URL.createObjectURL(audioFile);
    await deliverMessage({ content: `Voice message (${Math.round(duration)}s)`, file: audioFile, previewUrl });
    URL.revokeObjectURL(previewUrl);
  };

  // Mentions: { start, query, index } while a name is being typed after "@"
  const [mention, setMention] = useState(null);
  const mentionMatches = useMemo(
    () => (mention ? matchPeople(mentionablePeople, mention.query) : []),
    [mention, mentionablePeople]
  );
  const activeMention = mentionMatches[Math.min(mention?.index ?? 0, mentionMatches.length - 1)];
  const updateMention = (text, caret) => {
    const found = findMentionQuery(text, caret);
    setMention(found && { ...found, index: 0 });
  };
  const insertMention = (person) => {
    const before = `${inputValue.slice(0, mention.start)}@${person.full_name} `;
    const after = inputValue.slice(mention.start + 1 + mention.query.length);
    setInputValue(before + after);
    setMention(null);
    requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.setSelectionRange(before.length, before.length);
    });
  };

  const handleKeyDown = (e) => {
    if (mentionMatches.length > 0) {
      const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
      if (step || e.key === 'Enter' || e.key === 'Tab' || e.key === 'Escape') {
        e.preventDefault();
        if (step) setMention({ ...mention, index: (mention.index + step + mentionMatches.length) % mentionMatches.length });
        else if (e.key === 'Escape') setMention(null);
        else insertMention(activeMention);
        return;
      }
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSendMessage();
    }
  };

  const addEmoji = (emoji) => {
    setInputValue(prev => prev + emoji);
    inputRef.current?.focus();
  };

  const [messageToDelete, setMessageToDelete] = useState(null);
  const [isDeletingMessage, setIsDeletingMessage] = useState(false);
  const handleDeleteMessage = async () => {
    setIsDeletingMessage(true);
    try {
      await (chatMode === 'direct' ? directChatApi : chatApi).deleteMessage(messageToDelete.id);
      setMessages(prev => prev.filter(m => m.id !== messageToDelete.id));
      if (chatMode === 'direct') loadDirectConversations();
    } catch (err) {
      setError(describeError(err, 'The message could not be deleted.'));
    } finally {
      setIsDeletingMessage(false);
      setMessageToDelete(null);
    }
  };

  const handleStartCall = async (callType) => {
    if (ongoingCall) {
      joinCall(ongoingCall);
      return;
    }
    const roomTitle = chatMode === 'direct'
      ? `Call with ${activeDirectConv.otherParticipant.full_name}`
      : isGroupMode
        ? activeGroup?.name || 'Group call'
        : (activeChannel === 'leadership' ? 'Leadership Council' : 'Team Chat');
    try {
      await startCall({ callType, roomId, roomTitle });
    } catch (err) {
      setError(describeError(err, 'The call could not be started.'));
    }
  };

  const getMentionedPeople = (msg) => (msg.mentions?.length ? msg.mentions.map((id) => usersMap[id]).filter(Boolean) : undefined);

  // Filtered direct conversations
  const filteredDirectConversations = useMemo(() => {
    const q = chatSearchQuery.trim().toLowerCase();
    if (!q) return directConversations;
    return directConversations.filter(c => {
      const name = (c.otherParticipant?.full_name || '').toLowerCase();
      const email = (c.otherParticipant?.email || '').toLowerCase();
      const preview = (c.lastMessagePreview || '').toLowerCase();
      return name.includes(q) || email.includes(q) || preview.includes(q);
    });
  }, [directConversations, chatSearchQuery]);

  const filteredGroups = useMemo(() => {
    const q = chatSearchQuery.trim().toLowerCase();
    if (!q) return groups;
    return groups.filter(g => `${g.name} ${g.description} ${g.last_message_preview}`.toLowerCase().includes(q));
  }, [groups, chatSearchQuery]);

  const getGroupPreview = (group) => {
    if (!group.last_message_preview) return `${group.member_count} participants`;
    const sender = group.last_message_sender_id === profile?.id
      ? 'You'
      : usersMap[group.last_message_sender_id]?.full_name?.split(' ')[0];
    return sender ? `${sender}: ${group.last_message_preview}` : group.last_message_preview;
  };

  // Active Chat Titles & Presence
  const isDirectMode = chatMode === 'direct' && Boolean(activeDirectConv);
  const isLeadershipActive = chatMode === 'channel' && activeChannel === 'leadership';

  const otherPerson = activeDirectConv?.otherParticipant;
  const isOtherOnline = otherPerson ? (isUserOnline(otherPerson.id) || isUserOnline(otherPerson.email)) : false;

  const currentChatTitle = isDirectMode
    ? (otherPerson?.full_name || 'Team Member')
    : isGroupMode
      ? (activeGroup?.name || 'Group')
      : (isLeadershipActive ? 'Leadership Council' : 'Team Chat');

  const currentChatSubtitle = isDirectMode
    ? (isOtherOnline ? 'Active Now • Online' : 'Offline')
    : isGroupMode
      ? `${activeGroup?.member_count || 0} participants${activeGroup?.description ? ` • ${activeGroup.description}` : ''}`
      : (isLeadershipActive ? '' : `Company HQ • All Members • ${onlineCount} online`);

  const getRoleBadge = (role) => {
    switch (role) {
      case 'FOUNDER':
        return 'bg-amber-950/80 text-amber-300 border-amber-800';
      case 'ADMIN':
        return 'bg-blue-950/80 text-blue-300 border-blue-800';
      case 'FOUNDING_ADVISOR':
        return 'bg-purple-950/80 text-purple-300 border-purple-800';
      default:
        return 'bg-neutral-800 text-neutral-300 border-neutral-700';
    }
  };

  const getRoleLabel = (role) => {
    switch (role) {
      case 'FOUNDER':
        return 'Founder';
      case 'ADMIN':
        return 'Admin';
      case 'FOUNDING_ADVISOR':
        return 'Advisor';
      default:
        return 'Member';
    }
  };

  return (
    <div className={`${isEmbedded ? 'h-[75vh] min-h-[26rem] max-md:mb-16' : 'h-[calc(100vh-6.5rem)]'} flex bg-neutral-950 rounded-2xl md:rounded-3xl border border-neutral-800 overflow-hidden shadow-2xl relative transition-all duration-300`}>
      {/* Hidden File Inputs */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv,.json,.zip"
        onChange={handleFileSelect}
        className="hidden"
      />
      <input
        ref={imageInputRef}
        type="file"
        accept="image/*"
        onChange={handleFileSelect}
        className="hidden"
      />
      <input
        ref={videoInputRef}
        type="file"
        accept="video/mp4,video/webm,video/quicktime"
        onChange={handleFileSelect}
        className="hidden"
      />

      {/* ─────────────────────────────────────────────────────────────────────────
          LEFT PANE: WhatsApp Conversation & Channel Selector (Available to ALL members)
          ───────────────────────────────────────────────────────────────────────── */}
      <div
        className={`bg-black flex flex-col shrink-0 overflow-hidden transition-all duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] ${
          isChatListOpen
            ? 'w-full md:w-80 opacity-100 translate-x-0 border-r border-neutral-800'
            : 'w-0 opacity-0 -translate-x-4 pointer-events-none border-r-0'
        } ${isEmbedded ? 'hidden' : isMobileChatOpen ? 'hidden md:flex' : 'flex'}`}
      >
        <div className="w-full md:w-80 flex flex-col h-full shrink-0">
          {/* Top Header with Close / Hide Toggle Button & New Chat Action */}
          <div className="p-4 border-b border-neutral-800 flex items-center justify-between">
            <div className="flex items-center gap-3 min-w-0">
              <Avatar
                src={profile?.avatar_url}
                name={profile?.full_name}
                size="md"
                rounded="rounded-2xl"
              />
              <div className="min-w-0">
                <h2 className="text-base font-bold text-white tracking-tight truncate">Chats</h2>
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setIsNewChatModalOpen(true)}
                className="p-1.5 rounded-lg bg-blue-600/20 text-blue-400 hover:bg-blue-600/30 border border-blue-500/30 transition cursor-pointer flex items-center gap-1 text-xs font-semibold"
                title="Start New Direct Message"
              >
                <Plus className="w-4 h-4" />
                <span className="text-[11px]">Chat</span>
              </button>
              <button
                type="button"
                onClick={() => setIsCreateGroupOpen(true)}
                disabled={groupsStatus === 'unavailable'}
                className="p-1.5 rounded-lg bg-violet-600 text-always-white hover:bg-violet-500 border border-violet-500 transition cursor-pointer flex items-center gap-1 text-[11px] font-semibold whitespace-nowrap disabled:opacity-40 disabled:cursor-not-allowed"
                title={groupsStatus === 'unavailable' ? 'Group chat needs a database update first' : 'Create a group'}
              >
                <Plus className="w-4 h-4" />
                <span>New Group</span>
              </button>

              <button
                type="button"
                onClick={() => setIsChatListOpen(false)}
                className="p-1.5 text-neutral-400 hover:text-white rounded-lg hover:bg-neutral-800 transition cursor-pointer hidden md:flex"
                title="Hide Chats Panel"
              >
                <PanelLeftClose className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Search Bar */}
          <div className="p-3 border-b border-neutral-800/80">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-neutral-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={chatSearchQuery}
                onChange={(e) => setChatSearchQuery(e.target.value)}
                placeholder="Search chats and contacts..."
                className="w-full pl-8 pr-3 py-1.5 bg-neutral-900 border border-neutral-800 rounded-xl text-xs text-white placeholder:text-neutral-500 outline-none focus:border-neutral-700 transition"
              />
            </div>
          </div>

          {/* Channel / Conversation Items List */}
          <div className="flex-1 overflow-y-auto p-2 space-y-3">
            {/* 1. CHANNELS SECTION */}
            <div className="space-y-1">
              <div className="px-3 pt-1 pb-1 text-[10px] font-bold uppercase tracking-wider text-neutral-500">
                Channels
              </div>

              {/* Team Chat (General) */}
              {canAccessGeneral && (!chatSearchQuery || 'team chat general company hq all members'.toLowerCase().includes(chatSearchQuery.toLowerCase())) && (
                <button
                  type="button"
                  onClick={() => handleSelectChannel('general')}
                  className={`w-full p-2.5 rounded-2xl flex items-center gap-3 transition-all duration-200 text-left cursor-pointer ${
                    chatMode === 'channel' && activeChannel === 'general'
                      ? 'bg-neutral-900 border border-neutral-700 text-white shadow-md'
                      : 'hover:bg-neutral-900/50 text-neutral-300 border border-transparent'
                  }`}
                >
                  <div className="w-10 h-10 rounded-2xl bg-emerald-950/60 border border-emerald-800/80 flex items-center justify-center text-emerald-400 shrink-0">
                    <Users className="w-5 h-5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-white truncate">Team Chat</span>
                      <span className="text-[10px] text-emerald-400 font-medium">All Team</span>
                    </div>
                    <p className="text-[11px] text-neutral-400 truncate mt-0.5">
                      Company HQ • All Members
                    </p>
                  </div>
                </button>
              )}

              {/* Leadership Chat (Founder, Admin, Founding Advisor) */}
              {canAccessLeadership && (!chatSearchQuery || 'leadership council chat executive founder admin advisor'.toLowerCase().includes(chatSearchQuery.toLowerCase())) && (
                <button
                  type="button"
                  onClick={() => handleSelectChannel('leadership')}
                  className={`w-full p-2.5 rounded-2xl flex items-center gap-3 transition-all duration-200 text-left cursor-pointer ${
                    chatMode === 'channel' && activeChannel === 'leadership'
                      ? 'bg-neutral-900 border border-amber-800/80 text-white shadow-md'
                      : 'hover:bg-neutral-900/50 text-neutral-300 border border-transparent'
                  }`}
                >
                  <div className="w-10 h-10 rounded-2xl bg-amber-950/60 border border-amber-800/80 flex items-center justify-center text-amber-400 shrink-0">
                    <Shield className="w-5 h-5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <span className="text-xs font-bold text-white truncate">Leadership Chat</span>
                  </div>
                </button>
              )}
            </div>

            {/* 2. GROUPS SECTION */}
            <section className="space-y-1" aria-label="Groups">
              <div className="px-3 pt-2 pb-1 text-[10px] font-bold uppercase tracking-wider text-neutral-500">
                Groups {groups.length > 0 && `(${groups.length})`}
              </div>

              {groupsStatus === 'loading' && (
                <div className="space-y-1" role="status" aria-label="Loading groups">
                  {[0, 1].map(i => <div key={i} className="h-14 rounded-2xl bg-neutral-900/60 animate-pulse" />)}
                </div>
              )}
              {groupsStatus === 'unavailable' && (
                <p className="px-3 py-2 text-[11px] leading-relaxed text-neutral-500">
                  Group chat will appear here once the workspace database has been updated.
                </p>
              )}
              {groupsStatus === 'error' && (
                <div className="px-3 py-2 text-[11px] text-red-300">
                  Groups could not be loaded.{' '}
                  <button type="button" onClick={reloadGroups} className="font-semibold underline cursor-pointer">Try again</button>
                </div>
              )}
              {groupsStatus === 'ready' && filteredGroups.length === 0 && (
                <div className="p-4 my-1 space-y-2 rounded-xl bg-neutral-900/30 border border-neutral-800/60 text-center">
                  <UsersRound className="w-5 h-5 mx-auto text-neutral-600" />
                  <p className="text-[11px] text-neutral-400">{chatSearchQuery ? 'No matching groups' : 'No groups yet'}</p>
                  {!chatSearchQuery && (
                    <button type="button" onClick={() => setIsCreateGroupOpen(true)} className="px-3 py-1 rounded-lg bg-violet-600/20 text-violet-300 hover:bg-violet-600/30 text-[11px] font-semibold border border-violet-500/30 transition cursor-pointer">
                      Create a group
                    </button>
                  )}
                </div>
              )}
              {filteredGroups.map(group => {
                const isSelected = isGroupMode && activeGroupId === group.id;
                return (
                  <button
                    key={group.id}
                    type="button"
                    onClick={() => handleSelectGroup(group.id)}
                    aria-current={isSelected ? 'true' : undefined}
                    className={`w-full p-2.5 rounded-2xl flex items-center gap-3 transition-all duration-200 text-left cursor-pointer ${
                      isSelected
                        ? 'bg-neutral-900 border border-violet-500/50 text-white shadow-md'
                        : 'hover:bg-neutral-900/50 text-neutral-300 border border-transparent'
                    }`}
                  >
                    <GroupAvatar src={group.avatar_url} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-xs font-bold text-white truncate">{group.name}</span>
                        <span className="text-[10px] text-neutral-500 shrink-0 font-mono">{formatConversationTime(group.last_message_at)}</span>
                      </div>
                      <div className="flex items-center justify-between gap-2 mt-0.5">
                        <p className="text-[11px] text-neutral-400 truncate">{getGroupPreview(group)}</p>
                        {group.unread_mentions > 0 && (
                          <span className="ml-auto shrink-0 text-xs font-bold text-violet-300" title="You were mentioned" aria-label="You were mentioned">@</span>
                        )}
                        {group.unread_count > 0 && (
                          <span className="px-1.5 rounded-full text-[10px] font-bold bg-violet-600 text-always-white shrink-0" aria-label={`${group.unread_count} unread`}>
                            {group.unread_count > 99 ? '99+' : group.unread_count}
                          </span>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })}
            </section>

            {/* 3. DIRECT MESSAGES SECTION */}
            <div className="space-y-1">
              <div className="flex items-center justify-between px-3 pt-2 pb-1">
                <span className="text-[10px] font-bold uppercase tracking-wider text-neutral-500">
                  Direct Messages {directConversations.length > 0 && `(${directConversations.length})`}
                </span>
                <button
                  type="button"
                  onClick={() => setIsNewChatModalOpen(true)}
                  className="text-[10px] font-bold text-blue-400 hover:text-blue-300 flex items-center gap-1 transition cursor-pointer"
                >
                  <Plus className="w-3 h-3" />
                  <span>New Chat</span>
                </button>
              </div>

              {filteredDirectConversations.length === 0 ? (
                <div className="p-4 rounded-xl bg-neutral-900/30 border border-neutral-800/60 text-center space-y-2 my-1">
                  <MessageSquare className="w-5 h-5 mx-auto text-neutral-600" />
                  <p className="text-[11px] text-neutral-400">
                    {chatSearchQuery ? 'No matching conversations' : 'No direct messages yet'}
                  </p>
                  <button
                    type="button"
                    onClick={() => setIsNewChatModalOpen(true)}
                    className="px-3 py-1 rounded-lg bg-blue-600/20 text-blue-400 hover:bg-blue-600/30 text-[11px] font-semibold border border-blue-500/30 transition cursor-pointer"
                  >
                    Start a conversation
                  </button>
                </div>
              ) : (
                filteredDirectConversations.map((conv) => {
                  const other = conv.otherParticipant;
                  const isOnline = other ? (isUserOnline(other.id) || isUserOnline(other.email)) : false;
                  const isSelected = chatMode === 'direct' && activeDirectConv?.id === conv.id;

                  return (
                    <button
                      key={conv.id}
                      type="button"
                      onClick={() => handleSelectDirectConversation(conv)}
                      className={`w-full p-2.5 rounded-2xl flex items-center gap-3 transition-all duration-200 text-left cursor-pointer group ${
                        isSelected
                          ? 'bg-neutral-900 border border-blue-500/50 text-white shadow-md'
                          : 'hover:bg-neutral-900/50 text-neutral-300 border border-transparent'
                      }`}
                    >
                      <Avatar
                        src={other?.avatar_url}
                        name={other?.full_name}
                        size="md"
                        rounded="rounded-2xl"
                        showStatus={true}
                        status={isOnline ? 'online' : 'offline'}
                      />

                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-1">
                          <span className="text-xs font-bold text-white truncate group-hover:text-blue-400 transition">
                            {other?.full_name || 'Team Member'}
                          </span>
                          <span className="text-[10px] text-neutral-500 shrink-0 font-mono">
                            {formatConversationTime(conv.lastMessageAt)}
                          </span>
                        </div>

                        <div className="flex items-center justify-between gap-2 mt-0.5">
                          <p className="text-[11px] text-neutral-400 truncate">
                            {conv.lastMessagePreview || 'Started conversation'}
                          </p>
                          {conv.unreadCount > 0 && (
                            <span className="px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-blue-600 text-always-white shrink-0 shadow-sm animate-pulse">
                              {conv.unreadCount}
                            </span>
                          )}
                        </div>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>
      </div>

      {/* ─────────────────────────────────────────────────────────────────────────
          RIGHT PANE: WhatsApp Conversation View (Channels & Direct Messages)
          ───────────────────────────────────────────────────────────────────────── */}
      <div
        className={`flex-1 flex flex-col min-w-0 bg-neutral-950 transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
          !isMobileChatOpen ? 'hidden md:flex' : 'flex'
        } max-md:animate-[chatPanelEnter_200ms_ease-out]`}
      >
        {/* 1. Header Bar */}
        <div className="px-4 md:px-5 py-3 bg-black border-b border-neutral-800 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
            {/* Show / Open Chats List Button (When Hidden) */}
            {!isEmbedded && !isChatListOpen && (
              <button
                type="button"
                onClick={() => setIsChatListOpen(true)}
                className="p-1.5 -ml-1 text-neutral-400 hover:text-white rounded-xl hover:bg-neutral-900 border border-neutral-800 transition cursor-pointer flex items-center gap-1.5 text-xs font-semibold"
                title="Show Chats List"
              >
                <PanelLeftOpen className="w-4 h-4 text-emerald-400" />
                <span className="hidden sm:inline text-[11px]">Chats</span>
              </button>
            )}

            {/* Mobile Back Button */}
            {!isEmbedded && (
              <button
                type="button"
                onClick={handleMobileBack}
                className="md:hidden p-1.5 -ml-1 text-neutral-400 hover:text-white rounded-xl hover:bg-neutral-900 transition cursor-pointer"
                title="Back to all chats"
              >
                <ChevronLeft className="w-5 h-5" />
              </button>
            )}

            {/* Avatar Icon */}
            {isDirectMode ? (
              <Link to={`/profile/${otherPerson.id}`} className="shrink-0 rounded-xl" aria-label={`View ${otherPerson.full_name}'s profile`}>
                <Avatar
                  src={otherPerson.avatar_url}
                  name={otherPerson.full_name}
                  size="md"
                  rounded="rounded-xl"
                  showStatus={true}
                  status={isOtherOnline ? 'online' : 'offline'}
                />
              </Link>
            ) : isGroupMode ? (
              <GroupAvatar src={activeGroup?.avatar_url} />
            ) : (
              <div className="relative shrink-0">
                <div
                  className={`w-10 h-10 rounded-xl flex items-center justify-center shadow-md overflow-hidden transition-colors duration-200 ${
                    isLeadershipActive
                      ? 'bg-amber-950/80 border border-amber-800 text-amber-300'
                      : 'bg-emerald-950/80 border border-emerald-800 text-emerald-300'
                  }`}
                >
                  {isLeadershipActive ? <Shield className="w-5 h-5" /> : <Users className="w-5 h-5" />}
                </div>
                <span
                  className="absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full bg-emerald-400 ring-2 ring-black"
                  title="Channel online"
                />
              </div>
            )}

            {/* Group / Direct Meta Info */}
            <div className="flex flex-col min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-sm md:text-base font-bold text-white tracking-tight truncate">
                  {isDirectMode
                    ? <Link to={`/profile/${otherPerson.id}`} className="hover:underline">{currentChatTitle}</Link>
                    : currentChatTitle}
                </h2>
                {isDirectMode ? (
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-bold border uppercase tracking-wider ${getRoleBadge(
                      otherPerson?.role
                    )}`}
                  >
                    {getRoleLabel(otherPerson?.role)}
                  </span>
                ) : isGroupMode ? (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-violet-950/60 border border-violet-800 text-violet-300">
                    Group
                  </span>
                ) : !isLeadershipActive ? (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-neutral-900 border border-neutral-800 text-neutral-300 animate-fadeIn">
                    #general
                  </span>
                ) : null}
              </div>
              {currentChatSubtitle && (
                <p className="text-[11px] text-neutral-400 truncate">
                  {currentChatSubtitle}
                </p>
              )}
            </div>
          </div>

          {/* Call Launcher Actions */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {isGroupMode && activeGroup && (
              <button
                type="button"
                onClick={() => setIsGroupInfoOpen(true)}
                className="p-2 sm:px-3 sm:py-2 rounded-xl bg-neutral-900 hover:bg-neutral-800 border border-neutral-700/80 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer shadow-sm hover:border-violet-500/50"
                title="Group details and participants"
                aria-label="Group details and participants"
              >
                <Info className="w-4 h-4 text-violet-300" />
                <span className="hidden xl:inline">Details</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => handleStartCall('video')}
              className="p-2 sm:px-3 sm:py-2 rounded-xl bg-neutral-900 hover:bg-neutral-800 border border-neutral-700/80 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer shadow-sm hover:border-emerald-500/50 btn-emerald-smooth"
              title={isDirectMode ? 'Start 1-to-1 Video Call' : 'Start Group Video Call'}
            >
              <Video className="w-4 h-4 text-emerald-400" />
              <span className="hidden xl:inline">Video Call</span>
            </button>

            <button
              type="button"
              onClick={() => handleStartCall('voice')}
              className="p-2 sm:px-3 sm:py-2 rounded-xl bg-neutral-900 hover:bg-neutral-800 border border-neutral-700/80 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer shadow-sm hover:border-emerald-500/50 btn-emerald-smooth"
              title={isDirectMode ? 'Start 1-to-1 Voice Call' : 'Start Group Voice Call'}
            >
              <Phone className="w-4 h-4 text-emerald-400" />
              <span className="hidden xl:inline">Voice Call</span>
            </button>

            <button
              type="button"
              onClick={() => setIsHistoryModalOpen(true)}
              className="p-2 rounded-xl bg-neutral-900 hover:bg-neutral-800 border border-neutral-700/80 text-neutral-400 hover:text-white cursor-pointer shadow-sm btn-icon-smooth"
              title="View Call Logs"
            >
              <Clock className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* 2. Active Call Banner */}
        {ongoingCall && !activeCall && ongoingCall.id !== dismissedCallId && (
          <div className="p-3 bg-neutral-900/90 border-b border-neutral-800 shrink-0 animate-fadeIn">
            <ActiveCallBanner
              call={ongoingCall}
              onJoin={() => joinCall(ongoingCall)}
              onDismiss={() => setDismissedCallId(ongoingCall.id)}
            />
          </div>
        )}

        {/* 3. WhatsApp Message History Canvas */}
        <div
          ref={scrollContainerRef}
          className="flex-1 overflow-y-auto p-3 sm:p-4 space-y-2 relative bg-[radial-gradient(rgb(var(--neutral-800))_1px,transparent_1px)] [background-size:16px_16px]"
        >
          {/* Infinite Scroll "Load Older Messages" Button */}
          {hasMoreOlder && (
            <div className="flex justify-center pb-2">
              <button
                type="button"
                onClick={loadOlderMessages}
                disabled={loadingOlder}
                className="px-3.5 py-1.5 rounded-full bg-neutral-900 hover:bg-neutral-800 border border-neutral-700 text-neutral-300 text-xs font-semibold flex items-center gap-1.5 shadow-md transition cursor-pointer"
              >
                {loadingOlder ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Loading history...</span>
                  </>
                ) : (
                  <>
                    <Clock3 className="w-3.5 h-3.5" />
                    <span>Load older messages</span>
                  </>
                )}
              </button>
            </div>
          )}

          {loading ? (
            <div className="h-full flex items-center justify-center">
              <LoadingSpinner text="Loading messages..." />
            </div>
          ) : messages.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center p-6 space-y-3 animate-fadeIn">
              <div className="w-14 h-14 rounded-2xl bg-neutral-900 border border-neutral-800 flex items-center justify-center text-neutral-500 shadow-inner">
                {isDirectMode ? (
                  <MessageSquare className="w-7 h-7 text-blue-400/80" />
                ) : isGroupMode ? (
                  <UsersRound className="w-7 h-7 text-violet-400/80" />
                ) : isLeadershipActive ? (
                  <Shield className="w-7 h-7 text-amber-400/80" />
                ) : (
                  <MessageSquare className="w-7 h-7 text-emerald-400/80" />
                )}
              </div>
              <h3 className="text-base font-bold text-white">
                {isDirectMode
                  ? `Private Conversation with ${otherPerson?.full_name || 'Member'}`
                  : 'No Messages Yet'}
              </h3>
              <p className="text-xs text-neutral-400 max-w-sm">
                {isDirectMode
                  ? `Only you and ${otherPerson?.full_name || 'this member'} can see this conversation in TeamSync.`
                  : isGroupMode
                  ? 'Say hello to the group. Only its participants can see these messages.'
                  : isLeadershipActive
                  ? 'Start the leadership conversation.'
                  : 'Start the conversation with your team. Share updates, attachments, or voice notes.'}
              </p>
            </div>
          ) : (
            messages.map((msg, index) => {
              const myEmail = profile.email.toLowerCase();
              const myId = profile.id;

              const isSelf = Boolean(
                (msg.sender_id && myId && msg.sender_id === myId) ||
                (msg.sender_email && myEmail && msg.sender_email.toLowerCase() === myEmail)
              );

              const senderOnline = msg.sender_id
                ? (isUserOnline(msg.sender_id) || isUserOnline(msg.sender_email))
                : false;

              // Same rules as the database: authors, the Founder in channels, group admins in groups.
              const canDelete = isSelf || (isGroupMode
                ? ['OWNER', 'ADMIN'].includes(activeGroup?.my_role)
                : !isDirectMode && isFounder);
              const isNew = newlyArrivedIdsRef.current.has(msg.id) || Boolean(msg.isOptimistic);

              const prevMsg = index > 0 ? messages[index - 1] : null;
              const showDateDivider = index === 0 || isDifferentDay(prevMsg?.created_at, msg.created_at);
              const dayLabel = showDateDivider ? formatDayDividerLabel(msg.created_at) : null;

              return (
                <React.Fragment key={msg.id || `msg-${index}`}>
                  {showDateDivider && dayLabel && (
                    <div className="flex justify-center my-3 select-none">
                      <span className="px-3 py-1 rounded-lg bg-neutral-900 border border-neutral-800 text-[11px] font-semibold text-neutral-300 shadow-sm">
                        {dayLabel}
                      </span>
                    </div>
                  )}
                  <ChatMessageItem
                    msg={(() => {
                      const senderAvatar =
                        msg.sender_avatar_url ||
                        msg.sender?.avatar_url ||
                        usersMap[msg.sender_id]?.avatar_url ||
                        usersMap[msg.sender_email?.toLowerCase()]?.avatar_url;
                      return senderAvatar && !msg.sender_avatar_url
                        ? { ...msg, sender_avatar_url: senderAvatar }
                        : msg;
                    })()}
                    isSelf={isSelf}
                    currentUserId={profile?.id}
                    isOnline={senderOnline}
                    canDelete={canDelete}
                    onDelete={setMessageToDelete}
                    mentionedPeople={getMentionedPeople(msg)}
                    isNew={isNew}
                    onOpenTask={handleOpenTaskDetails}
                  />
                </React.Fragment>
              );
            })
          )}
        </div>

        {/* Attachment Upload Progress/Preview */}
        {attachmentPreview && (
          <div className="px-4 py-2 bg-neutral-950 border-t border-neutral-800 flex items-center justify-between shrink-0 animate-fadeIn">
            <div className="flex items-center gap-3 overflow-hidden">
              {attachmentPreview.type === 'image' && attachmentPreview.url && (
                <img
                  src={attachmentPreview.url}
                  alt="Preview"
                  className="w-10 h-10 object-cover rounded-lg border border-neutral-700"
                />
              )}
              {attachmentPreview.type === 'video' && (
                <div className="w-10 h-10 bg-neutral-800 rounded-lg flex items-center justify-center text-white border border-neutral-700">
                  <Video className="w-5 h-5" />
                </div>
              )}
              {attachmentPreview.type === 'document' && (
                <div className="w-10 h-10 bg-neutral-800 rounded-lg flex items-center justify-center text-white border border-neutral-700">
                  <FileText className="w-5 h-5" />
                </div>
              )}
              <div>
                <p className="text-xs font-bold text-white truncate max-w-xs sm:max-w-md">
                  {attachmentPreview.name}
                </p>
                <p className="text-[10px] text-neutral-400">
                  {formatFileSize(attachmentPreview.size)} • Ready to send
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={removeAttachment}
              className="p-1.5 text-neutral-400 hover:text-white rounded-lg hover:bg-neutral-800 transition cursor-pointer"
              title="Remove attachment"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Quick Emoji Picker Drawer */}
        {isEmojiPickerOpen && (
          <div ref={emojiPickerRef} className="p-3 bg-black border-t border-neutral-800 flex items-center gap-2 overflow-x-auto shrink-0 shadow-inner animate-dropdown">
            <span className="text-[11px] text-neutral-400 mr-1 font-semibold">Emojis:</span>
            {QUICK_EMOJIS.map((emoji) => (
              <button
                key={emoji}
                type="button"
                onClick={() => addEmoji(emoji)}
                className="p-1.5 text-base hover:scale-125 transition cursor-pointer"
              >
                {emoji}
              </button>
            ))}
          </div>
        )}

        {/* WhatsApp-Style Input Bar */}
        <div className="p-3 sm:p-4 bg-black border-t border-neutral-800 shrink-0 relative">
          {error && (
            <div className="mb-2 text-xs text-red-400 px-3 flex items-center justify-between animate-fadeIn">
              <span>{error}</span>
              <button onClick={() => setError('')} className="underline cursor-pointer">
                Dismiss
              </button>
            </div>
          )}

          {/* Extended Messaging "+" Action Menu */}
          {isAttachMenuOpen && (
            <div ref={attachMenuRef} className="absolute bottom-20 left-4 z-50 p-2 bg-neutral-900 border border-neutral-700 rounded-2xl shadow-2xl flex flex-col gap-1 w-64 text-xs text-neutral-200 animate-dropdown max-h-[80vh] overflow-y-auto">
              {/* Preserved File Attachments */}
              <button
                type="button"
                onClick={() => {
                  fileInputRef.current?.click();
                  setIsAttachMenuOpen(false);
                }}
                className="w-full px-3 py-2 rounded-xl hover:bg-neutral-800 text-left flex items-center gap-3 transition cursor-pointer"
              >
                <div className="w-7 h-7 rounded-lg bg-neutral-800 border border-neutral-600 flex items-center justify-center text-white shrink-0">
                  <FileText className="w-4 h-4 text-white" />
                </div>
                <div className="min-w-0 flex-1">
                  <span className="font-bold text-white block">Document</span>
                  <span className="text-[10px] text-neutral-400 block truncate">PDF, DOCX, XLSX, TXT (25MB)</span>
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  imageInputRef.current?.click();
                  setIsAttachMenuOpen(false);
                }}
                className="w-full px-3 py-2 rounded-xl hover:bg-neutral-800 text-left flex items-center gap-3 transition cursor-pointer"
              >
                <div className="w-7 h-7 rounded-lg bg-neutral-800 border border-neutral-600 flex items-center justify-center text-white shrink-0">
                  <ImageIcon className="w-4 h-4 text-white" />
                </div>
                <div className="min-w-0 flex-1">
                  <span className="font-bold text-white block">Photos & Media</span>
                  <span className="text-[10px] text-neutral-400 block truncate">PNG, JPG, WebP (10MB)</span>
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  videoInputRef.current?.click();
                  setIsAttachMenuOpen(false);
                }}
                className="w-full px-3 py-2 rounded-xl hover:bg-neutral-800 text-left flex items-center gap-3 transition cursor-pointer"
              >
                <div className="w-7 h-7 rounded-lg bg-neutral-800 border border-neutral-600 flex items-center justify-center text-white shrink-0">
                  <Video className="w-4 h-4 text-white" />
                </div>
                <div className="min-w-0 flex-1">
                  <span className="font-bold text-white block">Video File</span>
                  <span className="text-[10px] text-neutral-400 block truncate">MP4, WebM, MOV (50MB)</span>
                </div>
              </button>

              {/* Collaboration Tools Divider */}
              <div className="my-1 border-t border-neutral-800" />
              <div className="px-2.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-neutral-500">
                Collaboration Tools
              </div>

              {COLLABORATION_TOOLS.map(({ dialog, label, hint, icon: Icon }) => (
                <button
                  key={dialog}
                  type="button"
                  onClick={() => {
                    setCollaborationDialog(dialog);
                    setIsAttachMenuOpen(false);
                  }}
                  className="w-full px-3 py-2 rounded-xl hover:bg-neutral-800 text-left flex items-center gap-3 transition cursor-pointer"
                >
                  <span className="w-7 h-7 rounded-lg bg-neutral-950 border border-neutral-700 flex items-center justify-center text-neutral-300 shrink-0">
                    <Icon className="w-4 h-4" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="font-bold text-white block">{label}</span>
                    <span className="text-[10px] text-neutral-400 block truncate">{hint}</span>
                  </span>
                </button>
              ))}
            </div>
          )}

          {/* Live Typing Indicator */}
          {Object.keys(typingUsers).length > 0 && (
            <div className="px-3 pb-2 text-xs text-emerald-400 flex items-center gap-2 animate-fadeIn font-medium">
              <div className="flex gap-1 items-center">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-bounce" />
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-bounce [animation-delay:0.2s]" />
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-bounce [animation-delay:0.4s]" />
              </div>
              <span>
                {Object.values(typingUsers).map(u => u.name).join(', ')} {Object.keys(typingUsers).length > 1 ? 'are typing...' : 'is typing...'}
              </span>
            </div>
          )}

          {/* Input Bar or Voice Recording Bar */}
          {!canSendHere ? (
            <p className="py-2.5 text-center text-xs text-neutral-400">Only group admins can send messages here.</p>
          ) : isRecordingVoice ? (
            <VoiceRecorderBar
              onSend={handleSendVoice}
              onCancel={() => setIsRecordingVoice(false)}
            />
          ) : (
            <form onSubmit={handleSendMessage} className="relative flex items-center gap-2 sm:gap-3">
              {mentionMatches.length > 0 && (
                <MentionSuggestions people={mentionMatches} activeId={activeMention.id} onSelect={insertMention} />
              )}
              {/* Main WhatsApp Pill */}
              <div className="flex-1 bg-neutral-900 border border-neutral-700 hover:border-neutral-600 focus-within:border-white rounded-full px-3 py-2 flex items-center gap-2 transition shadow-inner">
                {/* 1. Attachment '+' Button */}
                <button
                  type="button"
                  onClick={() => {
                    setIsAttachMenuOpen(prev => !prev);
                    setIsEmojiPickerOpen(false);
                  }}
                  className="p-1.5 text-neutral-400 hover:text-white hover:bg-neutral-800 rounded-full transition cursor-pointer shrink-0"
                  title="Attach documents or photos"
                >
                  <Plus className={`w-5 h-5 transition-transform duration-200 ${isAttachMenuOpen ? 'rotate-45 text-white' : ''}`} />
                </button>

                {/* 2. Emoji Button */}
                <button
                  type="button"
                  onClick={() => {
                    setIsEmojiPickerOpen(prev => !prev);
                    setIsAttachMenuOpen(false);
                  }}
                  className="p-1.5 text-neutral-400 hover:text-white hover:bg-neutral-800 rounded-full transition cursor-pointer shrink-0"
                  title="Emojis"
                >
                  <Smile className="w-5 h-5" />
                </button>

                {/* 3. Text Input */}
                <input
                  ref={inputRef}
                  type="text"
                  value={inputValue}
                  onChange={(e) => {
                    handleInputChange(e.target.value);
                    updateMention(e.target.value, e.target.selectionStart);
                  }}
                  onKeyDown={handleKeyDown}
                  onBlur={() => setMention(null)}
                  aria-label={`Message ${currentChatTitle}`}
                  aria-autocomplete="list"
                  aria-controls={mentionMatches.length > 0 ? 'mention-suggestions' : undefined}
                  aria-activedescendant={activeMention ? `mention-${activeMention.id}` : undefined}
                  placeholder={
                    isDirectMode
                      ? `Message ${otherPerson?.full_name?.split(' ')[0] || 'member'} privately...`
                      : isGroupMode
                      ? `Message ${activeGroup?.name || 'the group'}...`
                      : 'Type a message...'
                  }
                  disabled={sending}
                  className="flex-1 bg-transparent text-xs sm:text-sm text-white placeholder-neutral-500 focus:outline-none px-1"
                />
              </div>

              {/* 4. Send or WhatsApp Mic Button */}
              {inputValue.trim() || selectedFile ? (
                <button
                  type="submit"
                  disabled={sending}
                  className="w-11 h-11 rounded-full bg-white text-black hover:bg-neutral-200 disabled:opacity-50 flex items-center justify-center shadow-lg cursor-pointer shrink-0 btn-shimmer btn-primary-smooth"
                  title="Send message"
                >
                  <Send className="w-5 h-5" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setIsAttachMenuOpen(false);
                    setIsEmojiPickerOpen(false);
                    setIsRecordingVoice(true);
                  }}
                  className="w-11 h-11 rounded-full bg-neutral-900 border border-neutral-700 hover:border-emerald-500/60 hover:text-emerald-400 text-neutral-300 flex items-center justify-center cursor-pointer shrink-0 group shadow-md btn-icon-smooth"
                  title="Record voice message"
                >
                  <Mic className="w-5 h-5 group-hover:scale-110 transition-transform duration-200" />
                </button>
              )}
            </form>
          )}
        </div>
      </div>

      {/* New Direct Message Member Picker Modal */}
      <NewChatModal
        isOpen={isNewChatModalOpen}
        onClose={() => setIsNewChatModalOpen(false)}
        onSelectMember={handleStartChatWithMember}
        members={usersList}
        currentUserId={profile?.id}
      />

      <CreateGroupModal
        isOpen={isCreateGroupOpen}
        onClose={() => setIsCreateGroupOpen(false)}
        onCreated={handleGroupCreated}
        members={usersList}
        currentUserId={profile?.id}
      />

      <GroupInfoPanel
        isOpen={isGroupInfoOpen && isGroupMode}
        onClose={() => setIsGroupInfoOpen(false)}
        group={activeGroup}
        currentUserId={profile?.id}
        users={usersList}
        membersVersion={groupMembersVersion}
        onChanged={reloadGroups}
        onClosed={() => {
          setIsGroupInfoOpen(false);
          handleSelectChannel(defaultChannel);
          reloadGroups();
        }}
      />

      <ConfirmModal
        isOpen={Boolean(messageToDelete)}
        title="Delete this message?"
        message={messageToDelete?.file_url ? 'The message and its file will be deleted for everyone.' : 'The message will be deleted for everyone.'}
        loading={isDeletingMessage}
        onConfirm={handleDeleteMessage}
        onCancel={() => setMessageToDelete(null)}
      />

      {/* Past Call History Modal */}
      <CallHistoryModal
        roomId={roomId}
        isOpen={isHistoryModalOpen}
        onClose={() => setIsHistoryModalOpen(false)}
      />

      {collaborationDialog === 'poll' && <CreatePollModal {...collaborationDialogProps} onCreated={postPoll} />}
      {(collaborationDialog === 'note' || collaborationDialog === 'todo') && (
        <CreateNoteModal {...collaborationDialogProps} isTodo={collaborationDialog === 'todo'} onCreated={postNote} />
      )}
      {collaborationDialog === 'report' && <CreateProgressReportModal {...collaborationDialogProps} onCreated={postReport} />}
      {collaborationDialog === 'transfer' && <TaskTransferModal {...collaborationDialogProps} onCreated={postTransfer} />}
      {taskToInspect && <TaskDetailsModal task={taskToInspect} onClose={() => setTaskToInspect(null)} />}
    </div>
  );
};

export default TeamChat;
