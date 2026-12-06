import { useMemo, useState } from 'react';
import { ArrowLeft, Search, ShieldCheck, Trash2, UserCheck, UserX, Users } from 'lucide-react';
import { getFunctions, httpsCallable } from 'firebase/functions';

export default function AdminPanel({ currentUser, users = [], setCurrentView, showToast }) {
  const [query, setQuery] = useState('');
  const [busyUid, setBusyUid] = useState('');
  const adminEmail = (import.meta.env.VITE_ADMIN_EMAIL || '').trim().toLowerCase();
  const filteredUsers = useMemo(() => users.filter(user => {
    const haystack = [user.name, user.username, user.email, user.id].join(' ').toLowerCase();
    return haystack.includes(query.trim().toLowerCase());
  }), [users, query]);

  const runAction = async (uid, action, email = '') => {
    if (!uid || uid === currentUser.uid) {
      showToast('Jis account se login hai, use yahin se manage nahi kar sakte. Dusre admin account se login karke manage karein.', 'error');
      return;
    }
    const labels = { disable: 'disable', enable: 'enable', delete: 'permanently delete' };
    const extra = action === 'delete'
      ? ' Is account ka Firebase Auth login, profile, chats aur messages permanently delete honge. Yeh action undo nahi hoga.'
      : '';
    if (!window.confirm(`Kya ${email || 'is account'} ko ${labels[action]} karna hai?${extra}`)) return;

    setBusyUid(uid);
    try {
      const manageUser = httpsCallable(getFunctions(undefined, 'us-central1'), 'manageChatUser');
      const result = await manageUser({ uid, action });
      if (!result?.data?.success) throw new Error('Firebase ne action confirm nahi kiya.');
      showToast(action === 'delete' ? 'Account, chats aur Firebase Auth user permanently delete ho gaya.' : `Account ${action} ho gaya.`, 'success');
    } catch (error) {
      console.error('Admin user action failed:', error);
      const code = error?.code ? ` (${error.code})` : '';
      showToast(`${error?.message || 'Action complete nahi hua.'}${code}`, 'error');
    } finally {
      setBusyUid('');
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 max-w-3xl mx-auto">
      <header className="sticky top-0 z-20 bg-blue-700 text-white p-4 flex items-center gap-3 shadow">
        <button onClick={() => setCurrentView('home')} aria-label="Back" className="p-2 rounded-full hover:bg-white/15"><ArrowLeft /></button>
        <div className="flex-1"><h1 className="text-xl font-bold">Admin Panel</h1><p className="text-xs text-blue-100">User management</p></div>
        <ShieldCheck size={26} />
      </header>
      <main className="p-4 space-y-4">
        <section className="bg-white rounded-2xl p-4 shadow-sm flex items-center gap-3">
          <div className="rounded-xl bg-blue-50 text-blue-700 p-3"><Users size={24}/></div>
          <div><p className="text-sm text-slate-500">Registered users</p><p className="text-2xl font-bold text-slate-900">{users.length}</p></div>
        </section>
        <label className="flex items-center gap-2 bg-white border rounded-xl px-3 py-2">
          <Search size={18} className="text-slate-400"/>
          <input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Name, username, email ya UID search karein" className="w-full border-0 outline-none focus:ring-0"/>
        </label>
        <div className="space-y-3">
          {filteredUsers.map(user => {
            const isPrimaryAdmin = String(user.email || '').trim().toLowerCase() === adminEmail;
            const disabled = Boolean(user.disabled || user.isDisabled);
            const isCurrentAccount = user.id === currentUser.uid;
            return (
              <article key={user.id} className="bg-white border border-slate-100 rounded-2xl p-3 shadow-sm">
                <div className="flex items-center gap-3 min-w-0">
                  <img src={user.profilePic || 'https://www.gravatar.com/avatar/?d=mp'} alt="" className="w-12 h-12 rounded-full object-cover bg-slate-100"/>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-bold text-slate-900 truncate">{user.name || 'Deleted user'}</p>
                      {isPrimaryAdmin && <span className="text-[10px] bg-blue-100 text-blue-700 px-2 py-1 rounded-full font-bold">ADMIN EMAIL</span>}
                      <span className={`text-[10px] px-2 py-1 rounded-full font-semibold ${disabled ? 'bg-red-100 text-red-700' : 'bg-emerald-100 text-emerald-700'}`}>{disabled ? 'Disabled' : 'Enabled'}</span>
                    </div>
                    <p className="text-sm text-slate-500 truncate">{user.email || (user.username ? '@'+user.username : user.id)}</p>
                    <p className="text-[11px] text-slate-400 truncate">UID: {user.id}</p>
                  </div>
                </div>
                {isCurrentAccount ? (
                  <p className="mt-3 text-xs text-slate-400">Current login account — safety ke liye yahan se khud ko disable/delete nahi kar sakte.</p>
                ) : (
                  <div className="grid grid-cols-3 gap-2 mt-3">
                    {disabled ? (
                      <button disabled={busyUid===user.id} onClick={()=>runAction(user.id,'enable',user.email)} className="min-h-11 rounded-lg bg-emerald-50 text-emerald-700 text-xs font-bold flex items-center justify-center gap-1 disabled:opacity-50"><UserCheck size={15}/> Enable</button>
                    ) : (
                      <button disabled={busyUid===user.id} onClick={()=>runAction(user.id,'disable',user.email)} className="min-h-11 rounded-lg bg-amber-50 text-amber-700 text-xs font-bold flex items-center justify-center gap-1 disabled:opacity-50"><UserX size={15}/> Disable</button>
                    )}
                    <button disabled={busyUid===user.id} onClick={()=>runAction(user.id,'delete',user.email)} className="col-span-2 min-h-11 rounded-lg bg-red-50 text-red-700 text-xs font-bold flex items-center justify-center gap-1 disabled:opacity-50"><Trash2 size={15}/> Permanently Delete</button>
                  </div>
                )}
              </article>
            );
          })}
          {filteredUsers.length===0 && <p className="text-center text-slate-500 py-10">Koi user nahi mila.</p>}
        </div>
      </main>
    </div>
  );
}
