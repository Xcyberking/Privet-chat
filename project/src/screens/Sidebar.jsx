import { useMemo, useState } from 'react';
import { MessageCircle, Moon, Pin, Search, Settings, Sun, UserPlus, Users, X } from 'lucide-react';
import { Avatar, EmptyState } from '../components/ui';
import { acceptRequest, removeRequest, sendFriendRequest } from '../services';
import { formatLastSeen, formatListTime, isOnlineNow, toMillis } from '../utils';

function previewOf(chat, myId) {
  const clearedAt = toMillis(chat.clearedAt && chat.clearedAt[myId]);
  const lastAt = toMillis(chat.lastMessageTime);
  if (!chat.lastMessage || (clearedAt && clearedAt >= lastAt)) {
    return { text: 'No messages yet', muted: true, empty: true };
  }
  if (chat.lastMessage === 'isDeleted') return { text: 'This message was deleted', muted: true };
  const prefix = chat.lastMessageSender === myId ? 'You: ' : '';
  return { text: `${prefix}${chat.lastMessage}` };
}

export default function Sidebar({
  me,
  meData,
  users,
  chats,
  requests,
  activeUserId,
  appearance,
  loadError,
  onOpenChat,
  onOpenProfile,
  onOpenSettings,
  onOpenEditProfile,
  showToast,
}) {
  const [tab, setTab] = useState('chats');
  const [search, setSearch] = useState('');
  const term = search.trim().toLowerCase();

  const usersById = useMemo(() => new Map(users.map((u) => [u.id, u])), [users]);
  const pinned = Array.isArray(meData?.pinnedChats) ? meData.pinnedChats : [];

  const chatRows = useMemo(() => {
    const matches = (u) =>
      !term || (u.name || '').toLowerCase().includes(term) || (u.username || '').toLowerCase().includes(term);
    return chats
      .map((chat) => {
        const otherId = chat.participants.find((id) => id !== me.uid);
        const other = usersById.get(otherId);
        if (!other || !matches(other)) return null;
        return { chat, other, isPinned: pinned.includes(chat.id), time: toMillis(chat.lastMessageTime) };
      })
      .filter(Boolean)
      .sort((a, b) => Number(b.isPinned) - Number(a.isPinned) || b.time - a.time);
  }, [chats, usersById, pinned, term, me.uid]);

  const peopleRows = useMemo(
    () =>
      users
        .filter(
          (u) =>
            !term || (u.name || '').toLowerCase().includes(term) || (u.username || '').toLowerCase().includes(term),
        )
        .sort(
          (a, b) =>
            Number(isOnlineNow(b)) - Number(isOnlineNow(a)) || (a.name || '').localeCompare(b.name || ''),
        ),
    [users, term],
  );

  const incoming = requests.filter((r) => r.receiverId === me.uid && r.status === 'pending');
  const outgoing = requests.filter((r) => r.senderId === me.uid && r.status === 'pending');

  const relationOf = (userId) =>
    requests.find(
      (r) =>
        (r.senderId === me.uid && r.receiverId === userId) || (r.senderId === userId && r.receiverId === me.uid),
    );

  const totalUnread = chats.reduce((sum, c) => sum + (Number(c.unreadCount && c.unreadCount[me.uid]) || 0), 0);

  const run = async (fn, okMsg) => {
    try {
      await fn();
      if (okMsg) showToast(okMsg, 'success');
    } catch (err) {
      console.error(err);
      showToast('Action failed. Please try again.', 'error');
    }
  };

  const personRow = (user, extra) => (
    <div className="person-row" key={user.id}>
      <button type="button" className="person-main" onClick={() => onOpenProfile(user.id)}>
        <Avatar user={user} size={46} online={isOnlineNow(user)} />
        <span className="person-text">
          <span className="person-name">{user.name || user.username}</span>
          <span className="person-sub">
            @{user.username} · {isOnlineNow(user) ? 'online' : `seen ${formatLastSeen(user.lastSeen)}`}
          </span>
        </span>
      </button>
      {extra}
    </div>
  );

  return (
    <div className="sidebar">
      <header className="side-header">
        <Avatar user={meData} size={40} onClick={onOpenEditProfile} />
        <h1 className="side-title">As Like</h1>
        <div className="side-actions">
          <button type="button" className="icon-btn" onClick={appearance.toggleMode} aria-label="Toggle dark mode">
            {document.documentElement.dataset.mode === 'dark' ? <Sun size={20} /> : <Moon size={20} />}
          </button>
          <button type="button" className="icon-btn" onClick={onOpenSettings} aria-label="Settings">
            <Settings size={20} />
          </button>
        </div>
      </header>

      <div className="search-box">
        <Search size={17} />
        <input
          type="search"
          placeholder="Search chats and people"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          aria-label="Search"
        />
        {search && (
          <button type="button" className="icon-btn tiny" onClick={() => setSearch('')} aria-label="Clear search">
            <X size={16} />
          </button>
        )}
      </div>

      <nav className="tabs" role="tablist">
        {[
          ['chats', 'Chats', totalUnread],
          ['people', 'People', 0],
          ['requests', 'Requests', incoming.length],
        ].map(([id, label, count]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            className={`tab ${tab === id ? 'active' : ''}`}
            onClick={() => setTab(id)}
          >
            {label}
            {count > 0 && <span className="badge">{count > 99 ? '99+' : count}</span>}
          </button>
        ))}
      </nav>

      {loadError && <div className="banner-warn">{loadError}</div>}

      <div className="side-list">
        {tab === 'chats' && (
          <>
            {chatRows.length === 0 && (
              <EmptyState
                icon={<MessageCircle size={44} />}
                title={term ? 'No matching chats' : 'No conversations yet'}
                text={term ? 'Try a different name.' : 'Open the People tab and say hello.'}
              />
            )}
            {chatRows.map(({ chat, other, isPinned, time }) => {
              const unread = Number(chat.unreadCount && chat.unreadCount[me.uid]) || 0;
              const p = previewOf(chat, me.uid);
              return (
                <button
                  type="button"
                  key={chat.id}
                  className={`chat-row ${activeUserId === other.id ? 'active' : ''}`}
                  onClick={() => onOpenChat(other.id)}
                >
                  <Avatar user={other} size={50} online={isOnlineNow(other)} />
                  <span className="row-main">
                    <span className="row-top">
                      <span className="row-name">{other.name || other.username}</span>
                      <span className={`row-time ${unread > 0 ? 'unread' : ''}`}>
                        {p.empty || !time ? '' : formatListTime(chat.lastMessageTime)}
                      </span>
                    </span>
                    <span className="row-bottom">
                      <span className={`row-preview ${p.muted ? 'muted' : ''}`}>{p.text}</span>
                      {isPinned && <Pin size={14} className="pin-ico" />}
                      {unread > 0 && <span className="badge">{unread > 99 ? '99+' : unread}</span>}
                    </span>
                  </span>
                </button>
              );
            })}
          </>
        )}

        {tab === 'people' && (
          <>
            {peopleRows.length === 0 && (
              <EmptyState icon={<Users size={44} />} title="No people found" text="Invite friends to join As Like." />
            )}
            {peopleRows.map((user) => {
              const rel = relationOf(user.id);
              return personRow(
                user,
                <div className="row-actions">
                  {!rel && (
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label="Send friend request"
                      title="Send friend request"
                      onClick={() => run(() => sendFriendRequest(me.uid, user.id), 'Friend request sent')}
                    >
                      <UserPlus size={19} />
                    </button>
                  )}
                  <button
                    type="button"
                    className="icon-btn accent"
                    aria-label="Message"
                    title="Message"
                    onClick={() => onOpenChat(user.id)}
                  >
                    <MessageCircle size={19} />
                  </button>
                </div>,
              );
            })}
          </>
        )}

        {tab === 'requests' && (
          <>
            <div className="section-title">Incoming ({incoming.length})</div>
            {incoming.length === 0 && <p className="section-empty">No pending requests.</p>}
            {incoming.map((r) => {
              const sender = usersById.get(r.senderId);
              if (!sender) return null;
              return personRow(
                sender,
                <div className="row-actions">
                  <button type="button" className="btn btn-sm btn-primary" onClick={() => run(() => acceptRequest(r.id), 'You are now friends')}>
                    Accept
                  </button>
                  <button type="button" className="btn btn-sm btn-ghost" onClick={() => run(() => removeRequest(r.id))}>
                    Decline
                  </button>
                </div>,
              );
            })}

            <div className="section-title">Sent ({outgoing.length})</div>
            {outgoing.length === 0 && <p className="section-empty">You have not sent any requests.</p>}
            {outgoing.map((r) => {
              const receiver = usersById.get(r.receiverId);
              if (!receiver) return null;
              return personRow(
                receiver,
                <div className="row-actions">
                  <button type="button" className="btn btn-sm btn-ghost" onClick={() => run(() => removeRequest(r.id), 'Request cancelled')}>
                    Cancel
                  </button>
                </div>,
              );
            })}
          </>
        )}
      </div>
    </div>
  );
}
