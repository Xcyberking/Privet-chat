const admin = require('firebase-admin');
const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { onSchedule } = require('firebase-functions/v2/scheduler');
const { defineString } = require('firebase-functions/params');

admin.initializeApp();
const db = admin.firestore();
const ADMIN_EMAIL = defineString('ADMIN_EMAIL');

function requireAdmin(request) {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Login required.');
  const email = String(request.auth.token.email || '').trim().toLowerCase();
  const configured = String(ADMIN_EMAIL.value() || '').trim().toLowerCase();
  if (!configured || email !== configured) {
    throw new HttpsError('permission-denied', 'Admin access required.');
  }
}

async function removeUserBotChats(uid) {
  const chats = await db.collection('internalBotChats').where('userId', '==', uid).get();
  for (const chat of chats.docs) await db.recursiveDelete(chat.ref);
}

async function removeUserOwnedBots(uid) {
  const bots = await db.collection('internalBots').where('ownerUid', '==', uid).get();
  for (const bot of bots.docs) {
    const chats = await db.collection('internalBotChats').where('botId', '==', bot.id).get();
    for (const chat of chats.docs) await db.recursiveDelete(chat.ref);
    await bot.ref.delete();
  }
}

async function removeUserChatData(uid) {
  await removeUserBotChats(uid);
  const chatSnap = await db.collection('chats').where('participants', 'array-contains', uid).get();
  for (const chat of chatSnap.docs) {
    await db.recursiveDelete(chat.ref);
  }

  const [sent, received] = await Promise.all([
    db.collection('requests').where('senderId', '==', uid).get(),
    db.collection('requests').where('receiverId', '==', uid).get()
  ]);
  const unique = new Map();
  [...sent.docs, ...received.docs].forEach(item => unique.set(item.ref.path, item.ref));
  const refs = [...unique.values()];
  for (let i = 0; i < refs.length; i += 400) {
    const batch = db.batch();
    refs.slice(i, i + 400).forEach(ref => batch.delete(ref));
    await batch.commit();
  }
}

exports.manageChatUser = onCall({ region: 'us-central1' }, async (request) => {
  requireAdmin(request);
  const { uid, action } = request.data || {};
  if (typeof uid !== 'string' || !uid.trim() || uid === request.auth.uid) {
    throw new HttpsError('invalid-argument', 'A valid target UID is required. You cannot manage the account currently signed in.');
  }
  if (!['disable', 'enable', 'delete'].includes(action)) {
    throw new HttpsError('invalid-argument', 'Unsupported user action.');
  }

  // A secondary/duplicate account may use the same email as the configured
  // admin. Only the currently signed-in UID is protected, not every UID sharing
  // the admin email.
  let authUserExists = true;
  try {
    await admin.auth().getUser(uid);
  } catch (error) {
    if (error?.code === 'auth/user-not-found') {
      authUserExists = false;
    } else {
      console.error('manageChatUser getUser failed', { uid, action, code: error?.code, message: error?.message });
      throw new HttpsError('internal', 'Firebase Auth account lookup failed. Check Cloud Functions logs.', { originalCode: error?.code || 'unknown' });
    }
  }

  if (action === 'disable' || action === 'enable') {
    if (!authUserExists) {
      throw new HttpsError('not-found', 'Is UID ka Firebase Authentication account nahi mila. User list refresh karein.');
    }
    try {
      const disabled = action === 'disable';
      await admin.auth().updateUser(uid, { disabled });
      if (disabled) await admin.auth().revokeRefreshTokens(uid);
      await db.collection('users').doc(uid).set({
        isDisabled: disabled,
        disabledAt: disabled ? admin.firestore.FieldValue.serverTimestamp() : null
      }, { merge: true });
      return { success: true, disabled };
    } catch (error) {
      console.error('manageChatUser enable/disable failed', { uid, action, code: error?.code, message: error?.message });
      throw new HttpsError('internal', 'Account status update failed. Check Firebase Auth and Firestore permissions.', { originalCode: error?.code || 'unknown' });
    }
  }

  try {
    // Remove Firestore data first; this also cleans up stale profile-only users
    // whose Auth record was already removed manually.
    await removeUserChatData(uid);
    await removeUserOwnedBots(uid);
    await db.collection('users').doc(uid).delete();

    if (authUserExists) {
      await admin.auth().deleteUser(uid);
    }

    return { success: true, deleted: true, authUserDeleted: authUserExists };
  } catch (error) {
    console.error('manageChatUser delete failed', {
      uid,
      action,
      authUserExists,
      code: error?.code,
      message: error?.message,
      stack: error?.stack
    });
    throw new HttpsError(
      'internal',
      'Delete failed inside Firebase. Open Firebase Console > Functions > Logs and check manageChatUser for the detailed cause.',
      { originalCode: error?.code || 'unknown' }
    );
  }
});

