import { useState } from 'react';
import { EmailAuthProvider, GoogleAuthProvider, deleteUser, reauthenticateWithCredential, reauthenticateWithPopup } from 'firebase/auth';
import { deleteDoc, doc, updateDoc } from 'firebase/firestore';
import { Bell, Camera, LogOut, MessageCircle, Trash2, UserPlus } from 'lucide-react';
import { auth, db } from '../firebase';
import { Avatar, Sheet, Spinner } from '../components/ui';
import { THEME_PRESETS } from '../theme';
import { acceptRequest, removeRequest, sendFriendRequest, setBlocked } from '../services';
import { formatLastSeen, friendlyAuthError, isOnlineNow, processAvatar, toDate } from '../utils';

// ---------------------------------------------------------------- Profile ---
export function ProfileSheet({ user, me, meData, requests, onMessage, onClose, showToast }) {
  const rel = requests.find(
    (r) => (r.senderId === me.uid && r.receiverId === user.id) || (r.senderId === user.id && r.receiverId === me.uid),
  );
  const iBlocked = Array.isArray(meData?.blocked) && meData.blocked.includes(user.id);
  const online = isOnlineNow(user);
  const joined = toDate(user.createdAt);

  const run = async (fn, ok) => {
    try {
      await fn();
      if (ok) showToast(ok, 'success');
    } catch (err) {
      console.error(err);
      showToast('Action failed. Please try again.', 'error');
    }
  };

  let friendButton;
  if (!rel) {
    friendButton = (
      <button type="button" className="btn btn-outline" onClick={() => run(() => sendFriendRequest(me.uid, user.id), 'Friend request sent')}>
        <UserPlus size={18} /> Add friend
      </button>
    );
  } else if (rel.status === 'accepted') {
    friendButton = (
      <button type="button" className="btn btn-outline" disabled>
        Friends
      </button>
    );
  } else if (rel.receiverId === me.uid) {
    friendButton = (
      <button type="button" className="btn btn-outline" onClick={() => run(() => acceptRequest(rel.id), 'You are now friends')}>
        Accept request
      </button>
    );
  } else {
    friendButton = (
      <button type="button" className="btn btn-outline" onClick={() => run(() => removeRequest(rel.id), 'Request cancelled')}>
        Cancel request
      </button>
    );
  }

  return (
    <Sheet title="Profile" onClose={onClose}>
      <div className="profile-hero">
        <Avatar user={user} size={112} online={online} />
        <h3>{user.name || user.username}</h3>
        <p className="muted">@{user.username}</p>
        <p className={`status-line ${online ? 'live' : ''}`}>{online ? 'Online' : `Last seen ${formatLastSeen(user.lastSeen)}`}</p>
      </div>

      <div className="info-card">
        <span className="info-label">About</span>
        <p>{user.bio || 'No bio yet.'}</p>
        {joined && (
          <>
            <span className="info-label">Member since</span>
            <p>{joined.toLocaleDateString([], { month: 'long', year: 'numeric' })}</p>
          </>
        )}
      </div>

      <div className="profile-actions">
        <button type="button" className="btn btn-primary" onClick={onMessage} disabled={iBlocked}>
          <MessageCircle size={18} /> Message
        </button>
        {friendButton}
      </div>
      <button
        type="button"
        className="btn btn-ghost btn-block danger-text"
        onClick={() => run(() => setBlocked(me.uid, user.id, !iBlocked), iBlocked ? 'Contact unblocked' : 'Contact blocked')}
      >
        {iBlocked ? 'Unblock contact' : 'Block contact'}
      </button>
    </Sheet>
  );
}

// ----------------------------------------------------------- Edit profile ---
export function EditProfileSheet({ me, meData, onClose, showToast }) {
  const [name, setName] = useState(meData?.name || '');
  const [bio, setBio] = useState(meData?.bio || '');
  const [pic, setPic] = useState(meData?.profilePic || '');
  const [saving, setSaving] = useState(false);

  const pickPhoto = async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      setPic(await processAvatar(file));
    } catch (err) {
      showToast(err.message, 'error');
    }
  };

  const save = async () => {
    if (!name.trim()) {
      showToast('Name cannot be empty.', 'error');
      return;
    }
    setSaving(true);
    try {
      await updateDoc(doc(db, 'users', me.uid), { name: name.trim(), bio: bio.trim(), profilePic: pic });
      showToast('Profile updated', 'success');
      onClose();
    } catch (err) {
      console.error(err);
      showToast('Could not save your profile.', 'error');
      setSaving(false);
    }
  };

  return (
    <Sheet title="Edit profile" onClose={onClose}>
      <div className="profile-hero">
        <label className="avatar-edit">
          <Avatar user={{ ...meData, name, profilePic: pic }} size={112} />
          <span className="avatar-edit-badge">
            <Camera size={18} />
          </span>
          <input type="file" accept="image/*" hidden onChange={pickPhoto} />
        </label>
        {pic && (
          <button type="button" className="link-btn" onClick={() => setPic('')}>
            Remove photo
          </button>
        )}
      </div>

      <label className="field">
        <span>Name</span>
        <input className="input" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />
      </label>
      <label className="field">
        <span>
          Bio <small>{bio.length}/140</small>
        </span>
        <textarea className="input" rows={3} value={bio} maxLength={140} onChange={(e) => setBio(e.target.value)} />
      </label>
      <p className="muted small">Username: @{meData?.username}</p>

      <button type="button" className="btn btn-primary btn-block" onClick={save} disabled={saving}>
        {saving ? <Spinner size={18} /> : 'Save changes'}
      </button>
    </Sheet>
  );
}

