import { useState } from 'react';
import {
  createUserWithEmailAndPassword,
  deleteUser,
  GoogleAuthProvider,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signInWithRedirect,
} from 'firebase/auth';
import { deleteDoc, doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { Camera, Eye, EyeOff, Lock, Mail, MessageCircle } from 'lucide-react';
import { auth, db } from '../firebase';
import { DEFAULT_BIO, findUserByUsername, isUsernameTaken } from '../services';
import { friendlyAuthError, processAvatar } from '../utils';
import { Spinner } from '../components/ui';

const USERNAME_RE = /^[a-zA-Z0-9_.]{3,20}$/;

export default function AuthScreen() {
  const [mode, setMode] = useState('login'); // login | register | forgot
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [avatar, setAvatar] = useState(null);
  const [form, setForm] = useState({
    name: '',
    username: '',
    email: '',
    dob: '',
    gender: 'Other',
    password: '',
    confirmPassword: '',
  });

  const onChange = (e) => setForm((f) => ({ ...f, [e.target.name]: e.target.value }));

  const switchMode = (next) => {
    setMode(next);
    setError('');
    setInfo('');
  };

  const pickAvatar = async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      setAvatar(await processAvatar(file));
    } catch (err) {
      setError(err.message);
    }
  };

  const login = async () => {
    let email = form.email.trim();
    if (!email) throw new Error('Enter your email or username.');
    if (!form.password) throw new Error('Enter your password.');
    if (!email.includes('@')) {
      let found = null;
      try {
        found = await findUserByUsername(email);
      } catch (err) {
        if (err.code === 'permission-denied') {
          throw new Error('Sign-in by username is unavailable right now. Please use your email address.');
        }
        throw err;
      }
      if (!found || !found.email) throw new Error('No account found for that username.');
      email = found.email;
    }
    await signInWithEmailAndPassword(auth, email, form.password);
  };

  const register = async () => {
    const name = form.name.trim();
    const username = form.username.trim();
    const email = form.email.trim();
    if (!name) throw new Error('Please enter your full name.');
    if (!USERNAME_RE.test(username)) {
      throw new Error('Username must be 3–20 characters: letters, numbers, dot or underscore.');
    }
    if (form.password.length < 6) throw new Error('Password must be at least 6 characters.');
    if (form.password !== form.confirmPassword) throw new Error('Passwords do not match.');

    const cred = await createUserWithEmailAndPassword(auth, email, form.password);
    const uid = cred.user.uid;
    try {
      if (await isUsernameTaken(username, uid)) {
        const taken = new Error('That username is already taken. Please try another one.');
        taken.code = 'app/username-taken';
        throw taken;
      }
      await setDoc(doc(db, 'users', uid), {
        id: uid,
        name,
        username,
        usernameLower: username.toLowerCase(),
        email,
        dob: form.dob,
        gender: form.gender,
        profilePic: avatar || '',
        bio: DEFAULT_BIO,
        isOnline: true,
        lastSeen: serverTimestamp(),
        typingTo: null,
        blocked: [],
        pinnedChats: [],
        authProvider: 'password',
        createdAt: serverTimestamp(),
      });
    } catch (err) {
      // Roll back so we never leave an account without a profile.
      await deleteDoc(doc(db, 'users', uid)).catch(() => {});
      await deleteUser(cred.user).catch(() => {});
      throw err;
    }
  };

  const reset = async () => {
    const email = form.email.trim();
    if (!email.includes('@')) throw new Error('Enter the email address of your account.');
    await sendPasswordResetEmail(auth, email);
    setInfo('If an account exists for this email, a reset link has been sent. Check your inbox and spam folder.');
  };

  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    setError('');
    setInfo('');
    setBusy(true);
    try {
      if (mode === 'login') await login();
      else if (mode === 'register') await register();
      else await reset();
    } catch (err) {
      setError(friendlyAuthError(err));
    } finally {
      setBusy(false);
    }
  };

  const google = async () => {
    if (busy) return;
    setError('');
    setBusy(true);
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    try {
      await signInWithPopup(auth, provider);
    } catch (err) {
      if (err.code === 'auth/popup-blocked') {
        try {
          await signInWithRedirect(auth, provider);
          return;
        } catch (redirectErr) {
          setError(friendlyAuthError(redirectErr));
        }
      } else if (err.code !== 'auth/popup-closed-by-user' && err.code !== 'auth/cancelled-popup-request') {
        setError(friendlyAuthError(err));
      }
    } finally {
      setBusy(false);
    }
  };

  const isRegister = mode === 'register';
  const title = { login: 'Welcome back', register: 'Create your account', forgot: 'Reset your password' }[mode];
  const submitLabel = { login: 'Sign in', register: 'Create account', forgot: 'Send reset link' }[mode];

  return (
    <div className="auth-page">
      <section className="auth-hero" aria-hidden="true">
        <div className="brand">
          <span className="brand-mark">
            <MessageCircle size={26} />
          </span>
          <span className="brand-name">As Like</span>
        </div>
        <h1>Conversations that feel instant.</h1>
        <ul>
          <li>Real-time messaging with read receipts</li>
          <li>Reply, react, edit and unsend messages</li>
          <li>Share photos, set chat wallpapers</li>
          <li>Light &amp; dark themes with custom colours</li>
        </ul>
      </section>

      <main className="auth-card">
        <div className="brand brand-compact">
          <span className="brand-mark">
            <MessageCircle size={22} />
          </span>
          <span className="brand-name">As Like</span>
        </div>
        <h2>{title}</h2>
        <p className="auth-sub">
          {mode === 'forgot'
            ? 'Enter your email and we will send you a link to choose a new password.'
            : isRegister
              ? 'Join in a minute — it is free.'
              : 'Sign in to continue to your chats.'}
        </p>

        {error && (
          <div className="form-error" role="alert">
            {error}
          </div>
        )}
        {info && <div className="form-info">{info}</div>}

        {mode !== 'forgot' && (
          <>
            <button type="button" className="btn btn-outline google-btn" onClick={google} disabled={busy}>
              <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
                <path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.5 5.4 2.6 13.2l7.9 6.1C12.4 13.6 17.7 9.5 24 9.5z" />
                <path fill="#4285F4" d="M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.7c-.6 3-2.3 5.5-4.8 7.2l7.6 5.9c4.4-4.1 7-10.1 7-17.6z" />
                <path fill="#FBBC05" d="M10.5 28.7a14.5 14.5 0 0 1 0-9.4l-7.9-6.1a24 24 0 0 0 0 21.6l7.9-6.1z" />
                <path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.6-5.9c-2.1 1.4-4.9 2.3-8.3 2.3-6.3 0-11.6-4.1-13.5-9.8l-7.9 6.1C6.5 42.6 14.6 48 24 48z" />
              </svg>
              Continue with Google
            </button>
            <div className="divider">
              <span>or</span>
            </div>
          </>
        )}

        <form onSubmit={submit} className="auth-form" noValidate>
          {isRegister && (
            <>
              <label className="avatar-picker">
                <span className="avatar-picker-circle">
                  {avatar ? <img src={avatar} alt="Your profile" /> : <Camera size={22} />}
                </span>
                <span>{avatar ? 'Change photo' : 'Add profile photo (optional)'}</span>
                <input type="file" accept="image/*" hidden onChange={pickAvatar} />
              </label>
              <input className="input" name="name" placeholder="Full name" value={form.name} onChange={onChange} autoComplete="name" maxLength={40} />
              <input className="input" name="username" placeholder="Username" value={form.username} onChange={onChange} autoComplete="username" maxLength={20} autoCapitalize="none" />
              <div className="row-2">
                <input className="input" type="date" name="dob" value={form.dob} onChange={onChange} aria-label="Date of birth" />
                <select className="input" name="gender" value={form.gender} onChange={onChange} aria-label="Gender">
                  <option value="Male">Male</option>
                  <option value="Female">Female</option>
                  <option value="Other">Other</option>
                </select>
              </div>
            </>
          )}

          <div className="input-wrap">
            <Mail size={18} className="input-icon" />
            <input
              className="input with-icon"
              type={mode === 'login' ? 'text' : 'email'}
              name="email"
              placeholder={mode === 'login' ? 'Email or username' : 'Email address'}
              value={form.email}
              onChange={onChange}
              autoComplete={mode === 'login' ? 'username' : 'email'}
              autoCapitalize="none"
            />
          </div>

          {mode !== 'forgot' && (
            <div className="input-wrap">
              <Lock size={18} className="input-icon" />
              <input
                className="input with-icon"
                type={showPw ? 'text' : 'password'}
                name="password"
                placeholder="Password"
                value={form.password}
                onChange={onChange}
                autoComplete={isRegister ? 'new-password' : 'current-password'}
              />
              <button type="button" className="pw-toggle" onClick={() => setShowPw((v) => !v)} aria-label={showPw ? 'Hide password' : 'Show password'}>
                {showPw ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>
          )}

          {isRegister && (
            <input className="input" type={showPw ? 'text' : 'password'} name="confirmPassword" placeholder="Confirm password" value={form.confirmPassword} onChange={onChange} autoComplete="new-password" />
          )}

          {mode === 'login' && (
            <div className="auth-row">
              <button type="button" className="link-btn" onClick={() => switchMode('forgot')}>
                Forgot password?
              </button>
            </div>
          )}

          <button type="submit" className="btn btn-primary btn-block" disabled={busy}>
            {busy ? <Spinner size={18} /> : submitLabel}
          </button>
        </form>

        <p className="auth-switch">
          {mode === 'login' && (
            <>
              New here?{' '}
              <button type="button" className="link-btn" onClick={() => switchMode('register')}>
                Create an account
              </button>
            </>
          )}
          {mode === 'register' && (
            <>
              Already have an account?{' '}
              <button type="button" className="link-btn" onClick={() => switchMode('login')}>
                Sign in
              </button>
            </>
          )}
          {mode === 'forgot' && (
            <button type="button" className="link-btn" onClick={() => switchMode('login')}>
              ← Back to sign in
            </button>
          )}
        </p>
      </main>
    </div>
  );
}
