import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { collection, doc, limitToLast, onSnapshot, orderBy, query, updateDoc, writeBatch } from 'firebase/firestore';
import {
  ArrowLeft,
  Ban,
  Check,
  CheckCheck,
  ChevronDown,
  Clock,
  Copy,
  Download,
  Edit3,
  Image as ImageIcon,
  MoreVertical,
  Paperclip,
  Pin,
  Reply,
  Send,
  Smile,
  Trash,
  Trash2,
  User as UserIcon,
  X,
} from 'lucide-react';
import { db } from '../firebase';
import { Avatar, Spinner } from '../components/ui';
import { EMOJI_CATEGORIES, QUICK_REACTIONS } from '../emoji';
import {
  clearChatFor,
  deleteMessageForMe,
  editMessage,
  sendMessage,
  setBlocked,
  setPinned,
  toggleReaction,
  unsendMessage,
} from '../services';
import { chatIdFor, formatDayLabel, formatLastSeen, formatTime, isOnlineNow, processChatImage, toDate, toMillis } from '../utils';

const PAGE_SIZE = 60;
const isCoarse = () =>
  typeof window !== 'undefined' && !!window.matchMedia && window.matchMedia('(pointer: coarse)').matches;

function Ticks({ msg, other }) {
  if (!msg.timestamp) return <Clock size={13} className="tick" />;
  if (msg.status === 'read') return <CheckCheck size={15} className="tick read" />;
  const sentAt = toMillis(msg.timestamp);
  const delivered = isOnlineNow(other) || (sentAt && toMillis(other.lastSeen) > sentAt);
  return delivered ? <CheckCheck size={15} className="tick" /> : <Check size={15} className="tick" />;
}