// --------------------------------------------------------------- Settings ---
export function SettingsSheet({ me, meData, users, appearance, onClose, onEditProfile, onSignOut, showToast }) {
  const notifSupported = typeof Notification !== 'undefined';
  const [perm, setPerm] = useState(notifSupported ? Notification.permission : 'unsupported');
  const [deleting, setDeleting] = useState(false);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const blockedUsers = (Array.isArray(meData?.blocked) ? meData.blocked : [])
    .map((id) => users.find((u) => u.id === id))
    .filter(Boolean);
  const isGoogle = me.providerData && me.providerData[0]?.providerId === 'google.com';

  const enableNotifications = async () => {
    try {
      setPerm(await Notification.requestPermission());
    } catch {
      showToast('Notifications are not available here.', 'error');
    }
  };

  const confirmDelete = async () => {
    setBusy(true);
    setError('');
    try {
      const user = auth.currentUser;
      if (isGoogle) await reauthenticateWithPopup(user, new GoogleAuthProvider());
      else await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email, password));
      await deleteDoc(doc(db, 'users', user.uid)).catch(() => {});
      await deleteUser(user);
    } catch (err) {
      setError(friendlyAuthError(err));
      setBusy(false);
    }
  };

  return (
    <Sheet title="Settings" onClose={onClose}>
      <button type="button" className="setting-row" onClick={onEditProfile}>
        <Avatar user={meData} size={52} />
        <span className="setting-text">
          <b>{meData?.name}</b>
          <small>@{meData?.username} · Edit profile</small>
        </span>
      </button>

      <h4 className="group-title">Appearance</h4>
      <div className="seg" role="radiogroup" aria-label="Colour mode">
        {[
          ['system', 'System'],
          ['light', 'Light'],
          ['dark', 'Dark'],
        ].map(([id, label]) => (
          <button key={id} type="button" role="radio" aria-checked={appearance.mode === id} className={appearance.mode === id ? 'on' : ''} onClick={() => appearance.setMode(id)}>
            {label}
          </button>
        ))}
      </div>
      <div className="swatches">
        {THEME_PRESETS.map((p) => (
          <button
            key={p.name}
            type="button"
            className={`swatch ${appearance.preset === p.name ? 'on' : ''}`}
            onClick={() => appearance.setPreset(p.name)}
            aria-label={`${p.name} theme`}
            title={p.name}
            style={{ background: `linear-gradient(135deg, ${p.primary}, ${p.accent})` }}
          />
        ))}
      </div>

      <h4 className="group-title">Notifications</h4>
      <div className="setting-row static">
        <Bell size={20} />
        <span className="setting-text">
          <b>Desktop notifications</b>
          <small>
            {perm === 'granted' && 'Enabled while the app is open in a tab.'}
            {perm === 'denied' && 'Blocked in your browser settings.'}
            {perm === 'default' && 'Get alerted when a message arrives in the background.'}
            {perm === 'unsupported' && 'Not supported on this browser.'}
          </small>
        </span>
        {perm === 'default' && (
          <button type="button" className="btn btn-sm btn-primary" onClick={enableNotifications}>
            Enable
          </button>
        )}
      </div>

      <h4 className="group-title">Blocked contacts</h4>
      {blockedUsers.length === 0 && <p className="muted small">You have not blocked anyone.</p>}
      {blockedUsers.map((u) => (
        <div className="setting-row static" key={u.id}>
          <Avatar user={u} size={38} />
          <span className="setting-text">
            <b>{u.name}</b>
            <small>@{u.username}</small>
          </span>
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => setBlocked(me.uid, u.id, false).catch(() => showToast('Could not unblock.', 'error'))}>
            Unblock
          </button>
        </div>
      ))}

      <h4 className="group-title">Account</h4>
      <button type="button" className="setting-row" onClick={onSignOut}>
        <LogOut size={20} />
        <span className="setting-text">
          <b>Sign out</b>
        </span>
      </button>
      <button type="button" className="setting-row danger-text" onClick={() => setDeleting((v) => !v)}>
        <Trash2 size={20} />
        <span className="setting-text">
          <b>Delete account</b>
          <small>Permanently removes your profile. Chats stay with the other person.</small>
        </span>
      </button>

      {deleting && (
        <div className="danger-zone">
          {error && <div className="form-error">{error}</div>}
          {!isGoogle && (
            <input className="input" type="password" placeholder="Confirm your password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />
          )}
          <button type="button" className="btn btn-danger btn-block" onClick={confirmDelete} disabled={busy || (!isGoogle && !password)}>
            {busy ? <Spinner size={18} /> : 'Permanently delete my account'}
          </button>
        </div>
      )}
    </Sheet>
  );
}