exports.setChatAutoDeleteTimer = onCall({ region: 'us-central1' }, async (request) => {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Login required.');
  const hours = request.data?.hours;
  if (!Number.isInteger(hours) || hours < 0 || hours > 8760) {
    throw new HttpsError('invalid-argument', 'Hours must be an integer from 0 to 8760.');
  }
  const ref = db.collection('users').doc(request.auth.uid);
  if (hours === 0) {
    await ref.set({ chatAutoDeleteHours: 0, chatAutoDeleteAt: admin.firestore.FieldValue.delete() }, { merge: true });
    return { success: true, hours: 0 };
  }
  const expiresAt = admin.firestore.Timestamp.fromMillis(Date.now() + hours * 60 * 60 * 1000);
  await ref.set({
    chatAutoDeleteHours: hours,
    chatAutoDeleteAt: expiresAt
  }, { merge: true });
  return { success: true, hours, expiresAt: expiresAt.toDate().toISOString() };
});

// Runs hourly. The configured expiry time is stored in Firestore, not the browser,
// so it still works when the user is offline.
exports.expireChatTimers = onSchedule({ schedule: 'every 60 minutes', timeZone: 'Asia/Kolkata', region: 'us-central1' }, async () => {
  const due = await db.collection('users')
    .where('chatAutoDeleteAt', '<=', admin.firestore.Timestamp.now())
    .limit(100)
    .get();

  for (const userDoc of due.docs) {
    const uid = userDoc.id;
    await removeUserChatData(uid);
    await userDoc.ref.set({
      chatAutoDeleteAt: admin.firestore.FieldValue.delete(),
      chatAutoDeleteHours: 0,
      lastChatAutoDeletedAt: admin.firestore.FieldValue.serverTimestamp()
    }, { merge: true });
  }
});

exports.deleteMyChatAccount = onCall({ region: 'us-central1' }, async (request) => {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Login required.');
  const uid = request.auth.uid;
  await removeUserChatData(uid);
  await removeUserOwnedBots(uid);
  await db.collection('users').doc(uid).delete();
  await admin.auth().deleteUser(uid);
  return { success: true };
});


// -----------------------------------------------------------------------------
// Internal Privet-chat bot platform. These bots run only inside this application;
// no Telegram API, webhook, or external bot network is used.
// -----------------------------------------------------------------------------
const crypto = require('crypto');

function requireSignedIn(request) {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Login required.');
  return request.auth.uid;
}

function cleanBotText(value, maxLength, field, required = false) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (required && !text) throw new HttpsError('invalid-argument', field + ' is required.');
  if (text.length > maxLength) throw new HttpsError('invalid-argument', field + ' is too long.');
  return text;
}

function cleanBotRules(value, keyName) {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 30).map(item => {
    const key = String(item?.[keyName] || '').trim().toLowerCase().replace(/^\//, '');
    const response = cleanBotText(item?.response, 1000, 'Bot reply', true);
    if (!/^[a-z0-9_]{1,32}$/.test(key)) {
      throw new HttpsError('invalid-argument', 'Command/keyword format is invalid.');
    }
    return { [keyName]: key, response };
  });
}

function createBotToken() {
  const token = 'pcbot_' + crypto.randomBytes(30).toString('hex');
  return { token, tokenHash: crypto.createHash('sha256').update(token).digest('hex') };
}

async function getInternalBotOrThrow(botId) {
  if (typeof botId !== 'string' || !/^[A-Za-z0-9_-]{10,128}$/.test(botId)) {
    throw new HttpsError('invalid-argument', 'Valid bot ID required.');
  }
  const ref = db.collection('internalBots').doc(botId);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError('not-found', 'Bot not found.');
  return { ref, data: snap.data() };
}

async function assertCanManageBot(request, bot) {
  const uid = requireSignedIn(request);
  const email = String(request.auth.token.email || '').trim().toLowerCase();
  const configured = String(ADMIN_EMAIL.value() || '').trim().toLowerCase();
  const isAdminUser = Boolean(configured && email === configured);
  if (bot.ownerUid !== uid && !isAdminUser) {
    throw new HttpsError('permission-denied', 'You can manage only your own bots.');
  }
  return { uid, isAdminUser };
}

function safeBot(botId, bot) {
  return {
    id: botId,
    name: bot.name,
    username: bot.username,
    description: bot.description || '',
    welcomeMessage: bot.welcomeMessage || '',
    fallbackMessage: bot.fallbackMessage || '',
    commands: bot.commands || [],
    autoReplies: bot.autoReplies || [],
    ownerUid: bot.ownerUid,
    ownerName: bot.ownerName || '',
    isActive: Boolean(bot.isActive),
    isPublic: Boolean(bot.isPublic),
    messageCount: Number(bot.messageCount || 0),
    startCount: Number(bot.startCount || 0),
    createdAt: bot.createdAt?.toMillis?.() || null,
    lastActiveAt: bot.lastActiveAt?.toMillis?.() || null
  };
}