export default function ChatScreen({ me, meData, other, chat, onBack, onOpenProfile, showToast, showConfirm }) {
  const chatId = chatIdFor(me.uid, other.id);

  const [messages, setMessages] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [limitN, setLimitN] = useState(PAGE_SIZE);
  const [input, setInput] = useState('');
  const [replyTo, setReplyTo] = useState(null);
  const [editing, setEditing] = useState(null);
  const [actionId, setActionId] = useState(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [emojiCat, setEmojiCat] = useState(0);
  const [pendingImage, setPendingImage] = useState(null);
  const [processing, setProcessing] = useState(false);
  const [lightbox, setLightbox] = useState(null);
  const [showJump, setShowJump] = useState(false);
  const [newCount, setNewCount] = useState(0);

  const wallpaperKey = `aslike-wallpaper-${me.uid}-${chatId}`;
  const [wallpaper, setWallpaper] = useState(() => {
    try {
      return localStorage.getItem(wallpaperKey) || '';
    } catch {
      return '';
    }
  });

  const listRef = useRef(null);
  const textareaRef = useRef(null);
  const fileRef = useRef(null);
  const wallpaperRef = useRef(null);
  const lastIdRef = useRef(null);
  const prevHeightRef = useRef(null);
  const nearBottomRef = useRef(true);
  const messagesRef = useRef([]);
  const typingRef = useRef({ active: false, timer: null });

  const iBlocked = Array.isArray(meData?.blocked) && meData.blocked.includes(other.id);
  const blockedMe = Array.isArray(other.blocked) && other.blocked.includes(me.uid);
  const isPinned = Array.isArray(meData?.pinnedChats) && meData.pinnedChats.includes(chatId);
  const online = isOnlineNow(other);
  const isTyping = other.typingTo === me.uid;
  const statusText = isTyping ? 'typing…' : online ? 'online' : `last seen ${formatLastSeen(other.lastSeen)}`;
  const myClearedAt = toMillis(chat && chat.clearedAt && chat.clearedAt[me.uid]);

  // ---------- Live messages (latest N, with "load older") ----------
  useEffect(() => {
    const q = query(collection(db, 'chats', chatId, 'messages'), orderBy('timestamp', 'asc'), limitToLast(limitN));
    const unsub = onSnapshot(
      q,
      (snap) => {
        setMessages(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
        setLoading(false);
        setLoadError('');
      },
      (err) => {
        console.error('Messages listener failed:', err);
        setLoadError(
          err.code === 'permission-denied'
            ? 'You do not have permission to read this conversation (check Firestore rules).'
            : 'Could not load messages. Check your connection.',
        );
        setLoading(false);
      },
    );
    return unsub;
  }, [chatId, limitN]);

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  const visible = useMemo(
    () =>
      messages.filter((m) => {
        if (Array.isArray(m.deletedFor) && m.deletedFor.includes(me.uid)) return false;
        const t = toMillis(m.timestamp);
        if (myClearedAt && t && t <= myClearedAt) return false;
        return true;
      }),
    [messages, me.uid, myClearedAt],
  );

  const rows = useMemo(() => {
    const out = [];
    let lastDay = '';
    visible.forEach((m, i) => {
      const d = toDate(m.timestamp) || new Date();
      const day = d.toDateString();
      if (day !== lastDay) {
        out.push({ kind: 'day', key: `day-${day}`, label: formatDayLabel(d) });
        lastDay = day;
      }
      const prev = visible[i - 1];
      const grouped = !!prev && prev.senderId === m.senderId && out[out.length - 1].kind !== 'day';
      out.push({ kind: 'msg', key: m.id, msg: m, grouped });
    });
    return out;
  }, [visible]);

  // ---------- Read receipts ----------
  const markRead = useCallback(
    (list) => {
      if (document.hidden) return;
      const unread = list.filter((m) => m.senderId !== me.uid && m.status !== 'read');
      if (unread.length) {
        const batch = writeBatch(db);
        unread.slice(0, 400).forEach((m) => batch.update(doc(db, 'chats', chatId, 'messages', m.id), { status: 'read' }));
        batch.commit().catch(() => {});
      }
      const pendingBadge = Number(chat && chat.unreadCount && chat.unreadCount[me.uid]) || 0;
      if (unread.length || pendingBadge > 0) {
        updateDoc(doc(db, 'chats', chatId), { [`unreadCount.${me.uid}`]: 0 }).catch(() => {});
      }
    },
    [chatId, me.uid, chat],
  );

  useEffect(() => {
    markRead(messages);
  }, [messages, markRead]);

  useEffect(() => {
    const onVisible = () => {
      if (!document.hidden) markRead(messagesRef.current);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [markRead]);

  // ---------- Scroll behaviour ----------
  const scrollToBottom = useCallback((smooth = true) => {
    const el = listRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
    setNewCount(0);
    setShowJump(false);
  }, []);

  useLayoutEffect(() => {
    const el = listRef.current;
    if (!el) return;
    if (prevHeightRef.current !== null) {
      // older messages were prepended: keep the reader where they were
      el.scrollTop = el.scrollHeight - prevHeightRef.current;
      prevHeightRef.current = null;
      return;
    }
    const last = visible[visible.length - 1];
    const lastId = last ? last.id : null;
    if (lastId === lastIdRef.current) return;
    const isFirst = lastIdRef.current === null;
    lastIdRef.current = lastId;
    const mine = last && last.senderId === me.uid;
    if (isFirst || mine || nearBottomRef.current) {
      el.scrollTop = el.scrollHeight;
      setNewCount(0);
    } else if (last) {
      setNewCount((c) => c + 1);
    }
  }, [visible, me.uid]);

  const onScroll = () => {
    const el = listRef.current;
    if (!el) return;
    const dist = el.scrollHeight - el.scrollTop - el.clientHeight;
    nearBottomRef.current = dist < 120;
    setShowJump(dist > 400);
    if (dist < 120) setNewCount(0);
  };

  const loadOlder = () => {
    const el = listRef.current;
    if (el) prevHeightRef.current = el.scrollHeight;
    setLimitN((n) => n + PAGE_SIZE);
  };

  const onImageLoaded = () => {
    const el = listRef.current;
    if (el && nearBottomRef.current) el.scrollTop = el.scrollHeight;
  };

  // ---------- Typing indicator ----------
  const writeTyping = useCallback(
    (value) => {
      updateDoc(doc(db, 'users', me.uid), { typingTo: value ? other.id : null }).catch(() => {});
    },
    [me.uid, other.id],
  );

  const stopTyping = () => {
    const t = typingRef.current;
    clearTimeout(t.timer);
    if (t.active) {
      t.active = false;
      writeTyping(false);
    }
  };

  useEffect(() => {
    const t = typingRef.current;
    return () => {
      clearTimeout(t.timer);
      updateDoc(doc(db, 'users', me.uid), { typingTo: null }).catch(() => {});
    };
  }, [me.uid]);

  const autoGrow = (el) => {
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 130)}px`;
  };

  const onInputChange = (e) => {
    setInput(e.target.value);
    autoGrow(e.target);
    const t = typingRef.current;
    if (!t.active) {
      t.active = true;
      writeTyping(true);
    }
    clearTimeout(t.timer);
    t.timer = setTimeout(() => {
      t.active = false;
      writeTyping(false);
    }, 2000);
  };

  // ---------- Composer actions ----------
  const resetComposer = () => {
    setInput('');
    setReplyTo(null);
    setEditing(null);
    setPendingImage(null);
    setEmojiOpen(false);
    if (textareaRef.current) textareaRef.current.style.height = 'auto';
  };

  const attachImage = async (file) => {
    if (!file) return;
    setProcessing(true);
    try {
      setPendingImage(await processChatImage(file));
    } catch (err) {
      showToast(err.message || 'Could not attach image.', 'error');
    } finally {
      setProcessing(false);
    }
  };

  const submit = async (e) => {
    if (e) e.preventDefault();
    const text = input.trim();

    if (editing) {
      if (!text) return;
      const isLast = visible[visible.length - 1]?.id === editing.id;
      const target = editing;
      resetComposer();
      stopTyping();
      if (text !== target.text) {
        try {
          await editMessage({ chatId, messageId: target.id, text, isLast });
        } catch (err) {
          console.error(err);
          showToast('Could not edit the message.', 'error');
        }
      }
      return;
    }

    if (!text && !pendingImage) return;
    const payload = {
      chatId,
      senderId: me.uid,
      receiverId: other.id,
      text,
      imageUrl: pendingImage || '',
      replyTo: replyTo
        ? {
            id: replyTo.id,
            senderId: replyTo.senderId,
            text: replyTo.isDeleted ? '' : (replyTo.text || '').slice(0, 140),
            hasImage: !!replyTo.imageUrl && !replyTo.isDeleted,
          }
        : null,
    };
    resetComposer();
    stopTyping();
    try {
      await sendMessage(payload);
    } catch (err) {
      console.error(err);
      showToast('Message could not be sent. Check your connection and try again.', 'error');
      setInput(text);
      if (payload.imageUrl) setPendingImage(payload.imageUrl);
    }
  };

  const onKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !isCoarse()) {
      e.preventDefault();
      submit();
    } else if (e.key === 'Escape') {
      if (editing || replyTo) resetComposer();
    }
  };

  const onPaste = (e) => {
    const files = e.clipboardData ? Array.from(e.clipboardData.files) : [];
    const img = files.find((f) => f.type.startsWith('image/'));
    if (img) {
      e.preventDefault();
      attachImage(img);
    }
  };

  const addEmoji = (emoji) => {
    setInput((v) => v + emoji);
    textareaRef.current?.focus();
  };

  // ---------- Message actions ----------
  const actionMsg = actionId ? messages.find((m) => m.id === actionId) : null;
  const myReaction = actionMsg && actionMsg.reactions ? actionMsg.reactions[me.uid] : undefined;

  const guard = async (fn, errMsg) => {
    try {
      await fn();
    } catch (err) {
      console.error(err);
      showToast(errMsg, 'error');
    }
  };

  const react = (m, emoji) => {
    setActionId(null);
    return guard(
      () => toggleReaction(chatId, m.id, me.uid, emoji, m.reactions ? m.reactions[me.uid] : undefined),
      'Could not add reaction.',
    );
  };

  const startReply = (m) => {
    setActionId(null);
    setEditing(null);
    setReplyTo(m);
    textareaRef.current?.focus();
  };

  const startEdit = (m) => {
    setActionId(null);
    setReplyTo(null);
    setPendingImage(null);
    setEditing(m);
    setInput(m.text || '');
    setTimeout(() => {
      autoGrow(textareaRef.current);
      textareaRef.current?.focus();
    }, 0);
  };

  const copyText = async (m) => {
    setActionId(null);
    try {
      await navigator.clipboard.writeText(m.text || '');
      showToast('Copied to clipboard', 'success');
    } catch {
      showToast('Copy is not available in this browser.', 'error');
    }
  };

  const unsend = (m) => {
    setActionId(null);
    const isLast = visible[visible.length - 1]?.id === m.id;
    showConfirm(
      'Unsend message?',
      'This removes the message for everyone in this chat.',
      () => guard(() => unsendMessage({ chatId, messageId: m.id, isLast }), 'Could not unsend the message.'),
      { confirmLabel: 'Unsend', danger: true },
    );
  };

  const deleteForMe = (m) => {
    setActionId(null);
    return guard(() => deleteMessageForMe(chatId, m.id, me.uid), 'Could not delete the message.');
  };

  const jumpTo = (id) => {
    const el = document.getElementById(`msg-${id}`);
    if (!el) {
      showToast('The original message is not loaded.', 'info');
      return;
    }
    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    el.classList.add('flash');
    setTimeout(() => el.classList.remove('flash'), 1400);
  };

  // ---------- Chat menu ----------
  const clearChat = () => {
    setMenuOpen(false);
    showConfirm(
      'Clear this chat?',
      'Messages will be removed from your view only. The other person keeps their copy.',
      () => guard(() => clearChatFor(chatId, me.uid).then(() => showToast('Chat cleared', 'success')), 'Nothing to clear yet.'),
      { confirmLabel: 'Clear chat', danger: true },
    );
  };

  const toggleBlock = () => {
    setMenuOpen(false);
    const next = !iBlocked;
    const run = () =>
      guard(
        () => setBlocked(me.uid, other.id, next).then(() => showToast(next ? 'Contact blocked' : 'Contact unblocked', 'success')),
        'Could not update block status.',
      );
    if (next) {
      showConfirm(`Block ${other.name || 'this contact'}?`, 'You will no longer be able to exchange messages until you unblock them.', run, {
        confirmLabel: 'Block',
        danger: true,
      });
    } else {
      run();
    }
  };

  const togglePin = () => {
    setMenuOpen(false);
    return guard(
      () => setPinned(me.uid, chatId, !isPinned).then(() => showToast(isPinned ? 'Chat unpinned' : 'Chat pinned', 'success')),
      'Could not update pin.',
    );
  };

  const onWallpaper = async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const data = await processChatImage(file, 1400);
      localStorage.setItem(wallpaperKey, data);
      setWallpaper(data);
      showToast('Wallpaper updated', 'success');
    } catch (err) {
      showToast(err.message || 'Could not set wallpaper.', 'error');
    }
  };

  const resetWallpaper = () => {
    setMenuOpen(false);
    try {
      localStorage.removeItem(wallpaperKey);
    } catch {
      /* ignore */
    }
    setWallpaper('');
  };

  // ---------- Render ----------
  const renderMessage = ({ msg: m, grouped }) => {
    const isMe = m.senderId === me.uid;
    const reactionCounts = {};
    Object.values(m.reactions || {}).forEach((emoji) => {
      reactionCounts[emoji] = (reactionCounts[emoji] || 0) + 1;
    });
    const myOwn = m.reactions ? m.reactions[me.uid] : undefined;

    return (
      <div id={`msg-${m.id}`} key={m.id} className={`msg-row ${isMe ? 'me' : 'them'} ${grouped ? 'grouped' : ''}`}>
        <div
          className={`bubble ${m.isDeleted ? 'deleted' : ''}`}
          onClick={() => {
            if (isCoarse()) setActionId(m.id);
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            setActionId(m.id);
          }}
        >
          <button
            type="button"
            className="bubble-menu-btn"
            aria-label="Message options"
            onClick={(e) => {
              e.stopPropagation();
              setActionId(m.id);
            }}
          >
            <ChevronDown size={16} />
          </button>

          {m.replyTo && !m.isDeleted && (
            <button
              type="button"
              className="quote"
              onClick={(e) => {
                e.stopPropagation();
                jumpTo(m.replyTo.id);
              }}
            >
              <b>{m.replyTo.senderId === me.uid ? 'You' : other.name || other.username}</b>
              <span>{m.replyTo.text || (m.replyTo.hasImage ? '📷 Photo' : 'Message')}</span>
            </button>
          )}

          {m.imageUrl && !m.isDeleted && (
            <img
              src={m.imageUrl}
              alt="Shared"
              className="msg-img"
              onLoad={onImageLoaded}
              onClick={(e) => {
                e.stopPropagation();
                setLightbox(m.imageUrl);
              }}
            />
          )}

          {(m.isDeleted || m.text) && (
            <p className="msg-text">{m.isDeleted ? '🚫 This message was deleted' : m.text}</p>
          )}

          <span className="msg-meta">
            {m.isEdited && !m.isDeleted && <em>edited</em>}
            <time>{formatTime(m.timestamp)}</time>
            {isMe && !m.isDeleted && <Ticks msg={m} other={other} />}
          </span>

          {Object.keys(reactionCounts).length > 0 && !m.isDeleted && (
            <div className="reactions">
              {Object.entries(reactionCounts).map(([emoji, count]) => (
                <button
                  type="button"
                  key={emoji}
                  className={`react-chip ${myOwn === emoji ? 'mine' : ''}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    react(m, emoji);
                  }}
                >
                  {emoji}
                  {count > 1 && <span>{count}</span>}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  };

  const canSend = !processing && (!!input.trim() || !!pendingImage);

  return (
    <section className="chat-screen" onClick={() => setMenuOpen(false)}>
      <header className="chat-header">
        <button type="button" className="icon-btn chat-back" onClick={onBack} aria-label="Back to chats">
          <ArrowLeft size={22} />
        </button>
        <Avatar user={other} size={42} online={online} onClick={onOpenProfile} />
        <button type="button" className="chat-title" onClick={onOpenProfile}>
          <span className="chat-name">{other.name || other.username || 'User'}</span>
          <span className={`chat-status ${isTyping || online ? 'live' : ''}`} aria-live="polite">
            {statusText}
          </span>
        </button>
        <div className="header-actions">
          <input ref={wallpaperRef} type="file" accept="image/*" hidden onChange={onWallpaper} />
          <button
            type="button"
            className="icon-btn"
            aria-label="Chat menu"
            onClick={(e) => {
              e.stopPropagation();
              setMenuOpen((v) => !v);
            }}
          >
            <MoreVertical size={20} />
          </button>
          {menuOpen && (
            <div className="menu" onClick={(e) => e.stopPropagation()}>
              <button type="button" onClick={() => { setMenuOpen(false); onOpenProfile(); }}>
                <UserIcon size={16} /> View profile
              </button>
              <button type="button" onClick={togglePin}>
                <Pin size={16} /> {isPinned ? 'Unpin chat' : 'Pin chat'}
              </button>
              <button type="button" onClick={() => { setMenuOpen(false); wallpaperRef.current?.click(); }}>
                <ImageIcon size={16} /> Change wallpaper
              </button>
              {wallpaper && (
                <button type="button" onClick={resetWallpaper}>
                  <X size={16} /> Reset wallpaper
                </button>
              )}
              <button type="button" className="danger" onClick={toggleBlock}>
                <Ban size={16} /> {iBlocked ? 'Unblock contact' : 'Block contact'}
              </button>
              <button type="button" className="danger" onClick={clearChat}>
                <Trash size={16} /> Clear chat
              </button>
            </div>
          )}
        </div>
      </header>

      <div className="messages-wrap">
        <div
          className="messages"
          ref={listRef}
          onScroll={onScroll}
          style={
            wallpaper
              ? {
                  backgroundImage: `linear-gradient(rgba(0,0,0,.22),rgba(0,0,0,.22)),url("${wallpaper}")`,
                  backgroundSize: 'cover',
                  backgroundPosition: 'center',
                }
              : undefined
          }
        >
          {loadError && <div className="banner-warn">{loadError}</div>}

          {!loading && !loadError && messages.length >= limitN && (
            <button type="button" className="load-older" onClick={loadOlder}>
              Load older messages
            </button>
          )}

          {loading && (
            <div className="center-pad">
              <Spinner />
            </div>
          )}

          {!loading && !loadError && visible.length === 0 && (
            <div className="chat-hello">
              <Avatar user={other} size={72} />
              <h3>{other.name || other.username}</h3>
              <p>No messages yet. Say hello 👋</p>
            </div>
          )}

          {rows.map((row) =>
            row.kind === 'day' ? (
              <div className="day-chip" key={row.key}>
                <span>{row.label}</span>
              </div>
            ) : (
              renderMessage(row)
            ),
          )}
        </div>

        {showJump && (
          <button type="button" className="jump-btn" onClick={() => scrollToBottom(true)} aria-label="Jump to latest message">
            <ChevronDown size={22} />
            {newCount > 0 && <span className="badge">{newCount}</span>}
          </button>
        )}
      </div>

      <footer className="composer" onClick={(e) => e.stopPropagation()}>
        {iBlocked ? (
          <div className="composer-note">
            You blocked this contact.{' '}
            <button type="button" className="link-btn" onClick={toggleBlock}>
              Unblock
            </button>
          </div>
        ) : blockedMe ? (
          <div className="composer-note">You can no longer send messages in this conversation.</div>
        ) : (
          <>
            {editing && (
              <div className="composer-bar">
                <Edit3 size={18} />
                <div className="bar-text">
                  <b>Editing message</b>
                  <span>{editing.text}</span>
                </div>
                <button type="button" className="icon-btn tiny" onClick={resetComposer} aria-label="Cancel edit">
                  <X size={18} />
                </button>
              </div>
            )}
            {replyTo && !editing && (
              <div className="composer-bar">
                <Reply size={18} />
                <div className="bar-text">
                  <b>Replying to {replyTo.senderId === me.uid ? 'yourself' : other.name || other.username}</b>
                  <span>{replyTo.text || (replyTo.imageUrl ? '📷 Photo' : '')}</span>
                </div>
                <button type="button" className="icon-btn tiny" onClick={() => setReplyTo(null)} aria-label="Cancel reply">
                  <X size={18} />
                </button>
              </div>
            )}
            {(pendingImage || processing) && (
              <div className="composer-bar preview">
                {processing ? <Spinner size={20} /> : <img src={pendingImage} alt="Attachment preview" />}
                <div className="bar-text">
                  <b>{processing ? 'Preparing image…' : 'Photo ready'}</b>
                  <span>{processing ? '' : 'Add a caption (optional) and press send'}</span>
                </div>
                {pendingImage && (
                  <button type="button" className="icon-btn tiny" onClick={() => setPendingImage(null)} aria-label="Remove photo">
                    <X size={18} />
                  </button>
                )}
              </div>
            )}

            {emojiOpen && (
              <div className="emoji-panel">
                <div className="emoji-tabs">
                  {EMOJI_CATEGORIES.map((c, i) => (
                    <button
                      type="button"
                      key={c.id}
                      className={i === emojiCat ? 'on' : ''}
                      onClick={() => setEmojiCat(i)}
                      aria-label={c.label}
                      title={c.label}
                    >
                      {c.icon}
                    </button>
                  ))}
                </div>
                <div className="emoji-grid">
                  {EMOJI_CATEGORIES[emojiCat].emojis.map((em) => (
                    <button type="button" key={em} onClick={() => addEmoji(em)}>
                      {em}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <form className="composer-row" onSubmit={submit}>
              <button type="button" className="icon-btn" onClick={() => setEmojiOpen((v) => !v)} aria-label="Emoji">
                <Smile size={24} />
              </button>
              <input
                ref={fileRef}
                type="file"
                accept="image/*"
                hidden
                onChange={(e) => {
                  const f = e.target.files && e.target.files[0];
                  e.target.value = '';
                  attachImage(f);
                }}
              />
              <button type="button" className="icon-btn" onClick={() => fileRef.current?.click()} disabled={!!editing} aria-label="Attach photo">
                <Paperclip size={22} />
              </button>
              <textarea
                ref={textareaRef}
                rows={1}
                value={input}
                onChange={onInputChange}
                onKeyDown={onKeyDown}
                onPaste={onPaste}
                placeholder={editing ? 'Edit your message…' : 'Type a message'}
                aria-label="Message"
                enterKeyHint="send"
              />
              <button type="submit" className="send-btn" disabled={!canSend} aria-label={editing ? 'Save edit' : 'Send'}>
                {editing ? <Check size={20} /> : <Send size={20} />}
              </button>
            </form>
          </>
        )}
      </footer>

      {actionMsg && (
        <div
          className="overlay overlay-bottom"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setActionId(null);
          }}
        >
          <div className="action-sheet" role="dialog" aria-label="Message actions">
            {!actionMsg.isDeleted && (
              <div className="quick-reactions">
                {QUICK_REACTIONS.map((em) => (
                  <button type="button" key={em} className={myReaction === em ? 'on' : ''} onClick={() => react(actionMsg, em)}>
                    {em}
                  </button>
                ))}
              </div>
            )}
            <div className="action-list">
              {!actionMsg.isDeleted && (
                <button type="button" onClick={() => startReply(actionMsg)}>
                  <Reply size={18} /> Reply
                </button>
              )}
              {!actionMsg.isDeleted && actionMsg.text && (
                <button type="button" onClick={() => copyText(actionMsg)}>
                  <Copy size={18} /> Copy text
                </button>
              )}
              {!actionMsg.isDeleted && actionMsg.senderId === me.uid && actionMsg.text && !iBlocked && !blockedMe && (
                <button type="button" onClick={() => startEdit(actionMsg)}>
                  <Edit3 size={18} /> Edit
                </button>
              )}
              {!actionMsg.isDeleted && actionMsg.senderId === me.uid && (
                <button type="button" className="danger" onClick={() => unsend(actionMsg)}>
                  <Trash size={18} /> Unsend for everyone
                </button>
              )}
              <button type="button" className="danger" onClick={() => deleteForMe(actionMsg)}>
                <Trash2 size={18} /> Delete for me
              </button>
            </div>
          </div>
        </div>
      )}

      {lightbox && (
        <div className="lightbox" onClick={() => setLightbox(null)} role="dialog" aria-label="Image preview">
          <div className="lightbox-bar" onClick={(e) => e.stopPropagation()}>
            <a className="icon-btn light" href={lightbox} download="as-like-photo.jpg" aria-label="Download image">
              <Download size={22} />
            </a>
            <button type="button" className="icon-btn light" onClick={() => setLightbox(null)} aria-label="Close preview">
              <X size={24} />
            </button>
          </div>
          <img src={lightbox} alt="Full size" onClick={(e) => e.stopPropagation()} />
        </div>
      )}
    </section>
  );
}
