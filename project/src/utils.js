// ---------- Date helpers ----------
export const toDate = (value) => {
  if (!value) return null;
  const d = typeof value.toDate === 'function' ? value.toDate() : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
};

export const toMillis = (value) => {
  const d = toDate(value);
  return d ? d.getTime() : 0;
};

const isSameDay = (a, b) => a.toDateString() === b.toDateString();

export const formatTime = (value) => {
  const d = value instanceof Date ? value : toDate(value);
  if (!d) return '';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
};

export const formatLastSeen = (value) => {
  const d = toDate(value);
  if (!d) return 'recently';
  const now = new Date();
  const yesterday = new Date();
  yesterday.setDate(now.getDate() - 1);
  if (isSameDay(d, now)) return `today at ${formatTime(d)}`;
  if (isSameDay(d, yesterday)) return `yesterday at ${formatTime(d)}`;
  return `${d.toLocaleDateString([], { day: 'numeric', month: 'short' })} at ${formatTime(d)}`;
};

export const formatDayLabel = (d) => {
  const now = new Date();
  const yesterday = new Date();
  yesterday.setDate(now.getDate() - 1);
  if (isSameDay(d, now)) return 'Today';
  if (isSameDay(d, yesterday)) return 'Yesterday';
  const opts = { weekday: 'long', day: 'numeric', month: 'long' };
  if (d.getFullYear() !== now.getFullYear()) opts.year = 'numeric';
  return d.toLocaleDateString([], opts);
};

export const formatListTime = (value) => {
  const d = toDate(value);
  if (!d) return '';
  const now = new Date();
  const yesterday = new Date();
  yesterday.setDate(now.getDate() - 1);
  if (isSameDay(d, now)) return formatTime(d);
  if (isSameDay(d, yesterday)) return 'Yesterday';
  const diffDays = (now - d) / 86400000;
  if (diffDays < 6) return d.toLocaleDateString([], { weekday: 'short' });
  return d.toLocaleDateString([], { day: '2-digit', month: 'short' });
};

// ---------- Presence ----------
// A user counts as online only if the flag is set AND the heartbeat is recent.
// This stops "ghost online" users after a crashed tab or lost connection.
export const isOnlineNow = (user) => {
  if (!user || !user.isOnline) return false;
  const seen = toMillis(user.lastSeen);
  return !seen || Date.now() - seen < 150000;
};

// ---------- Ids ----------
export const chatIdFor = (a, b) => [a, b].sort().join('_');

// ---------- Images ----------
const loadImage = (file) =>
  new Promise((resolve, reject) => {
    if (!file || !file.type || !file.type.startsWith('image/')) {
      reject(new Error('Please choose an image file.'));
      return;
    }
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('This image could not be read. Try a JPG or PNG.'));
    };
    img.src = url;
  });

export async function processAvatar(file, size = 320) {
  if (!file) return null;
  const img = await loadImage(file);
  const side = Math.min(img.width, img.height);
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  canvas
    .getContext('2d')
    .drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, size, size);
  return canvas.toDataURL('image/jpeg', 0.82);
}

// Compress until the data URL fits comfortably inside Firestore's 1 MiB document limit.
export async function processChatImage(file, maxDim = 1000) {
  if (!file) return null;
  const img = await loadImage(file);
  let scale = Math.min(1, maxDim / Math.max(img.width, img.height));
  let quality = 0.72;
  for (let i = 0; i < 6; i += 1) {
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.width * scale));
    canvas.height = Math.max(1, Math.round(img.height * scale));
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    const data = canvas.toDataURL('image/jpeg', quality);
    if (data.length < 700000) return data;
    scale *= 0.75;
    quality = Math.max(0.5, quality - 0.05);
  }
  throw new Error('This image is too large to send.');
}

// ---------- Errors ----------
export function friendlyAuthError(error) {
  const map = {
    'auth/invalid-email': 'That email address looks invalid.',
    'auth/user-disabled': 'This account has been disabled.',
    'auth/user-not-found': 'No account found with those details.',
    'auth/wrong-password': 'Incorrect email or password.',
    'auth/invalid-credential': 'Incorrect email/username or password.',
    'auth/email-already-in-use': 'An account with this email already exists.',
    'auth/weak-password': 'Password is too weak. Use at least 6 characters.',
    'auth/too-many-requests': 'Too many attempts. Please wait a moment and try again.',
    'auth/network-request-failed': 'Network problem. Check your connection and retry.',
    'auth/popup-closed-by-user': 'The sign-in window was closed before finishing.',
    'auth/cancelled-popup-request': 'Another sign-in is already in progress.',
    'auth/popup-blocked': 'Your browser blocked the sign-in popup. Allow popups and try again.',
    'auth/account-exists-with-different-credential':
      'This email is already registered with a different sign-in method.',
    'auth/operation-not-allowed': 'This sign-in method is not enabled in Firebase.',
    'auth/unauthorized-domain':
      'This domain is not authorised in Firebase Authentication. Add it under Authorized domains.',
    'auth/requires-recent-login': 'For security, please sign in again and retry.',
    'auth/missing-password': 'Please enter your password.',
    'permission-denied': 'Permission denied by Firestore security rules.',
  };
  return map[error?.code] || error?.message || 'Something went wrong. Please try again.';
}
