const admin = require('firebase-admin');
const { onCall, onRequest, HttpsError } = require('firebase-functions/v2/https');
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
  for (const chat of chats.docs) {
    const botId = chat.data().botId;
    if (botId) {
      const updates = await db.collection('internalBots').doc(botId).collection('updates')
        .where('payload.message.chat.id', '==', chat.id).get();
      for (const update of updates.docs) await update.ref.delete();
    }
    await db.recursiveDelete(chat.ref);
  }
}

async function removeUserOwnedBots(uid) {
  const bots = await db.collection('internalBots').where('ownerUid', '==', uid).get();
  for (const bot of bots.docs) {
    const chats = await db.collection('internalBotChats').where('botId', '==', bot.id).get();
    for (const chat of chats.docs) await db.recursiveDelete(chat.ref);
    await db.recursiveDelete(bot.ref);
    await db.collection('internalBotApiLimits').doc(bot.id).delete().catch(() => {});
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
const dns = require('dns').promises;
const net = require('net');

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

function safeBot(botId, bot, canManage = false) {
  return {
    id: botId,
    canManage,
    name: bot.name,
    username: bot.username,
    description: bot.description || '',
    welcomeMessage: bot.welcomeMessage || '',
    fallbackMessage: bot.fallbackMessage || '',
    commands: bot.commands || [],
    autoReplies: bot.autoReplies || [],
    ownerName: bot.ownerName || '',
    isActive: Boolean(bot.isActive),
    isPublic: Boolean(bot.isPublic),
    externalApiEnabled: Boolean(bot.externalApiEnabled),
    webhookEnabled: Boolean(bot.webhookUrl),
    messageCount: Number(bot.messageCount || 0),
    startCount: Number(bot.startCount || 0),
    createdAt: bot.createdAt?.toMillis?.() || null,
    lastActiveAt: bot.lastActiveAt?.toMillis?.() || null
  };
}

exports.createInternalBot = onCall({ region: 'us-central1' }, async (request) => {
  try {
    const uid = requireSignedIn(request);
    const data = request.data || {};
    const name = cleanBotText(data.name, 32, 'Bot name', true);
    const username = cleanBotText(data.username, 24, 'Bot username', true).toLowerCase().replace(/^@/, '');

    if (!/^[a-z][a-z0-9_]{2,23}$/.test(username)) {
      throw new HttpsError('invalid-argument', 'Username 3-24 characters ka ho, letter se start ho aur a-z, 0-9, underscore use kare.');
    }

    const commands = cleanBotRules(data.commands, 'command');
    const autoReplies = cleanBotRules(data.autoReplies, 'keyword');
    const description = cleanBotText(data.description, 160, 'Description');
    const welcomeMessage = cleanBotText(data.welcomeMessage, 1000, 'Welcome message');
    const fallbackMessage = cleanBotText(data.fallbackMessage, 1000, 'Fallback message');

    // Read the existing profile without requiring a profile document to exist.
    const owner = await db.collection('users').doc(uid).get();
    const token = createBotToken();
    const ref = db.collection('internalBots').doc();
    const usernameQuery = db.collection('internalBots').where('username', '==', username).limit(1);

    // Keep the username check and write atomic so two users cannot claim it together.
    await db.runTransaction(async (transaction) => {
      const duplicate = await transaction.get(usernameQuery);
      if (!duplicate.empty) {
        throw new HttpsError('already-exists', 'Yeh bot username pehle se use ho raha hai. Dusra username choose karein.');
      }
      transaction.set(ref, {
        name, username, description, welcomeMessage, fallbackMessage,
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
    });

    return { bot: { id: ref.id, token: token.token } };
  } catch (error) {
    if (error instanceof HttpsError) throw error;
    console.error('createInternalBot failed', {
      code: error?.code || 'unknown',
      message: error?.message || String(error),
      uid: request.auth?.uid || null
    });
    if (error?.code === 7 || error?.code === 'permission-denied') {
      throw new HttpsError('permission-denied', 'Firebase ne bot save karne ki permission deny ki. Cloud Functions service account aur Firestore access check karein.');
    }
    if (error?.code === 8 || error?.code === 'resource-exhausted') {
      throw new HttpsError('resource-exhausted', 'Firebase quota ya usage limit poori ho gayi hai. Thodi der baad try karein.');
    }
    throw new HttpsError('internal', 'Bot create nahi ho saka. Firebase Functions logs mein createInternalBot ka error record hua hai.', {
      originalCode: error?.code || 'unknown'
    });
  }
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
    .map(doc => safeBot(doc.id, doc.data(), isAdminUser || doc.data().ownerUid === uid))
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
  await db.recursiveDelete(ref);
  await db.collection('internalBotApiLimits').doc(ref.id).delete().catch(() => {});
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

function getInternalBotChatId(uid, botId) {
  return crypto.createHash('sha256').update(uid + ':' + botId).digest('hex');
}

async function readInternalBotMessages(uid, botId) {
  const chatId = getInternalBotChatId(uid, botId);
  const snapshot = await db.collection('internalBotChats').doc(chatId)
    .collection('messages').orderBy('createdAt', 'asc').limitToLast(100).get();
  return snapshot.docs.map(doc => {
    const data = doc.data();
    return {
      id: doc.id, sender: data.sender, text: data.text || '',
      type: data.type || 'text', mediaUrl: data.mediaUrl || '',
      caption: data.caption || '', createdAt: data.createdAt?.toMillis?.() || Date.now()
    };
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
  const chatId = getInternalBotChatId(uid, ref.id);
  const chatRef = db.collection('internalBotChats').doc(chatId);
  await chatRef.set({ botId: ref.id, userId: uid, updatedAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
  const messagesRef = chatRef.collection('messages');
  const baseTime = Date.now();
  const userMessageRef = await messagesRef.add({ sender: 'user', text, type: 'text', createdAt: admin.firestore.Timestamp.fromMillis(baseTime) });
  let update = null;
  if (bot.externalApiEnabled || bot.webhookUrl) {
    const updateId = Date.now() * 1000 + Math.floor(Math.random() * 1000);
    update = {
      update_id: updateId,
      message: {
        message_id: userMessageRef.id,
        date: Math.floor(baseTime / 1000),
        chat: { id: chatId, type: 'private' },
        from: { id: chatId, is_bot: false },
        text
      }
    };
    await db.collection('internalBots').doc(ref.id).collection('updates').doc(String(updateId)).set({
      updateId, payload: update, createdAt: admin.firestore.FieldValue.serverTimestamp()
    });
  }

  const trimmed = text.trim();
  const lower = trimmed.toLowerCase();
  let reply = bot.fallbackMessage || 'Message mil gaya.';
  if (bot.externalApiEnabled || bot.webhookUrl) {
    if (bot.webhookUrl && update) await sendWebhookUpdate(bot, ref.id, bot.tokenHash, update);
    reply = '';
  } else if (lower === '/start') {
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
  if (reply) await messagesRef.add({ sender: 'bot', text: reply, type: 'text', createdAt: admin.firestore.Timestamp.fromMillis(baseTime + 1) });
  await ref.update({
    messageCount: admin.firestore.FieldValue.increment(1),
    startCount: lower === '/start' ? admin.firestore.FieldValue.increment(1) : admin.firestore.FieldValue.increment(0),
    lastActiveAt: admin.firestore.FieldValue.serverTimestamp()
  });
  return { messages: await readInternalBotMessages(uid, ref.id), reply };
});


// -----------------------------------------------------------------------------
// External Bot API: any language can use HTTPS + JSON (Python, JS, PHP, etc.).
// This is Privet-chat's own API, not a Telegram API compatibility endpoint.
// -----------------------------------------------------------------------------
function apiReply(res, status, payload) {
  res.status(status).json(payload);
}

function apiError(res, status, description) {
  return apiReply(res, status, { ok: false, error_code: status, description });
}

function isPrivateIp(address) {
  if (net.isIPv4(address)) {
    const p = address.split('.').map(Number);
    return p[0] === 10 || p[0] === 127 || p[0] === 0 ||
      (p[0] === 169 && p[1] === 254) || (p[0] === 172 && p[1] >= 16 && p[1] <= 31) ||
      (p[0] === 192 && p[1] === 168) || (p[0] === 100 && p[1] >= 64 && p[1] <= 127) ||
      p[0] >= 224;
  }
  if (net.isIPv6(address)) {
    const value = address.toLowerCase();
    if (value.startsWith('::ffff:') && net.isIPv4(value.slice(7))) return isPrivateIp(value.slice(7));
    return value === '::1' || value === '::' || value.startsWith('fc') ||
      value.startsWith('fd') || value.startsWith('fe8') || value.startsWith('fe9') ||
      value.startsWith('fea') || value.startsWith('feb') || value.startsWith('::ffff:127.') ||
      value.startsWith('::ffff:10.') || value.startsWith('::ffff:192.168.');
  }
  return true;
}

async function validateWebhookUrl(value) {
  let url;
  try { url = new URL(value); } catch { throw new HttpsError('invalid-argument', 'Webhook URL is invalid.'); }
  if (url.protocol !== 'https:' || url.username || url.password || !url.hostname ||
      url.hostname === 'localhost' || url.hostname.endsWith('.local') || net.isIP(url.hostname)) {
    throw new HttpsError('invalid-argument', 'Webhook must be a public HTTPS URL.');
  }
  let addresses;
  try { addresses = await dns.lookup(url.hostname, { all: true, verbatim: true }); }
  catch { throw new HttpsError('invalid-argument', 'Webhook hostname could not be resolved.'); }
  if (!addresses.length || addresses.some(item => isPrivateIp(item.address))) {
    throw new HttpsError('invalid-argument', 'Webhook hostname must resolve only to public IP addresses.');
  }
  return url.toString();
}

async function authenticateBotApi(req) {
  const auth = String(req.get('authorization') || '');
  const match = auth.match(/^Bearer\s+(pcbot_[a-f0-9]{60})$/i);
  if (!match) throw new HttpsError('unauthenticated', 'Send the bot token as Authorization: Bearer <TOKEN>.');
  const tokenHash = crypto.createHash('sha256').update(match[1]).digest('hex');
  const snapshot = await db.collection('internalBots').where('tokenHash', '==', tokenHash).limit(1).get();
  if (snapshot.empty) throw new HttpsError('unauthenticated', 'Invalid bot token.');
  const doc = snapshot.docs[0];
  const bot = doc.data();
  if (!bot.isActive) throw new HttpsError('failed-precondition', 'This bot is stopped.');
  const rateRef = db.collection('internalBotApiLimits').doc(doc.id);
  await db.runTransaction(async transaction => {
    const rateSnap = await transaction.get(rateRef);
    const now = Date.now();
    const current = rateSnap.exists ? rateSnap.data() : {};
    const windowStart = Number(current.windowStart || 0);
    const count = windowStart > now - 60000 ? Number(current.count || 0) + 1 : 1;
    if (count > 120) throw new HttpsError('resource-exhausted', 'Rate limit reached. Maximum 120 API requests per minute.');
    transaction.set(rateRef, { windowStart: windowStart > now - 60000 ? windowStart : now, count });
  });
  return { botId: doc.id, bot, tokenHash };
}

async function sendWebhookUpdate(bot, botId, tokenHash, update) {
  if (!bot.webhookUrl) return;
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    const body = JSON.stringify(update);
    const signature = crypto.createHmac('sha256', tokenHash).update(body).digest('hex');
    let response;
    try {
      response = await fetch(bot.webhookUrl, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'X-Privet-Bot-Id': botId,
          'X-Privet-Signature': 'sha256=' + signature,
          ...(bot.webhookSecret ? { 'X-Privet-Secret-Token': bot.webhookSecret } : {})
        },
        body,
        redirect: 'manual',
        signal: controller.signal
      });
    } finally {
      clearTimeout(timeout);
    }
    if (response.ok) {
      await db.collection('internalBots').doc(botId).collection('updates').doc(String(update.update_id)).delete().catch(() => {});
    }
    await db.collection('internalBots').doc(botId).update({
      webhookLastStatus: response.status,
      webhookLastAt: admin.firestore.FieldValue.serverTimestamp(),
      webhookLastError: response.ok ? '' : 'Webhook returned HTTP ' + response.status
    });
  } catch (error) {
    await db.collection('internalBots').doc(botId).update({
      webhookLastAt: admin.firestore.FieldValue.serverTimestamp(),
      webhookLastError: String(error?.message || 'Webhook delivery failed').slice(0, 300)
    }).catch(() => {});
  }
}

exports.internalBotApi = onRequest({
  region: 'us-central1',
  cors: true,
  maxInstances: 20,
  timeoutSeconds: 30
}, async (req, res) => {
  if (req.method === 'OPTIONS') return res.status(204).send('');
  if (req.method !== 'POST') return apiError(res, 405, 'Use POST with a JSON body.');
  try {
    const method = String(req.path || '').split('/').filter(Boolean).pop() || '';
    const { botId, bot, tokenHash } = await authenticateBotApi(req);
    const body = req.body && typeof req.body === 'object' ? req.body : {};

    if (method === 'getMe') {
      await db.collection('internalBots').doc(botId).update({ externalApiEnabled: true });
      return apiReply(res, 200, { ok: true, result: {
        id: botId, is_bot: true, username: bot.username, first_name: bot.name,
        description: bot.description || '', is_active: Boolean(bot.isActive)
      }});
    }

    if (method === 'getUpdates') {
      if (bot.webhookUrl) return apiError(res, 409, 'Delete the webhook before using polling.');
      await db.collection('internalBots').doc(botId).update({ externalApiEnabled: true });
      const offset = Number(body.offset || 0);
      const requestedLimit = Number(body.limit || 50);
      const limit = Number.isFinite(requestedLimit) ? Math.min(100, Math.max(1, Math.floor(requestedLimit))) : 50;
      if (Number.isFinite(offset) && offset > 0) {
        const old = await db.collection('internalBots').doc(botId).collection('updates')
          .where('updateId', '<', offset).limit(400).get();
        if (!old.empty) {
          const batch = db.batch();
          old.docs.forEach(doc => batch.delete(doc.ref));
          await batch.commit();
        }
      }
      const snapshot = await db.collection('internalBots').doc(botId).collection('updates')
        .where('updateId', '>=', Number.isFinite(offset) ? offset : 0)
        .orderBy('updateId', 'asc').limit(limit).get();
      return apiReply(res, 200, { ok: true, result: snapshot.docs.map(doc => doc.data().payload) });
    }

    if (method === 'setWebhook') {
      const webhookUrl = await validateWebhookUrl(body.url);
      const secret = cleanBotText(body.secret_token, 256, 'Webhook secret');
      await db.collection('internalBots').doc(botId).update({
        externalApiEnabled: true,
        webhookUrl, webhookSecret: secret,
        webhookSetAt: admin.firestore.FieldValue.serverTimestamp(),
        webhookLastError: ''
      });
      return apiReply(res, 200, { ok: true, result: true });
    }

    if (method === 'deleteWebhook') {
      await db.collection('internalBots').doc(botId).update({
        webhookUrl: '', webhookSecret: '', webhookSetAt: admin.firestore.FieldValue.delete(),
        externalApiEnabled: true
      });
      return apiReply(res, 200, { ok: true, result: true });
    }

    if (method === 'getWebhookInfo') {
      return apiReply(res, 200, { ok: true, result: {
        url: bot.webhookUrl || '', last_error_message: bot.webhookLastError || '',
        last_status: bot.webhookLastStatus || null,
        last_delivery_at: bot.webhookLastAt?.toMillis?.() || null
      }});
    }

    if (method === 'setMyCommands') {
      const commands = cleanBotRules((body.commands || []).map(item => ({
        command: item.command, response: item.description || item.response || 'Command'
      })), 'command').map(item => ({ command: item.command, description: item.response.slice(0, 256) }));
      await db.collection('internalBots').doc(botId).update({ apiCommands: commands });
      return apiReply(res, 200, { ok: true, result: true });
    }

    if (method === 'getMyCommands') {
      return apiReply(res, 200, { ok: true, result: bot.apiCommands || [] });
    }

    if (method === 'sendMessage' || method === 'sendPhoto' || method === 'sendDocument') {
      const chatId = cleanBotText(String(body.chat_id || ''), 128, 'chat_id', true);
      const chatRef = db.collection('internalBotChats').doc(chatId);
      const chatSnap = await chatRef.get();
      if (!chatSnap.exists || chatSnap.data().botId !== botId) {
        return apiError(res, 404, 'Chat not found for this bot.');
      }
      const textValue = cleanBotText(body.text || body.caption || '', 4000, 'Message text');
      let type = 'text';
      let mediaUrl = '';
      if (method === 'sendPhoto' || method === 'sendDocument') {
        const mediaValue = method === 'sendPhoto' ? body.photo : body.document;
        const mediaUrlValue = await validateWebhookUrl(cleanBotText(mediaValue, 2048, 'media URL', true));
        type = method === 'sendPhoto' ? 'image' : 'document';
        mediaUrl = mediaUrlValue;
      } else if (!textValue) {
        return apiError(res, 400, 'text is required.');
      }
      const message = {
        sender: 'bot', type, text: textValue, caption: textValue, mediaUrl,
        createdAt: admin.firestore.Timestamp.now()
      };
      const messageRef = await chatRef.collection('messages').add(message);
      await db.collection('internalBots').doc(botId).update({
        messageCount: admin.firestore.FieldValue.increment(1),
        lastActiveAt: admin.firestore.FieldValue.serverTimestamp()
      });
      return apiReply(res, 200, { ok: true, result: {
        message_id: messageRef.id, chat: { id: chatId }, text: textValue,
        photo: type === 'image' ? mediaUrl : undefined,
        document: type === 'document' ? mediaUrl : undefined
      }});
    }

    if (method === 'getBotStats') {
      return apiReply(res, 200, { ok: true, result: {
        message_count: Number(bot.messageCount || 0),
        start_count: Number(bot.startCount || 0),
        is_active: Boolean(bot.isActive),
        created_at: bot.createdAt?.toMillis?.() || null,
        last_active_at: bot.lastActiveAt?.toMillis?.() || null
      }});
    }

    return apiError(res, 404, 'Unknown method. Supported: getMe, getUpdates, setWebhook, deleteWebhook, getWebhookInfo, sendMessage, sendPhoto, sendDocument, setMyCommands, getMyCommands, getBotStats.');
  } catch (error) {
    const status = error instanceof HttpsError
      ? ({ unauthenticated: 401, 'permission-denied': 403, 'not-found': 404, 'invalid-argument': 400, 'failed-precondition': 409, 'resource-exhausted': 429 }[error.code] || 500)
      : 500;
    console.error('internalBotApi error', error);
    return apiError(res, status, error.message || 'Internal server error.');
  }
});
