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
  await db.collection('users').doc(uid).delete();
  await admin.auth().deleteUser(uid);
  return { success: true };
});