exports.createInternalBot = onCall({ region: 'us-central1' }, async (request) => {
  const uid = requireSignedIn(request);
  const data = request.data || {};
  const name = cleanBotText(data.name, 32, 'Bot name', true);
  const username = cleanBotText(data.username, 24, 'Bot username', true).toLowerCase().replace(/^@/, '');
  if (!/^[a-z][a-z0-9_]{2,23}$/.test(username)) {
    throw new HttpsError('invalid-argument', 'Username 3-24 characters ka ho, letter se start ho aur a-z, 0-9, underscore use kare.');
  }
  const duplicate = await db.collection('internalBots').where('username', '==', username).limit(1).get();
  if (!duplicate.empty) throw new HttpsError('already-exists', 'Yeh bot username pehle se use ho raha hai.');
  const token = createBotToken();
  const ref = db.collection('internalBots').doc();
  const owner = await db.collection('users').doc(uid).get();
  const commands = cleanBotRules(data.commands, 'command');
  const autoReplies = cleanBotRules(data.autoReplies, 'keyword');
  await ref.set({
    name, username,
    description: cleanBotText(data.description, 160, 'Description'),
    welcomeMessage: cleanBotText(data.welcomeMessage, 1000, 'Welcome message'),
    fallbackMessage: cleanBotText(data.fallbackMessage, 1000, 'Fallback message'),
    commands, autoReplies,
    ownerUid: uid,
    ownerName: owner.data()?.name || request.auth.token.name || 'Privet-chat user',
    ownerEmail: request.auth.token.email || '',
    isActive: true,
    isPublic: true,
    tokenHash: token.tokenHash,
    tokenPrefix: token.token.slice(0, 12),
    messageCount: 0,
    startCount: 0,
    createdAt: admin.firestore.FieldValue.serverTimestamp(),
    updatedAt: admin.firestore.FieldValue.serverTimestamp()
  });
  return { bot: { id: ref.id, token: token.token } };
});

exports.listInternalBots = onCall({ region: 'us-central1' }, async (request) => {
  const uid = requireSignedIn(request);
  const email = String(request.auth.token.email || '').trim().toLowerCase();
  const configured = String(ADMIN_EMAIL.value() || '').trim().toLowerCase();
  const isAdminUser = Boolean(configured && email === configured);
  const snapshot = await db.collection('internalBots').limit(500).get();
  const bots = snapshot.docs
    .filter(doc => {
      const bot = doc.data();
      return isAdminUser || bot.ownerUid === uid || (bot.isPublic === true && bot.isActive === true);
    })
    .map(doc => safeBot(doc.id, doc.data()))
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  return { bots, isAdmin: isAdminUser };
});

exports.updateInternalBot = onCall({ region: 'us-central1' }, async (request) => {
  const { ref, data: bot } = await getInternalBotOrThrow(request.data?.botId);
  await assertCanManageBot(request, bot);
  const data = request.data || {};
  const name = cleanBotText(data.name, 32, 'Bot name', true);
  const username = cleanBotText(data.username, 24, 'Bot username', true).toLowerCase().replace(/^@/, '');
  if (!/^[a-z][a-z0-9_]{2,23}$/.test(username)) throw new HttpsError('invalid-argument', 'Bot username format is invalid.');
  if (username !== bot.username) {
    const duplicate = await db.collection('internalBots').where('username', '==', username).limit(1).get();
    if (duplicate.docs.some(doc => doc.id !== ref.id)) throw new HttpsError('already-exists', 'Yeh bot username pehle se use ho raha hai.');
  }
  await ref.update({
    name, username,
    description: cleanBotText(data.description, 160, 'Description'),
    welcomeMessage: cleanBotText(data.welcomeMessage, 1000, 'Welcome message'),
    fallbackMessage: cleanBotText(data.fallbackMessage, 1000, 'Fallback message'),
    commands: cleanBotRules(data.commands, 'command'),
    autoReplies: cleanBotRules(data.autoReplies, 'keyword'),
    updatedAt: admin.firestore.FieldValue.serverTimestamp()
  });
  return { success: true };
});

exports.setInternalBotStatus = onCall({ region: 'us-central1' }, async (request) => {
  const { ref, data: bot } = await getInternalBotOrThrow(request.data?.botId);
  await assertCanManageBot(request, bot);
  if (typeof request.data?.active !== 'boolean') throw new HttpsError('invalid-argument', 'Active status must be boolean.');
  await ref.update({ isActive: request.data.active, updatedAt: admin.firestore.FieldValue.serverTimestamp() });
  return { success: true, isActive: request.data.active };
});

