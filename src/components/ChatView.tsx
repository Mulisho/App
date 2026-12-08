import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Ban,
  BarChart2,
  Check,
  CheckCheck,
  ChevronUp,
  Clock,
  Flag,
  Lock,
  Mic,
  Paperclip,
  Pin,
  Reply,
  Search,
  Send,
  Shield,
  Smile,
  Square,
  Trash2,
  Unlock,
} from 'lucide-react';
import { apiRequest } from '../services/api';
import { formatTime, t, tMemberStatus, tRole } from '../i18n';
import type { ChatMessage, LanguageCode, User } from '../types';

interface GroupRoomSummary {
  roomId: string;
  groupId: string;
  name: string;
  zone: string;
  chatClosed: boolean;
  lastMessage: ChatMessage | null;
  unreadCount: number;
}

interface DmContactSummary {
  roomId: string;
  peer: User;
  lastMessage: ChatMessage | null;
  unreadCount: number;
  isBlocked: boolean;
}

interface ChatViewProps {
  user: User;
  lang: LanguageCode;
  wsConnected: boolean;
  onlineUserIds: string[];
  typingUsers: Record<string, string>;
  incomingMessage: ChatMessage | null;
  onEmitSocket: (payload: Record<string, unknown>) => void;
  onOpenPayModal: (groupId?: string) => void;
}

