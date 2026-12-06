import {
  addDoc,
  arrayRemove,
  arrayUnion,
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocs,
  increment,
  limit,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { db } from './firebase';

export const DEFAULT_BIO = 'Hey there! I am using As Like.';

// ---------- Profiles ----------

/**
 * Creates users/{uid} only if it does not exist yet.
 * This is the core fix for the "white screen after login" bug: previously the app
 * rendered nothing when a signed-in account had no profile document.
 */
export async function ensureProfile(user) {
  if (!user) return;
  const ref = doc(db, 'users', user.uid);
  const emailName = user.email ? user.email.split('@')[0] : '';
  const base =
    (emailName || user.displayName || 'user')
      .toLowerCase()
      .replace(/[^a-z0-9_.]/g, '')
      .slice(0, 14) || 'user';
  const username = `${base}_${user.uid.slice(0, 5)}`;

  await runTransaction(db, async (tx) => {
    const snap = await tx.get(ref);
    if (snap.exists()) return;
    tx.set(ref, {
      id: user.uid,
      name: user.displayName || emailName || 'New user',
      username,
      usernameLower: username.toLowerCase(),
      email: user.email || '',
      dob: '',
      gender: 'Other',
      profilePic: user.photoURL || '',
      bio: DEFAULT_BIO,
      isOnline: true,
      lastSeen: serverTimestamp(),
      typingTo: null,
      blocked: [],
      pinnedChats: [],
      authProvider: (user.providerData && user.providerData[0]?.providerId) || 'password',
      createdAt: serverTimestamp(),
    });
  });
}

export async function findUserByUsername(raw) {
  const value = (raw || '').trim();
  if (!value) return null;
  const users = collection(db, 'users');
  const attempts = [
    ['usernameLower', value.toLowerCase()],
    ['username', value],
  ];
  for (const [field, val] of attempts) {
    const snap = await getDocs(query(users, where(field, '==', val), limit(1)));
    if (!snap.empty) return { id: snap.docs[0].id, ...snap.docs[0].data() };
  }
  // Legacy: the old login screen also accepted the raw user id.
  if (/^[A-Za-z0-9]{20,40}$/.test(value)) {
    const direct = await getDoc(doc(db, 'users', value));
    if (direct.exists()) return { id: direct.id, ...direct.data() };
  }
  return null;
}

export async function isUsernameTaken(username, selfUid) {
  const found = await findUserByUsername(username);
  return !!found && found.id !== selfUid;
}

export const setBlocked = (myUid, otherId, blocked) =>
  updateDoc(doc(db, 'users', myUid), {
    blocked: blocked ? arrayUnion(otherId) : arrayRemove(otherId),
  });

export const setPinned = (myUid, chatId, pinned) =>
  updateDoc(doc(db, 'users', myUid), {
    pinnedChats: pinned ? arrayUnion(chatId) : arrayRemove(chatId),
  });

// ---------- Friend requests ----------

export const sendFriendRequest = (senderId, receiverId) =>
  addDoc(collection(db, 'requests'), {
    senderId,
    receiverId,
    status: 'pending',
    timestamp: serverTimestamp(),
  });

export const acceptRequest = (requestId) =>
  updateDoc(doc(db, 'requests', requestId), { status: 'accepted' });

export const removeRequest = (requestId) => deleteDoc(doc(db, 'requests', requestId));

// ---------- Messages ----------

export async function sendMessage({ chatId, senderId, receiverId, text = '', imageUrl = '', replyTo = null }) {
  const message = {
    senderId,
    text,
    timestamp: serverTimestamp(),
    status: 'sent',
    isEdited: false,
    isDeleted: false,
    deletedFor: [],
    reactions: {},
  };
  if (imageUrl) message.imageUrl = imageUrl;
  if (replyTo) message.replyTo = replyTo;

  await addDoc(collection(db, 'chats', chatId, 'messages'), message);

  // NOTE: nested object (not "unreadCount.uid" keys) so setDoc+merge stores a real map.
  await setDoc(
    doc(db, 'chats', chatId),
    {
      participants: [senderId, receiverId],
      lastMessage: text || (imageUrl ? '📷 Photo' : ''),
      lastMessageSender: senderId,
      lastMessageTime: serverTimestamp(),
      unreadCount: { [receiverId]: increment(1) },
    },
    { merge: true },
  );
}

export async function editMessage({ chatId, messageId, text, isLast }) {
  await updateDoc(doc(db, 'chats', chatId, 'messages', messageId), { text, isEdited: true });
  if (isLast) await updateDoc(doc(db, 'chats', chatId), { lastMessage: text }).catch(() => {});
}

export async function unsendMessage({ chatId, messageId, isLast }) {
  await updateDoc(doc(db, 'chats', chatId, 'messages', messageId), {
    isDeleted: true,
    text: '',
    imageUrl: deleteField(),
    replyTo: deleteField(),
    reactions: {},
  });
  if (isLast) await updateDoc(doc(db, 'chats', chatId), { lastMessage: 'isDeleted' }).catch(() => {});
}

export const deleteMessageForMe = (chatId, messageId, uid) =>
  updateDoc(doc(db, 'chats', chatId, 'messages', messageId), { deletedFor: arrayUnion(uid) });

export const toggleReaction = (chatId, messageId, uid, emoji, current) =>
  updateDoc(doc(db, 'chats', chatId, 'messages', messageId), {
    [`reactions.${uid}`]: current === emoji ? deleteField() : emoji,
  });

export const clearChatFor = (chatId, uid) =>
  updateDoc(doc(db, 'chats', chatId), { [`clearedAt.${uid}`]: serverTimestamp() });