exports.deleteInternalBot = onCall({ region: 'us-central1' }, async (request) => {
  const { ref, data: bot } = await getInternalBotOrThrow(request.data?.botId);
  await assertCanManageBot(request, bot);
  const chats = await db.collection('internalBotChats').where('botId', '==', ref.id).get();
  for (const chat of chats.docs) await db.recursiveDelete(chat.ref);
  await ref.delete();
  return { success: true };
});

exports.regenerateInternalBotToken = onCall({ region: 'us-central1' }, async (request) => {
  const { ref, data: bot } = await getInternalBotOrThrow(request.data?.botId);
  await assertCanManageBot(request, bot);
  const token = createBotToken();
  await ref.update({
    tokenHash: token.tokenHash,
    tokenPrefix: token.token.slice(0, 12),
    updatedAt: admin.firestore.FieldValue.serverTimestamp()
  });
  return { token: token.token };
});

async function canUseInternalBot(request, bot) {
  const uid = requireSignedIn(request);
  const email = String(request.auth.token.email || '').trim().toLowerCase();
  const configured = String(ADMIN_EMAIL.value() || '').trim().toLowerCase();
  const isAdminUser = Boolean(configured && email === configured);
  const isOwner = bot.ownerUid === uid;
  if (!bot.isActive && !isOwner && !isAdminUser) {
    throw new HttpsError('failed-precondition', 'Yeh bot abhi stopped hai.');
  }
  if (!bot.isPublic && !isOwner && !isAdminUser) {
    throw new HttpsError('permission-denied', 'Yeh bot private hai.');
  }
  return { uid, isOwner, isAdminUser };
}

async function readInternalBotMessages(uid, botId) {
  const chatId = uid + '_' + botId;
  const snapshot = await db.collection('internalBotChats').doc(chatId)
    .collection('messages').orderBy('createdAt', 'asc').limitToLast(100).get();
  return snapshot.docs.map(doc => {
    const data = doc.data();
    return { id: doc.id, sender: data.sender, text: data.text, createdAt: data.createdAt?.toMillis?.() || Date.now() };
  });
}

exports.getInternalBotHistory = onCall({ region: 'us-central1' }, async (request) => {
  const { uid } = await (async () => {
    const { data: bot } = await getInternalBotOrThrow(request.data?.botId);
    return canUseInternalBot(request, bot);
  })();
  return { messages: await readInternalBotMessages(uid, request.data.botId) };
});

exports.sendInternalBotMessage = onCall({ region: 'us-central1' }, async (request) => {
  const text = cleanBotText(request.data?.text, 2000, 'Message', true);
  const { ref, data: bot } = await getInternalBotOrThrow(request.data?.botId);
  const { uid } = await canUseInternalBot(request, bot);
  const chatId = uid + '_' + ref.id;
  const chatRef = db.collection('internalBotChats').doc(chatId);
  await chatRef.set({ botId: ref.id, userId: uid, updatedAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
  const messagesRef = chatRef.collection('messages');
  const baseTime = Date.now();
  await messagesRef.add({ sender: 'user', text, createdAt: admin.firestore.Timestamp.fromMillis(baseTime) });

  const trimmed = text.trim();
  const lower = trimmed.toLowerCase();
  let reply = bot.fallbackMessage || 'Message mil gaya.';
  if (lower === '/start') {
    reply = bot.welcomeMessage || 'Namaste! Main aapka Privet-chat bot hoon.';
  } else if (lower === '/help') {
    const list = (bot.commands || []).map(item => '/' + item.command + ' — ' + item.response).join('\n');
    reply = 'Available commands:\n/start — Start this bot\n/help — Show help' + (list ? '\n' + list : '');
  } else if (lower.startsWith('/')) {
    const command = lower.slice(1).split(/[ @\s]/)[0];
    const match = (bot.commands || []).find(item => item.command === command);
    if (match) reply = match.response;
  } else {
    const match = (bot.autoReplies || []).find(item => lower.includes(item.keyword));
    if (match) reply = match.response;
  }
  await messagesRef.add({ sender: 'bot', text: reply, createdAt: admin.firestore.Timestamp.fromMillis(baseTime + 1) });
  await ref.update({
    messageCount: admin.firestore.FieldValue.increment(1),
    startCount: lower === '/start' ? admin.firestore.FieldValue.increment(1) : admin.firestore.FieldValue.increment(0),
    lastActiveAt: admin.firestore.FieldValue.serverTimestamp()
  });
  return { messages: await readInternalBotMessages(uid, ref.id), reply };
});
