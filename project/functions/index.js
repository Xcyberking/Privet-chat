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

async function removeUserChatData(uid) {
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
  if (typeof uid !== 'string' || !uid || uid === request.auth.uid) {
    throw new HttpsError('invalid-argument', 'A valid target user is required.');
  }
  if (!['disable', 'enable', 'delete'].includes(action)) {
    throw new HttpsError('invalid-argument', 'Unsupported user action.');
  }

  // Protect only the account currently making the request. Do not block by email:
  // Firebase can contain a second/legacy account with the same admin email, and the
  // primary admin must be able to remove that extra UID while signed in to the primary.
  await admin.auth().getUser(uid); // Validate that the target Firebase Auth account exists.

  if (action === 'disable' || action === 'enable') {
    const disabled = action === 'disable';
    await admin.auth().updateUser(uid, { disabled });
    if (disabled) await admin.auth().revokeRefreshTokens(uid);
    await db.collection('users').doc(uid).set({
      isDisabled: disabled,
      disabledAt: disabled ? admin.firestore.FieldValue.serverTimestamp() : null
    }, { merge: true });
    return { success: true, disabled };
  }

  await removeUserChatData(uid);
  await db.collection('users').doc(uid).delete();
  await admin.auth().deleteUser(uid);
  return { success: true, deleted: true };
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
  await db.collection('users').doc(uid).delete();
  await admin.auth().deleteUser(uid);
  return { success: true };
});