export const ChatView: React.FC<ChatViewProps> = ({
  user,
  lang,
  wsConnected,
  onlineUserIds,
  typingUsers,
  incomingMessage,
  onEmitSocket,
  onOpenPayModal,
}) => {
  const [groupRooms, setGroupRooms] = useState<GroupRoomSummary[]>([]);
  const [dmContacts, setDmContacts] = useState<DmContactSummary[]>([]);
  const [activeRoomId, setActiveRoomId] = useState<string>('');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [composerText, setComposerText] = useState('');
  const [replyTo, setReplyTo] = useState<ChatMessage | null>(null);
  const [offlineQueue, setOfflineQueue] = useState<Array<{ roomId: string; body: Record<string, unknown> }>>([]);
  const [showPollForm, setShowPollForm] = useState(false);
  const [pollQuestion, setPollQuestion] = useState('');
  const [pollOptionsInput, setPollOptionsInput] = useState('Oui, accordé\nNon, maintenir la date');
  const [isRecording, setIsRecording] = useState(false);
  const [recordingSec, setRecordingSec] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [hasMoreMessages, setHasMoreMessages] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [confirmClearDm, setConfirmClearDm] = useState(false);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const skipNextAutoScrollRef = useRef(false);
  const mediaRecRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const recTimerRef = useRef<number | null>(null);
  const recStartMsRef = useRef<number>(0);
  const lastProcessedMsgRef = useRef<string | null>(null);

  async function loadRooms() {
    try {
      const data = await apiRequest<{
        groupRooms: GroupRoomSummary[];
        dmContacts: DmContactSummary[];
      }>('/api/chat/rooms');
      setGroupRooms(data.groupRooms);
      setDmContacts(data.dmContacts);
      if (!activeRoomId && data.groupRooms.length > 0) {
        setActiveRoomId(data.groupRooms[0].roomId);
      }
    } catch {
      // ignore
    }
  }

  async function loadMessages(roomId: string, q = '', offset = 0, prependOlder = false) {
    if (!roomId) return;
    if (prependOlder) setLoadingOlder(true);
    try {
      const data = await apiRequest<{ messages: ChatMessage[]; hasMore?: boolean }>(
        `/api/chat/messages?roomId=${encodeURIComponent(roomId)}&q=${encodeURIComponent(q)}&limit=50&offset=${offset}`
      );
      setHasMoreMessages(Boolean(data.hasMore));
      if (prependOlder) {
        skipNextAutoScrollRef.current = true;
        setMessages((prev) => {
          const existingIds = new Set(prev.map((m) => m.id));
          const older = data.messages.filter((m) => !existingIds.has(m.id));
          return [...older, ...prev];
        });
      } else {
        setMessages(data.messages);
      }
      onEmitSocket({ type: 'room:join', roomId });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error');
    } finally {
      if (prependOlder) setLoadingOlder(false);
    }
  }

  useEffect(() => {
    loadRooms();
  }, []);

  useEffect(() => {
    setConfirmClearDm(false);
    if (activeRoomId) {
      loadMessages(activeRoomId, searchQuery, 0, false);
    }
  }, [activeRoomId, searchQuery]);

  // Apply real-time incoming WebSocket message idempotently
  useEffect(() => {
    if (!incomingMessage) return;
    const fingerprint = `${incomingMessage.id}:${incomingMessage.isPinned}:${incomingMessage.isDeleted}:${incomingMessage.delayRequestStatus || ''}:${JSON.stringify(incomingMessage.reactions)}`;
    if (lastProcessedMsgRef.current === fingerprint) return;
    lastProcessedMsgRef.current = fingerprint;
    if (incomingMessage.roomId === activeRoomId) {
      setMessages((prev) => {
        const exists = prev.some((m) => m.id === incomingMessage.id);
        if (exists) {
          return prev.map((m) => (m.id === incomingMessage.id ? incomingMessage : m));
        }
        return [...prev, incomingMessage];
      });
    }
    loadRooms();
  }, [incomingMessage, activeRoomId]);

  // Flush offline queue automatically when WebSocket reconnects
  useEffect(() => {
    if (!wsConnected || offlineQueue.length === 0) return;
    const queued = [...offlineQueue];
    setOfflineQueue([]);
    queued.forEach((item) => {
      apiRequest('/api/chat/messages', {
        method: 'POST',
        body: JSON.stringify(item.body),
      }).catch(() => {});
    });
  }, [wsConnected, offlineQueue]);

  useEffect(() => {
    if (skipNextAutoScrollRef.current) {
      skipNextAutoScrollRef.current = false;
      return;
    }
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  const activeGroupRoom = useMemo(
    () => groupRooms.find((r) => r.roomId === activeRoomId),
    [groupRooms, activeRoomId]
  );

  const activeDmRoom = useMemo(
    () => dmContacts.find((d) => d.roomId === activeRoomId),
    [dmContacts, activeRoomId]
  );

  const pinnedMessages = useMemo(
    () => messages.filter((m) => m.isPinned && !m.isDeleted),
    [messages]
  );

  async function sendPayload(body: Record<string, unknown>) {
    setError(null);
    if (!wsConnected) {
      setOfflineQueue((prev) => [...prev, { roomId: activeRoomId, body }]);
      setError(t(lang, 'wsOfflineQueuedErr'));
      return;
    }
    try {
      const res = await apiRequest<{ message: ChatMessage }>('/api/chat/messages', {
        method: 'POST',
        body: JSON.stringify(body),
      });
      setMessages((prev) =>
        prev.some((m) => m.id === res.message.id) ? prev : [...prev, res.message]
      );
      setReplyTo(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error');
    }
  }

  async function handleSendText(e: React.FormEvent) {
    e.preventDefault();
    if (!composerText.trim() || !activeRoomId) return;
    const text = composerText.trim();
    setComposerText('');
    onEmitSocket({ type: 'typing:stop', roomId: activeRoomId });
    await sendPayload({
      roomId: activeRoomId,
      type: 'TEXT',
      content: text,
      replyToId: replyTo?.id,
    });
  }

  async function handleSendSticker(sticker: string) {
    if (!activeRoomId) return;
    await sendPayload({
      roomId: activeRoomId,
      type: 'STICKER',
      content: sticker,
    });
  }

  async function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || !activeRoomId) return;
    const isPdf = file.type === 'application/pdf' || file.name.endsWith('.pdf');
    const reader = new FileReader();
    reader.onload = async () => {
      await sendPayload({
        roomId: activeRoomId,
        type: isPdf ? 'PDF' : 'IMAGE',
        content: isPdf
          ? t(lang, 'attachedPdfPrefix', { name: file.name })
          : t(lang, 'attachedImgPrefix', { name: file.name }),
        attachmentName: file.name,
        attachmentUrl: typeof reader.result === 'string' ? reader.result : undefined,
      });
    };
    reader.readAsDataURL(file);
  }

  async function toggleVoiceRecording() {
    if (isRecording) {
      setIsRecording(false);
      if (recTimerRef.current) window.clearInterval(recTimerRef.current);
      const elapsedSec = Math.max(1, Math.round((Date.now() - recStartMsRef.current) / 1000));
      if (mediaRecRef.current && mediaRecRef.current.state !== 'inactive') {
        mediaRecRef.current.stop();
      } else {
        await sendPayload({
          roomId: activeRoomId,
          type: 'VOICE',
          content: t(lang, 'voiceNoteLabel', { sec: elapsedSec }),
          voiceDurationSec: elapsedSec,
        });
      }
      setRecordingSec(0);
      return;
    }

    setRecordingSec(0);
    recStartMsRef.current = Date.now();
    setIsRecording(true);
    recTimerRef.current = window.setInterval(() => setRecordingSec((s) => s + 1), 1000);

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const rec = new MediaRecorder(stream);
      audioChunksRef.current = [];
      rec.ondataavailable = (ev) => audioChunksRef.current.push(ev.data);
      rec.onstop = async () => {
        const durationSec = Math.max(1, Math.round((Date.now() - recStartMsRef.current) / 1000));
        const blob = new Blob(audioChunksRef.current, { type: 'audio/webm' });
        stream.getTracks().forEach((tr) => tr.stop());
        const reader = new FileReader();
        reader.onload = async () => {
          await sendPayload({
            roomId: activeRoomId,
            type: 'VOICE',
            content: t(lang, 'voiceNoteLabel', { sec: durationSec }),
            voiceDurationSec: durationSec,
            attachmentUrl: typeof reader.result === 'string' ? reader.result : undefined,
          });
        };
        reader.readAsDataURL(blob);
      };
      mediaRecRef.current = rec;
      rec.start();
    } catch {
      // Fallback if microphone permission is unavailable in sandbox iframe
      mediaRecRef.current = null;
    }
  }

  async function handleCreatePoll(e: React.FormEvent) {
    e.preventDefault();
    if (!pollQuestion.trim()) return;
    const opts = pollOptionsInput
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
    await sendPayload({
      roomId: activeRoomId,
      type: 'POLL',
      content: pollQuestion.trim(),
      pollQuestion: pollQuestion.trim(),
      pollOptions: opts.length >= 2 ? opts : [t(lang, 'approveBtn'), t(lang, 'rejectBtn')],
    });
    setShowPollForm(false);
    setPollQuestion('');
  }

  async function handleSendDelayRequest() {
    if (!activeRoomId) return;
    await sendPayload({
      roomId: activeRoomId,
      type: 'DELAY_REQUEST',
      content: t(lang, 'delayDefaultContent'),
      delayDays: 3,
    });
  }

  async function handleReact(msgId: string, emoji: string) {
    try {
      const res = await apiRequest<{ message: ChatMessage }>(`/api/chat/messages/${msgId}/react`, {
        method: 'POST',
        body: JSON.stringify({ emoji }),
      });
      setMessages((prev) => prev.map((m) => (m.id === msgId ? res.message : m)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Action impossible');
    }
  }

  async function handlePollVote(msgId: string, optionId: string) {
    try {
      const res = await apiRequest<{ message: ChatMessage }>(`/api/chat/messages/${msgId}/poll-vote`, {
        method: 'POST',
        body: JSON.stringify({ optionId }),
      });
      setMessages((prev) => prev.map((m) => (m.id === msgId ? res.message : m)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Vote impossible');
    }
  }

  async function handleDelayDecision(msgId: string, status: 'APPROVED' | 'REJECTED') {
    try {
      const res = await apiRequest<{ message: ChatMessage }>(`/api/chat/messages/${msgId}/delay-decision`, {
        method: 'POST',
        body: JSON.stringify({ status }),
      });
      setMessages((prev) => prev.map((m) => (m.id === msgId ? res.message : m)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Action refusée');
    }
  }

  async function handlePinToggle(msgId: string) {
    try {
      const res = await apiRequest<{ message: ChatMessage }>(`/api/chat/messages/${msgId}/pin`, {
        method: 'POST',
      });
      setMessages((prev) => prev.map((m) => (m.id === msgId ? res.message : m)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Épinglage impossible');
    }
  }

  async function handleDeleteMsg(msgId: string) {
    try {
      const res = await apiRequest<{ message: ChatMessage }>(`/api/chat/messages/${msgId}`, {
        method: 'DELETE',
      });
      setMessages((prev) => prev.map((m) => (m.id === msgId ? res.message : m)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Suppression impossible');
    }
  }

  async function handleToggleChatLock() {
    if (!activeGroupRoom) return;
    try {
      await apiRequest('/api/chat/moderate', {
        method: 'POST',
        body: JSON.stringify({
          groupId: activeGroupRoom.groupId,
          action: 'TOGGLE_CHAT_LOCK',
        }),
      });
      await loadRooms();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Action refusée');
    }
  }

  async function handleReportMsg(msgId: string) {
    try {
      const res = await apiRequest<{ message: ChatMessage }>(`/api/chat/messages/${msgId}/report`, {
        method: 'POST',
        body: JSON.stringify({ reason: 'Signalement contenu inapproprié depuis le chat' }),
      });
      setMessages((prev) => prev.map((m) => (m.id === msgId ? res.message : m)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Signalement impossible');
    }
  }

  async function handleToggleBlockDm() {
    if (!activeDmRoom) return;
    try {
      await apiRequest('/api/chat/moderate', {
        method: 'POST',
        body: JSON.stringify({
          targetUserId: activeDmRoom.peer.id,
          action: 'BLOCK_DM',
        }),
      });
      await loadRooms();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Blocage impossible');
    }
  }

  async function handleClearDmConversation() {
    if (!activeDmRoom) return;
    if (!confirmClearDm) {
      setConfirmClearDm(true);
      return;
    }
    try {
      await apiRequest(`/api/chat/rooms/${encodeURIComponent(activeDmRoom.roomId)}`, {
        method: 'DELETE',
      });
      setConfirmClearDm(false);
      setMessages([]);
      setHasMoreMessages(false);
      await loadRooms();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Effacement impossible');
    }
  }

  const mentionMatch = composerText.match(/(?:^|\s)@([A-Za-zÀ-ÿ0-9_]*)$/);
  const mentionSuggestions = useMemo(() => {
    if (!mentionMatch) return [];
    const q = mentionMatch[1].toLowerCase();
    const candidates = dmContacts.map((d) => d.peer.fullName);
    return candidates.filter((n) => n.toLowerCase().includes(q)).slice(0, 5);
  }, [mentionMatch?.[1], dmContacts]);

  function applyMention(name: string) {
    setComposerText((prev) => prev.replace(/@([A-Za-zÀ-ÿ0-9_]*)$/, `@${name} `));
  }

  if (user.role === 'GUEST') {
    return (
      <div className="bg-white/95 dark:bg-[#0B1D3D]/90 backdrop-blur-md border border-blue-200/80 dark:border-blue-800/60 rounded-xl p-8 text-center text-sm text-slate-500">
        {t(lang, 'guestChatBlocked')}
      </div>
    );
  }

  return (
    <div className="bg-white/95 dark:bg-[#0B1D3D]/90 backdrop-blur-md border border-blue-200/80 dark:border-blue-800/60 rounded-xl overflow-hidden grid grid-cols-1 lg:grid-cols-12 min-h-[620px] max-h-[78vh]">
      {/* Left: Rooms & Contacts */}
      <aside className="lg:col-span-4 border-b lg:border-b-0 lg:border-r border-blue-200/80 dark:border-blue-800/60 flex flex-col overflow-hidden">
        <div className="p-4 border-b border-blue-200/80 dark:border-blue-800/60 space-y-2.5">
          <div className="flex items-center justify-between text-xs">
            <span className="font-bold text-slate-900 dark:text-white">
              {t(lang, 'realtimeMessaging')}
            </span>
            <span
              className={`font-medium ${
                wsConnected ? 'text-blue-700 dark:text-sky-400' : 'text-amber-600'
              }`}
            >
              {wsConnected ? t(lang, 'wsConnectedLabel') : t(lang, 'wsReconnectingLabel')}
            </span>
          </div>
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t(lang, 'searchMessagesPlaceholder')}
              className="w-full h-9 pl-8 pr-3 rounded-lg border border-blue-200 dark:border-blue-800 bg-white dark:bg-[#071530] text-xs"
            />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-blue-100 dark:divide-blue-800/50">
          <div className="px-4 py-2 text-[11px] font-semibold text-slate-500 dark:text-sky-300/80 bg-blue-50/75 dark:bg-[#071530]/80">
            {t(lang, 'groupRoomsTitle')}
          </div>
          {groupRooms.map((r) => (
            <button
              key={r.roomId}
              type="button"
              onClick={() => setActiveRoomId(r.roomId)}
              className={`w-full text-left px-4 py-3 hover:bg-blue-50/60 dark:hover:bg-blue-900/30 transition-colors ${
                activeRoomId === r.roomId ? 'bg-blue-100/75 dark:bg-blue-900/45' : ''
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-900 dark:text-white truncate">
                  {r.name}
                </span>
                {r.unreadCount > 0 && (
                  <span className="text-[11px] font-mono font-bold text-blue-700 dark:text-sky-400">
                    {r.unreadCount}
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-500 truncate mt-0.5">
                {r.lastMessage ? r.lastMessage.content : r.zone}
              </p>
            </button>
          ))}

          <div className="px-4 py-2 text-[11px] font-semibold text-slate-500 dark:text-sky-300/80 bg-blue-50/75 dark:bg-[#071530]/80">
            {t(lang, 'privateMessagesTitle')}
          </div>
          {dmContacts.map((d) => {
            const isOnline = onlineUserIds.includes(d.peer.id);
            return (
              <button
                key={d.roomId}
                type="button"
                onClick={() => setActiveRoomId(d.roomId)}
                className={`w-full text-left px-4 py-3 hover:bg-blue-50/60 dark:hover:bg-blue-900/30 transition-colors ${
                  activeRoomId === d.roomId ? 'bg-blue-100/75 dark:bg-blue-900/45' : ''
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-900 dark:text-white truncate">
                    {d.peer.fullName}
                  </span>
                  <span className="text-[11px] text-slate-500 shrink-0">
                    {isOnline ? t(lang, 'onlineLabel') : tRole(lang, d.peer.role)}
                  </span>
                </div>
                <p className="text-[11px] text-slate-500 truncate mt-0.5">
                  {d.lastMessage ? d.lastMessage.content : t(lang, 'startChatLabel', { zone: d.peer.zone })}
                </p>
              </button>
            );
          })}
        </div>
      </aside>

      {/* Right: Active Conversation */}
      <section className="lg:col-span-8 flex flex-col overflow-hidden">
        {/* Conversation Header */}
        <div className="px-5 py-3.5 border-b border-blue-200/80 dark:border-blue-800/60 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white truncate">
              {activeGroupRoom?.name || activeDmRoom?.peer.fullName || t(lang, 'selectConversation')}
            </h3>
            <p className="text-[11px] text-slate-500 truncate">
              {activeGroupRoom
                ? `${activeGroupRoom.zone} ${activeGroupRoom.chatClosed ? t(lang, 'roomClosedTag') : ''}`
                : activeDmRoom
                ? t(lang, 'aesTag', {
                    status: onlineUserIds.includes(activeDmRoom.peer.id)
                      ? t(lang, 'onlineLabel')
                      : t(lang, 'offlineLabel'),
                  })
                : ''}
              {Object.values(typingUsers).length > 0 && (
                <span className="text-blue-700 dark:text-sky-400 ml-2 font-medium">
                  {t(lang, 'isTyping', { names: Object.values(typingUsers).join(', ') })}
                </span>
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {activeDmRoom && (
              <>
                <button
                  type="button"
                  onClick={handleSendDelayRequest}
                  className="h-8 px-2.5 rounded-lg border border-amber-300 text-amber-800 dark:text-amber-300 text-xs font-medium flex items-center gap-1 whitespace-nowrap shrink-0"
                >
                  <Clock className="w-3.5 h-3.5" />
                  <span>{t(lang, 'requestDelay')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => onOpenPayModal()}
                  className="h-8 px-2.5 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-semibold whitespace-nowrap shrink-0"
                >
                  {t(lang, 'payNowShort')}
                </button>
                <button
                  type="button"
                  onClick={handleToggleBlockDm}
                  className={`h-8 px-2.5 rounded-lg border text-xs font-medium flex items-center gap-1 whitespace-nowrap shrink-0 ${
                    activeDmRoom.isBlocked
                      ? 'border-emerald-400 text-emerald-700'
                      : 'border-red-300 text-red-700'
                  }`}
                >
                  <Ban className="w-3.5 h-3.5" />
                  <span>{activeDmRoom.isBlocked ? t(lang, 'unblockBtn') : t(lang, 'blockBtn')}</span>
                </button>
                <button
                  type="button"
                  onClick={handleClearDmConversation}
                  className="h-8 px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium flex items-center gap-1 whitespace-nowrap shrink-0"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>{confirmClearDm ? t(lang, 'confirmClearQuestion') : t(lang, 'clearBtn')}</span>
                </button>
              </>
            )}
            {activeGroupRoom && (user.role === 'PRESIDENT' || user.role === 'SUPER_ADMIN') && (
              <button
                type="button"
                onClick={handleToggleChatLock}
                className="h-8 px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium flex items-center gap-1 whitespace-nowrap shrink-0"
              >
                {activeGroupRoom.chatClosed ? <Unlock className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
                <span>{activeGroupRoom.chatClosed ? t(lang, 'reopenChat') : t(lang, 'closeChat')}</span>
              </button>
            )}
          </div>
        </div>

        {/* Pinned Message Banner */}
        {pinnedMessages.length > 0 && (
          <div className="px-5 py-2 bg-amber-50 dark:bg-amber-950/30 border-b border-amber-200 dark:border-amber-900 text-xs text-amber-900 dark:text-amber-200 flex items-center gap-2">
            <Pin className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate font-medium">
              {t(lang, 'pinnedPrefix', { text: pinnedMessages[pinnedMessages.length - 1].content })}
            </span>
          </div>
        )}

        {error && (
          <div className="px-5 py-2 bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-300">
            {error}
          </div>
        )}

        {/* Messages Stream */}
        <div className="flex-1 overflow-y-auto p-5 space-y-3 bg-blue-50/45 dark:bg-[#040D1E]/60">
          {hasMoreMessages && activeRoomId && (
            <div className="text-center pb-2">
              <button
                type="button"
                disabled={loadingOlder}
                onClick={() => loadMessages(activeRoomId, searchQuery, messages.length, true)}
                className="h-8 px-3.5 rounded-lg border border-blue-200 dark:border-blue-800 bg-white dark:bg-[#0B1D3D] text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
              >
                <ChevronUp className="w-3.5 h-3.5" />
                <span>{loadingOlder ? t(lang, 'loading') : t(lang, 'loadOlder50')}</span>
              </button>
            </div>
          )}
          {messages.map((m) => {
            const isMine = m.senderId === user.id;
            if (m.type === 'SYSTEM') {
              return (
                <div key={m.id} className="text-center py-1">
                  <span className="inline-block px-3 py-1 rounded-lg bg-blue-100/80 dark:bg-blue-900/50 text-[11px] text-slate-700 dark:text-sky-200">
                    {m.content}
                  </span>
                </div>
              );
            }

            return (
              <div key={m.id} className={`flex flex-col ${isMine ? 'items-end' : 'items-start'}`}>
                <div
                  className={`max-w-[82%] sm:max-w-[70%] rounded-xl px-4 py-2.5 border ${
                    isMine
                      ? 'bg-[#1D4ED8] text-white border-[#1D4ED8]'
                      : 'bg-white dark:bg-[#0B1D3D] text-slate-900 dark:text-white border-blue-200 dark:border-blue-800'
                  }`}
                >
                  {!isMine && (
                    <div className="text-[11px] font-semibold opacity-75 mb-0.5">
                      {m.senderName} · {tRole(lang, m.senderRole)}
                    </div>
                  )}

                  {m.replyToPreview && (
                    <div className="text-[11px] opacity-75 border-b border-current/20 pb-1 mb-1 truncate">
                      {t(lang, 'replyToPrefix', { text: m.replyToPreview })}
                    </div>
                  )}

                  {m.isDeleted ? (
                    <p className="text-xs italic opacity-70">{m.content}</p>
                  ) : m.type === 'STICKER' ? (
                    <div className="text-3xl py-1">{m.content}</div>
                  ) : m.type === 'IMAGE' && m.attachmentUrl ? (
                    <div className="space-y-1.5">
                      <img
                        src={m.attachmentUrl}
                        alt={m.attachmentName || 'Image'}
                        className="max-h-48 rounded-lg object-cover"
                      />
                      <p className="text-xs">{m.content}</p>
                    </div>
                  ) : m.type === 'VOICE' ? (
                    <div className="space-y-1">
                      <div className="text-xs font-medium">{m.content}</div>
                      {m.attachmentUrl && (
                        <audio controls src={m.attachmentUrl} className="h-8 max-w-[220px]" />
                      )}
                    </div>
                  ) : m.type === 'POLL' && m.pollOptions ? (
                    <div className="space-y-2 min-w-[220px]">
                      <p className="text-xs font-bold">{m.pollQuestion}</p>
                      <div className="space-y-1.5">
                        {m.pollOptions.map((opt) => {
                          const voted = opt.voterIds.includes(user.id);
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => handlePollVote(m.id, opt.id)}
                              className={`w-full text-left px-3 py-1.5 rounded-lg text-xs border flex items-center justify-between ${
                                voted
                                  ? 'bg-blue-900/40 border-white/50 font-semibold'
                                  : 'border-current/25 hover:bg-black/5'
                              }`}
                            >
                              <span>{opt.text}</span>
                              <span className="font-mono tabular-nums">{opt.voterIds.length}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ) : m.type === 'DELAY_REQUEST' ? (
                    <div className="space-y-2">
                      <div className="text-xs font-semibold">
                        {t(lang, 'delayRequestHeading', {
                          days: m.delayDays || 3,
                          status: tMemberStatus(lang, m.delayRequestStatus || 'PENDING'),
                        })}
                      </div>
                      <p className="text-xs">{m.content}</p>
                      {m.delayRequestStatus === 'PENDING' &&
                        ['SUPER_ADMIN', 'PRESIDENT', 'TREASURER'].includes(user.role) && (
                          <div className="flex items-center gap-2 pt-1">
                            <button
                              type="button"
                              onClick={() => handleDelayDecision(m.id, 'APPROVED')}
                              className="px-2.5 py-1 rounded bg-emerald-700 text-white text-[11px] font-semibold"
                            >
                              {t(lang, 'approveBtn')}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDelayDecision(m.id, 'REJECTED')}
                              className="px-2.5 py-1 rounded bg-red-600 text-white text-[11px] font-semibold"
                            >
                              {t(lang, 'rejectBtn')}
                            </button>
                          </div>
                        )}
                    </div>
                  ) : (
                    <p className="text-xs sm:text-sm leading-relaxed whitespace-pre-wrap">{m.content}</p>
                  )}

                  {/* Footer meta + reactions */}
                  <div className="mt-1.5 flex items-center justify-between gap-3 text-[10px] opacity-75">
                    <span className="tabular-nums">
                      {formatTime(m.createdAt, lang)}
                      {m.encryptedKeyId && (
                        <span className="ml-1.5 font-mono">
                          <Shield className="w-2.5 h-2.5 inline mr-0.5" />
                          AES
                        </span>
                      )}
                    </span>
                    <div className="flex items-center gap-1.5">
                      {!m.isDeleted && (
                        <>
                          <button type="button" onClick={() => handleReact(m.id, '❤️')} title="❤️">
                            ❤️
                          </button>
                          <button type="button" onClick={() => handleReact(m.id, '👍')} title="👍">
                            👍
                          </button>
                          <button type="button" onClick={() => setReplyTo(m)} title={t(lang, 'replyTitle')}>
                            <Reply className="w-3 h-3" />
                          </button>
                          {!isMine && (
                            <button
                              type="button"
                              onClick={() => handleReportMsg(m.id)}
                              title={m.reportedBy?.includes(user.id) ? t(lang, 'reportedTitle') : t(lang, 'reportTitle')}
                              className={m.reportedBy?.includes(user.id) ? 'text-amber-500' : ''}
                            >
                              <Flag className="w-3 h-3" />
                            </button>
                          )}
                          {(user.role === 'PRESIDENT' || user.role === 'SUPER_ADMIN') && (
                            <button type="button" onClick={() => handlePinToggle(m.id)} title={t(lang, 'pinTitle')}>
                              <Pin className="w-3 h-3" />
                            </button>
                          )}
                          {(isMine || user.role === 'PRESIDENT' || user.role === 'SUPER_ADMIN') && (
                            <button type="button" onClick={() => handleDeleteMsg(m.id)} title={t(lang, 'delete')}>
                              <Trash2 className="w-3 h-3" />
                            </button>
                          )}
                        </>
                      )}
                      {isMine &&
                        (m.readBy.length > 1 ? (
                          <CheckCheck className="w-3.5 h-3.5 text-sky-300" />
                        ) : (
                          <Check className="w-3.5 h-3.5" />
                        ))}
                    </div>
                  </div>

                  {Object.keys(m.reactions).length > 0 && (
                    <div className="flex flex-wrap gap-2 mt-1 text-[11px]">
                      {Object.entries(m.reactions)
                        .filter(([, ids]) => ids.length > 0)
                        .map(([emoji, ids]) => (
                          <button
                            key={emoji}
                            type="button"
                            onClick={() => handleReact(m.id, emoji)}
                            className="px-1.5 py-0.5 rounded bg-black/10 dark:bg-white/10"
                          >
                            {emoji} {ids.length}
                          </button>
                        ))}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
          <div ref={bottomRef} />
        </div>

        {/* Poll Creator Drawer */}
        {showPollForm && (
          <form
            onSubmit={handleCreatePoll}
            className="p-3.5 border-t border-blue-200/80 dark:border-blue-800/60 bg-blue-50/75 dark:bg-[#071530] space-y-2"
          >
            <input
              type="text"
              required
              value={pollQuestion}
              onChange={(e) => setPollQuestion(e.target.value)}
              placeholder={t(lang, 'pollQuestionPlaceholder')}
              className="w-full h-9 px-3 rounded-lg border border-blue-200 dark:border-blue-800 bg-white dark:bg-[#0B1D3D] text-xs"
            />
            <textarea
              rows={2}
              value={pollOptionsInput}
              onChange={(e) => setPollOptionsInput(e.target.value)}
              placeholder={t(lang, 'pollOptionsPlaceholder')}
              className="w-full p-2 rounded-lg border border-blue-200 dark:border-blue-800 bg-white dark:bg-[#0B1D3D] text-xs"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowPollForm(false)}
                className="px-3 py-1 text-xs border border-blue-200 dark:border-blue-800 rounded-lg"
              >
                {t(lang, 'cancel')}
              </button>
              <button type="submit" className="px-3 py-1 text-xs bg-[#1D4ED8] hover:bg-[#1E40AF] text-white rounded-lg">
                {t(lang, 'publishPollBtn')}
              </button>
            </div>
          </form>
        )}

        {/* Composer */}
        <form
          onSubmit={handleSendText}
          className="p-3.5 border-t border-blue-200/80 dark:border-blue-800/60 bg-white/95 dark:bg-[#0B1D3D]/95 space-y-2"
        >
          {mentionSuggestions.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 text-xs px-2 py-1.5 rounded-lg bg-blue-50 dark:bg-[#071530] border border-blue-200 dark:border-blue-800">
              <span className="text-[11px] text-slate-500">{t(lang, 'mentionLabel')}</span>
              {mentionSuggestions.map((fullName) => (
                <button
                  key={fullName}
                  type="button"
                  onClick={() => applyMention(fullName)}
                  className="px-2 py-0.5 rounded bg-blue-100 dark:bg-blue-900/50 text-blue-800 dark:text-sky-200 font-medium hover:underline"
                >
                  @{fullName}
                </button>
              ))}
            </div>
          )}
          {replyTo && (
            <div className="flex items-center justify-between text-xs px-3 py-1.5 rounded bg-blue-50 dark:bg-blue-950/60">
              <span className="truncate">
                {t(lang, 'replyingToLine', { name: replyTo.senderName, text: replyTo.content })}
              </span>
              <button type="button" onClick={() => setReplyTo(null)} className="font-bold ml-2">
                ×
              </button>
            </div>
          )}

          <div className="flex items-center gap-2">
            <label
              className="p-2 rounded-lg hover:bg-blue-50 dark:hover:bg-blue-900/40 cursor-pointer shrink-0"
              title={t(lang, 'imageOrPdfTitle')}
            >
              <Paperclip className="w-4 h-4 text-slate-500" />
              <input type="file" accept="image/*,.pdf" onChange={handleFileUpload} className="hidden" />
            </label>
            <button
              type="button"
              onClick={toggleVoiceRecording}
              className={`p-2 rounded-lg shrink-0 ${
                isRecording ? 'bg-red-600 text-white' : 'hover:bg-blue-50 dark:hover:bg-blue-900/40 text-slate-500'
              }`}
              title={t(lang, 'voiceMsgTitle')}
            >
              {isRecording ? <Square className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={() => setShowPollForm(!showPollForm)}
              className="p-2 rounded-lg hover:bg-blue-50 dark:hover:bg-blue-900/40 text-slate-500 shrink-0"
              title={t(lang, 'createPollTitle')}
            >
              <BarChart2 className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => handleSendSticker('🤝')}
              className="p-2 rounded-lg hover:bg-blue-50 dark:hover:bg-blue-900/40 text-slate-500 shrink-0"
              title={t(lang, 'solidarityStickerTitle')}
            >
              <Smile className="w-4 h-4" />
            </button>

            <input
              type="text"
              value={composerText}
              onChange={(e) => {
                setComposerText(e.target.value);
                if (activeRoomId) {
                  onEmitSocket({
                    type: e.target.value ? 'typing:start' : 'typing:stop',
                    roomId: activeRoomId,
                  });
                }
              }}
              placeholder={
                isRecording
                  ? t(lang, 'recordingVoicePlaceholder', { sec: recordingSec })
                  : t(lang, 'sendMessage')
              }
              className="flex-1 h-10 px-3.5 rounded-lg border border-blue-200 dark:border-blue-800 bg-white dark:bg-[#071530] text-sm"
            />
            <button
              type="submit"
              className="h-10 px-4 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-semibold flex items-center gap-1.5 shrink-0"
            >
              <Send className="w-4 h-4" />
              <span className="hidden sm:inline">{t(lang, 'send')}</span>
            </button>
          </div>
        </form>
      </section>
    </div>
  );
};
