import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, signOut } from 'firebase/auth';
import { collection, doc, onSnapshot, query, serverTimestamp, updateDoc, where } from 'firebase/firestore';
import { MessageCircle } from 'lucide-react';
import { auth, db } from './firebase';
import { useAppearance } from './theme';
import { ensureProfile } from './services';
import { chatIdFor, friendlyAuthError, toMillis } from './utils';
import { ConfirmModal, Splash, Toast } from './components/ui';
import AuthScreen from './screens/AuthScreen';
import Sidebar from './screens/Sidebar';
import ChatScreen from './screens/ChatScreen';
import { EditProfileSheet, ProfileSheet, SettingsSheet } from './screens/Sheets';

export default function App() {
  const appearance = useAppearance();

  const [authReady, setAuthReady] = useState(false);
  const [currentUser, setCurrentUser] = useState(null);
  const [userData, setUserData] = useState(null);
  const [profileError, setProfileError] = useState('');
  const [retryKey, setRetryKey] = useState(0);

  const [users, setUsers] = useState([]);
  const [chats, setChats] = useState([]);
  const [chatsLoaded, setChatsLoaded] = useState(false);
  const [sentReqs, setSentReqs] = useState([]);
  const [receivedReqs, setReceivedReqs] = useState([]);
  const [dataError, setDataError] = useState('');

  const [activeUserId, setActiveUserId] = useState(null);
  const [sheet, setSheet] = useState(null);
  const [toast, setToast] = useState(null);
  const [confirm, setConfirm] = useState(null);

  const toastTimer = useRef(null);
  const seenRef = useRef(null);
  const uid = currentUser ? currentUser.uid : null;

  // ---------- Toast / confirm helpers ----------
  const showToast = useCallback((msg, type = 'info') => {
    setToast({ msg, type });
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 3200);
  }, []);

  const showConfirm = useCallback((title, message, onConfirm, opts = {}) => {
    setConfirm({
      title,
      message,
      ...opts,
      onConfirm: () => {
        setConfirm(null);
        onConfirm();
      },
    });
  }, []);

  const closeConfirm = useCallback(() => setConfirm(null), []);

  // ---------- Auth state ----------
  useEffect(
    () =>
      onAuthStateChanged(
        auth,
        (user) => {
          setCurrentUser(user);
          setAuthReady(true);
        },
        (err) => {
          console.error('Auth listener failed:', err);
          setAuthReady(true);
        },
      ),
    [],
  );

  // ---------- Live data (all listeners report errors instead of failing silently) ----------
  useEffect(() => {
    if (!uid) {
      setUserData(null);
      setUsers([]);
      setChats([]);
      setChatsLoaded(false);
      setSentReqs([]);
      setReceivedReqs([]);
      setActiveUserId(null);
      setSheet(null);
      setProfileError('');
      seenRef.current = null;
      return undefined;
    }

    setProfileError('');
    setDataError('');
    let timer = null;
    const onDataError = (label) => (err) => {
      console.error(`${label} listener failed:`, err);
      setDataError(
        err.code === 'permission-denied'
          ? 'Some data could not be loaded because of Firestore security rules.'
          : 'Some data could not be loaded. Check your connection.',
      );
    };

    const unsubProfile = onSnapshot(
      doc(db, 'users', uid),
      (snap) => {
        clearTimeout(timer);
        if (snap.exists()) {
          setUserData({ id: snap.id, ...snap.data() });
          setProfileError('');
        } else {
          // Signed in but no profile document (the old white-screen cause): create it.
          setUserData(null);
          timer = setTimeout(() => {
            const u = auth.currentUser;
            if (u) ensureProfile(u).catch((err) => setProfileError(friendlyAuthError(err)));
          }, 1500);
        }
      },
      (err) => {
        console.error('Profile listener failed:', err);
        setProfileError(friendlyAuthError(err));
      },
    );

    const unsubUsers = onSnapshot(
      collection(db, 'users'),
      (snap) => setUsers(snap.docs.map((d) => ({ id: d.id, ...d.data() })).filter((u) => u.id !== uid)),
      onDataError('Users'),
    );

    const unsubChats = onSnapshot(
      query(collection(db, 'chats'), where('participants', 'array-contains', uid)),
      (snap) => {
        setChats(snap.docs.map((d) => ({ id: d.id, ...d.data() })).filter((c) => Array.isArray(c.participants)));
        setChatsLoaded(true);
      },
      onDataError('Chats'),
    );

    const unsubSent = onSnapshot(
      query(collection(db, 'requests'), where('senderId', '==', uid)),
      (snap) => setSentReqs(snap.docs.map((d) => ({ id: d.id, ...d.data() }))),
      onDataError('Sent requests'),
    );
    const unsubReceived = onSnapshot(
      query(collection(db, 'requests'), where('receiverId', '==', uid)),
      (snap) => setReceivedReqs(snap.docs.map((d) => ({ id: d.id, ...d.data() }))),
      onDataError('Received requests'),
    );

    return () => {
      clearTimeout(timer);
      unsubProfile();
      unsubUsers();
      unsubChats();
      unsubSent();
      unsubReceived();
    };
  }, [uid, retryKey]);

  const requests = useMemo(() => {
    const map = new Map();
    [...sentReqs, ...receivedReqs].forEach((r) => map.set(r.id, r));
    return Array.from(map.values());
  }, [sentReqs, receivedReqs]);

  // ---------- Presence (online flag + heartbeat so crashed tabs expire) ----------
  useEffect(() => {
    if (!uid) return undefined;
    const ref = doc(db, 'users', uid);
    const setPresence = (online) =>
      updateDoc(
        ref,
        online
          ? { isOnline: true, lastSeen: serverTimestamp() }
          : { isOnline: false, lastSeen: serverTimestamp(), typingTo: null },
      ).catch(() => {});

    setPresence(!document.hidden);
    const onVisibility = () => setPresence(!document.hidden);
    const onLeave = () => setPresence(false);
    const heartbeat = setInterval(() => {
      if (!document.hidden) setPresence(true);
    }, 45000);

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onLeave);
    window.addEventListener('beforeunload', onLeave);
    return () => {
      clearInterval(heartbeat);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onLeave);
      window.removeEventListener('beforeunload', onLeave);
    };
  }, [uid]);

  // ---------- Browser back button closes chat / sheets instead of leaving the app ----------
  useEffect(() => {
    const onPop = () => {
      setSheet(null);
      setActiveUserId(null);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const openChat = (id) => {
    if (!activeUserId) window.history.pushState({ chat: true }, '');
    setActiveUserId(id);
    setSheet(null);
  };

  const closeChat = () => {
    if (window.history.state && window.history.state.chat) window.history.back();
    else setActiveUserId(null);
  };

  // ---------- Unread badge in the tab title + desktop notifications ----------
  const unreadTotal = useMemo(
    () => chats.reduce((sum, c) => sum + (Number(c.unreadCount && c.unreadCount[uid]) || 0), 0),
    [chats, uid],
  );

  useEffect(() => {
    document.title = unreadTotal > 0 ? `(${unreadTotal}) As Like` : 'As Like';
  }, [unreadTotal]);

  const activeChatId = uid && activeUserId ? chatIdFor(uid, activeUserId) : null;

  useEffect(() => {
    if (!chatsLoaded || !uid) return;
    const previous = seenRef.current;
    const next = new Map();
    chats.forEach((c) => {
      const t = toMillis(c.lastMessageTime);
      next.set(c.id, t);
      const isNew = previous && t > (previous.get(c.id) || 0);
      if (!isNew || !c.lastMessageSender || c.lastMessageSender === uid) return;
      const viewing = c.id === activeChatId && !document.hidden;
      if (viewing || typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
      const sender = users.find((u) => u.id === c.lastMessageSender);
      try {
        new Notification(sender?.name || 'New message', {
          body: c.lastMessage === 'isDeleted' ? 'Message deleted' : c.lastMessage,
          tag: c.id,
        });
      } catch {
        /* notifications can throw on some mobile browsers */
      }
    });
    seenRef.current = next;
  }, [chats, chatsLoaded, uid, users, activeChatId]);

  // ---------- Actions ----------
  const handleSignOut = async () => {
    try {
      await updateDoc(doc(db, 'users', uid), { isOnline: false, lastSeen: serverTimestamp(), typingTo: null });
    } catch {
      /* offline sign-out still works */
    }
    await signOut(auth);
  };

  const activeUser = activeUserId ? users.find((u) => u.id === activeUserId) || null : null;
  const profileUser = sheet && sheet.type === 'profile' ? users.find((u) => u.id === sheet.userId) || null : null;

  // ---------- Render: every state shows something, never a blank page ----------
  let content;
  if (!authReady) {
    content = <Splash label="Starting As Like…" />;
  } else if (!currentUser) {
    content = <AuthScreen />;
  } else if (profileError) {
    content = (
      <Splash label="We could not load your profile">
        <p style={{ maxWidth: 360, textAlign: 'center' }}>{profileError}</p>
        <div className="row-actions">
          <button type="button" className="btn btn-primary" onClick={() => setRetryKey((k) => k + 1)}>
            Try again
          </button>
          <button type="button" className="btn btn-ghost" onClick={() => signOut(auth)}>
            Sign out
          </button>
        </div>
      </Splash>
    );
  } else if (!userData) {
    content = <Splash label="Setting up your account…" />;
  } else {
    content = (
      <div className={`app-layout ${activeUser ? 'has-chat' : ''}`}>
        <aside className="sidebar-pane">
          <Sidebar
            me={currentUser}
            meData={userData}
            users={users}
            chats={chats}
            requests={requests}
            activeUserId={activeUserId}
            appearance={appearance}
            loadError={dataError}
            onOpenChat={openChat}
            onOpenProfile={(id) => setSheet({ type: 'profile', userId: id })}
            onOpenSettings={() => setSheet({ type: 'settings' })}
            onOpenEditProfile={() => setSheet({ type: 'edit' })}
            showToast={showToast}
          />
        </aside>

        <main className="chat-pane">
          {activeUser ? (
            <ChatScreen
              key={activeUser.id}
              me={currentUser}
              meData={userData}
              other={activeUser}
              chat={chats.find((c) => c.id === chatIdFor(currentUser.uid, activeUser.id))}
              onBack={closeChat}
              onOpenProfile={() => setSheet({ type: 'profile', userId: activeUser.id })}
              showToast={showToast}
              showConfirm={showConfirm}
            />
          ) : (
            <div className="chat-empty">
              <div className="brand-mark large">
                <MessageCircle size={34} />
              </div>
              <h2>As Like for web</h2>
              <p>Select a conversation, or open the People tab to start a new one.</p>
            </div>
          )}
        </main>

        {sheet && sheet.type === 'profile' && profileUser && (
          <ProfileSheet
            user={profileUser}
            me={currentUser}
            meData={userData}
            requests={requests}
            onMessage={() => openChat(profileUser.id)}
            onClose={() => setSheet(null)}
            showToast={showToast}
          />
        )}
        {sheet && sheet.type === 'edit' && (
          <EditProfileSheet me={currentUser} meData={userData} onClose={() => setSheet(null)} showToast={showToast} />
        )}
        {sheet && sheet.type === 'settings' && (
          <SettingsSheet
            me={currentUser}
            meData={userData}
            users={users}
            appearance={appearance}
            onClose={() => setSheet(null)}
            onEditProfile={() => setSheet({ type: 'edit' })}
            onSignOut={handleSignOut}
            showToast={showToast}
          />
        )}
      </div>
    );
  }

  return (
    <>
      {content}
      <ConfirmModal dialog={confirm} onCancel={closeConfirm} />
      <Toast toast={toast} />
    </>
  );
}
