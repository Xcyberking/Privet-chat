import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Bot, Copy, Plus, RefreshCw, Send, ShieldCheck, SquarePen, Trash2, Power, MessageSquare } from 'lucide-react';
import { getFunctions, httpsCallable } from 'firebase/functions';

const functions = getFunctions(undefined, 'us-central1');
const call = (name) => httpsCallable(functions, name);
const emptyForm = {
  name: '', username: '', description: '', welcomeMessage: 'Namaste! Main aapka Privet-chat bot hoon.',
  fallbackMessage: 'Aapka message mil gaya. /help bhejkar commands dekhein.',
  commandsText: '/help|Available commands dekhein',
  autoRepliesText: ''
};

const parseLines = (value) => value.split('\n').map(line => line.trim()).filter(Boolean).map(line => {
  const [key, ...rest] = line.split('|');
  return { key: key.trim().replace(/^\//, '').toLowerCase(), response: rest.join('|').trim() };
}).filter(item => item.key && item.response);

export default function InternalBotsPanel({ setCurrentView, showToast, isAdmin }) {
  const [bots, setBots] = useState([]);
  const [selectedId, setSelectedId] = useState('');
  const [form, setForm] = useState(emptyForm);
  const [messages, setMessages] = useState([]);
  const [messageInput, setMessageInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [editing, setEditing] = useState(false);
  const [tokenNotice, setTokenNotice] = useState('');
  const [historyError, setHistoryError] = useState('');
  const showToastRef = useRef(showToast);

  useEffect(() => { showToastRef.current = showToast; }, [showToast]);

  const selectedBot = useMemo(() => bots.find(bot => bot.id === selectedId) || null, [bots, selectedId]);
  const canManageSelected = Boolean(selectedBot && (selectedBot.canManage || isAdmin));

  const refreshBots = async (keepSelection = true) => {
    setLoading(true);
    try {
      const result = await call('listInternalBots')({});
      const list = result.data?.bots || [];
      setBots(list);
      if (keepSelection && selectedId && list.some(bot => bot.id === selectedId)) return;
      setSelectedId(list[0]?.id || '');
    } catch (error) {
      showToast(error?.message || 'Bots load nahi ho sake. Cloud Functions deploy karein.', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let active = true;
    setLoading(true);
    call('listInternalBots')({})
      .then(result => {
        if (!active) return;
        const list = result.data?.bots || [];
        setBots(list);
        setSelectedId(list[0]?.id || '');
      })
      .catch(error => { if (active) showToastRef.current?.(error?.message || 'Bots load nahi ho sake. Cloud Functions deploy karein.', 'error'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!selectedId || !selectedBot) {
      setMessages([]);
      return;
    }
    setForm({
      name: selectedBot.name || '',
      username: selectedBot.username || '',
      description: selectedBot.description || '',
      welcomeMessage: selectedBot.welcomeMessage || '',
      fallbackMessage: selectedBot.fallbackMessage || '',
      commandsText: (selectedBot.commands || []).map(item => `/${item.command}|${item.response}`).join('\n'),
      autoRepliesText: (selectedBot.autoReplies || []).map(item => `${item.keyword}|${item.response}`).join('\n')
    });
    setEditing(false);
    let active = true;
    setHistoryError('');
    const loadHistory = () => call('getInternalBotHistory')({ botId: selectedBot.id })
      .then(result => { if (active) { setMessages(result.data?.messages || []); setHistoryError(''); } })
      .catch(error => { if (active) setHistoryError(error?.message || 'Bot messages load nahi ho rahe. Functions deployment aur Firestore check karein.'); });
    loadHistory();
    const timer = window.setInterval(loadHistory, 2500);
    return () => { active = false; window.clearInterval(timer); };
  }, [selectedId, selectedBot]);

  const createBot = async (event) => {
    event.preventDefault();
    setLoading(true);
    try {
      const result = await call('createInternalBot')({
        name: form.name, username: form.username, description: form.description,
        welcomeMessage: form.welcomeMessage, fallbackMessage: form.fallbackMessage,
        commands: parseLines(form.commandsText).map(item => ({ command: item.key, response: item.response })),
        autoReplies: parseLines(form.autoRepliesText).map(item => ({ keyword: item.key, response: item.response }))
      });
      const bot = result.data?.bot;
      if (bot?.token) setTokenNotice(`New bot token (shown once): ${bot.token}`);
      showToast('Bot create ho gaya!', 'success');
      await refreshBots(false);
      if (bot?.id) setSelectedId(bot.id);
    } catch (error) {
      showToast(error?.message || 'Bot create nahi hua.', 'error');
    } finally { setLoading(false); }
  };

  const saveBot = async () => {
    if (!selectedBot) return;
    setLoading(true);
    try {
      await call('updateInternalBot')({
        botId: selectedBot.id, name: form.name, username: form.username,
        description: form.description, welcomeMessage: form.welcomeMessage,
        fallbackMessage: form.fallbackMessage,
        commands: parseLines(form.commandsText).map(item => ({ command: item.key, response: item.response })),
        autoReplies: parseLines(form.autoRepliesText).map(item => ({ keyword: item.key, response: item.response }))
      });
      showToast('Bot update ho gaya.', 'success');
      setEditing(false);
      await refreshBots();
    } catch (error) { showToast(error?.message || 'Bot update nahi hua.', 'error'); }
    finally { setLoading(false); }
  };

  const toggleBot = async () => {
    if (!selectedBot) return;
    setLoading(true);
    try {
      await call('setInternalBotStatus')({ botId: selectedBot.id, active: !selectedBot.isActive });
      await refreshBots();
      showToast(selectedBot.isActive ? 'Bot stop ho gaya.' : 'Bot start ho gaya.', 'success');
    } catch (error) { showToast(error?.message || 'Bot status update nahi hua.', 'error'); }
    finally { setLoading(false); }
  };

  const deleteBot = async () => {
    if (!selectedBot || !window.confirm(`@${selectedBot.username} ko permanently delete karna hai?`)) return;
    setLoading(true);
    try {
      await call('deleteInternalBot')({ botId: selectedBot.id });
      setMessages([]);
      setTokenNotice('');
      setSelectedId('');
      await refreshBots(false);
      showToast('Bot delete ho gaya.', 'success');
    } catch (error) { showToast(error?.message || 'Bot delete nahi hua.', 'error'); }
    finally { setLoading(false); }
  };

  const regenerateToken = async () => {
    if (!selectedBot || !window.confirm('Purana token invalid ho jayega. Naya token banayein?')) return;
    setLoading(true);
    try {
      const result = await call('regenerateInternalBotToken')({ botId: selectedBot.id });
      setTokenNotice(`New bot token (shown once): ${result.data?.token || ''}`);
      showToast('Naya token generate ho gaya.', 'success');
    } catch (error) { showToast(error?.message || 'Token generate nahi hua.', 'error'); }
    finally { setLoading(false); }
  };

  const sendMessage = async (event) => {
    event.preventDefault();
    const text = messageInput.trim();
    if (!text || !selectedBot || sending) return;
    setSending(true);
    setMessageInput('');
    try {
      const result = await call('sendInternalBotMessage')({ botId: selectedBot.id, text });
      setMessages(result.data?.messages || []);
      await refreshBots();
    } catch (error) {
      setMessageInput(text);
      showToast(error?.message || 'Message send nahi hua.', 'error');
    } finally { setSending(false); }
  };

  const update = (key, value) => setForm(old => ({ ...old, [key]: value }));
  const apiBase = `https://us-central1-${import.meta.env.VITE_FIREBASE_PROJECT_ID}.cloudfunctions.net/internalBotApi/v1`;
  const apiToken = tokenNotice.split(': ').slice(1).join(': ');

  return (
    <div className="min-h-screen bg-slate-50 max-w-3xl mx-auto">
      <header className="sticky top-0 z-20 bg-blue-700 text-white p-4 flex items-center gap-3 shadow">
        <button onClick={() => setCurrentView('home')} aria-label="Back" className="p-2 rounded-full hover:bg-white/15"><ArrowLeft /></button>
        <div className="flex-1 min-w-0">
          <h1 className="text-xl font-bold flex items-center gap-2"><Bot size={22}/>{isAdmin ? 'BotFather' : 'My Bots'}</h1>
          <p className="text-xs text-blue-100">{isAdmin ? 'Owner control • internal bot platform' : 'Privet-chat ke andar chalne wale bots'}</p>
        </div>
        {isAdmin && <ShieldCheck size={23}/>}
        <button onClick={() => refreshBots()} title="Refresh" className="p-2 rounded-full hover:bg-white/15"><RefreshCw size={19}/></button>
      </header>

      <main className="p-4 space-y-4">
        {isAdmin && (
          <section className="grid grid-cols-2 gap-3">
            <div className="bg-white rounded-2xl p-4 shadow-sm"><p className="text-xs text-slate-500">Total bots</p><p className="text-2xl font-black text-slate-900">{bots.length}</p></div>
            <div className="bg-white rounded-2xl p-4 shadow-sm"><p className="text-xs text-slate-500">Running bots</p><p className="text-2xl font-black text-emerald-600">{bots.filter(bot => bot.isActive).length}</p></div>
          </section>
        )}

        <section className="bg-white rounded-2xl p-4 shadow-sm space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-bold text-slate-900 flex items-center gap-2"><Bot size={18}/>Available bots</h2>
            <button onClick={() => { setSelectedId(''); setForm(emptyForm); setEditing(true); setMessages([]); setTokenNotice(''); }} className="min-h-10 px-3 rounded-xl bg-blue-600 text-white text-sm font-bold flex items-center gap-1"><Plus size={16}/> Create bot</button>
          </div>
          {loading && bots.length === 0 ? <p className="text-sm text-slate-500">Loading bots…</p> : null}
          <div className="flex gap-2 overflow-x-auto pb-1">
            {bots.map(bot => (
              <button key={bot.id} onClick={() => { setSelectedId(bot.id); setEditing(false); setTokenNotice(''); }} className={`shrink-0 rounded-xl border px-3 py-2 text-left min-w-32 ${selectedId === bot.id ? 'border-blue-500 bg-blue-50' : 'border-slate-200 bg-white'}`}>
                <span className="block font-bold text-sm truncate">{bot.name}</span>
                <span className="block text-xs text-slate-500 truncate">@{bot.username}</span>
                <span className={`text-[10px] font-bold ${bot.isActive ? 'text-emerald-600' : 'text-slate-400'}`}>{bot.isActive ? '● Running' : '○ Stopped'}</span>
              </button>
            ))}
            {!loading && bots.length === 0 && <p className="text-sm text-slate-500 py-2">Abhi koi bot nahi hai. Pehla bot create karein.</p>}
          </div>
        </section>

        {(editing || selectedBot) && (
          <section className="bg-white rounded-2xl p-4 shadow-sm space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-bold text-slate-900">{selectedBot ? (editing ? 'Edit bot' : selectedBot.name) : 'Create new bot'}</h2>
              {selectedBot && !editing && canManageSelected && <button onClick={() => setEditing(true)} className="p-2 rounded-lg bg-blue-50 text-blue-700"><SquarePen size={18}/></button>}
            </div>
            {selectedBot && !editing && <div className="grid grid-cols-2 gap-2"><div className="rounded-xl bg-blue-50 p-3"><p className="text-xs text-slate-500">Messages</p><p className="text-lg font-black text-blue-700">{selectedBot.messageCount || 0}</p></div><div className="rounded-xl bg-emerald-50 p-3"><p className="text-xs text-slate-500">Starts</p><p className="text-lg font-black text-emerald-700">{selectedBot.startCount || 0}</p></div></div>}
            <form onSubmit={selectedBot ? (e => { e.preventDefault(); saveBot(); }) : createBot} className="space-y-3">
              <label className="block text-sm font-semibold text-slate-700">Bot name<input required maxLength={32} value={form.name} onChange={e=>update('name',e.target.value)} disabled={selectedBot && !editing} placeholder="Example: Help Desk" className="mt-1 w-full p-3 rounded-xl border"/></label>
              <label className="block text-sm font-semibold text-slate-700">Unique username<input required maxLength={24} value={form.username} onChange={e=>update('username',e.target.value)} disabled={selectedBot && !editing} placeholder="helpdesk_bot" className="mt-1 w-full p-3 rounded-xl border"/></label>
              <label className="block text-sm font-semibold text-slate-700">Description<textarea maxLength={160} rows={2} value={form.description} onChange={e=>update('description',e.target.value)} disabled={selectedBot && !editing} className="mt-1 w-full p-3 rounded-xl border"/></label>
              <label className="block text-sm font-semibold text-slate-700">Welcome message<textarea maxLength={1000} rows={3} value={form.welcomeMessage} onChange={e=>update('welcomeMessage',e.target.value)} disabled={selectedBot && !editing} className="mt-1 w-full p-3 rounded-xl border"/></label>
              <label className="block text-sm font-semibold text-slate-700">Fallback reply<textarea maxLength={1000} rows={2} value={form.fallbackMessage} onChange={e=>update('fallbackMessage',e.target.value)} disabled={selectedBot && !editing} className="mt-1 w-full p-3 rounded-xl border"/></label>
              <label className="block text-sm font-semibold text-slate-700">Commands <span className="font-normal text-slate-400">(one per line: /command|reply)</span><textarea rows={4} value={form.commandsText} onChange={e=>update('commandsText',e.target.value)} disabled={selectedBot && !editing} className="mt-1 w-full p-3 rounded-xl border font-mono text-sm" placeholder="/help|Show help"/></label>
              <label className="block text-sm font-semibold text-slate-700">Auto replies <span className="font-normal text-slate-400">(keyword|reply)</span><textarea rows={3} value={form.autoRepliesText} onChange={e=>update('autoRepliesText',e.target.value)} disabled={selectedBot && !editing} className="mt-1 w-full p-3 rounded-xl border font-mono text-sm" placeholder="hello|Hello!"/></label>
              {(!selectedBot || editing) && <button disabled={loading} type="submit" className="w-full min-h-11 rounded-xl bg-blue-600 text-white font-bold disabled:opacity-50">{loading ? 'Saving…' : selectedBot ? 'Save changes' : 'Create bot'}</button>}
            </form>
            {selectedBot && !editing && canManageSelected && (
              <div className="flex flex-wrap gap-2 pt-1">
                <button disabled={loading} onClick={toggleBot} className="min-h-10 px-3 rounded-xl bg-emerald-50 text-emerald-700 text-sm font-bold flex items-center gap-1"><Power size={16}/>{selectedBot.isActive ? 'Stop bot' : 'Start bot'}</button>
                <button disabled={loading} onClick={regenerateToken} className="min-h-10 px-3 rounded-xl bg-blue-50 text-blue-700 text-sm font-bold">Regenerate token</button>
                <button disabled={loading} onClick={deleteBot} className="min-h-10 px-3 rounded-xl bg-red-50 text-red-700 text-sm font-bold flex items-center gap-1"><Trash2 size={16}/>Delete</button>
              </div>
            )}
            {tokenNotice && <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 text-xs text-amber-900 space-y-2">
              <p className="font-bold">Keep this token private. It is shown only once.</p>
              <p className="break-all font-mono">{apiToken}</p>
              <button onClick={()=>navigator.clipboard?.writeText(apiToken)} className="inline-flex items-center gap-1 underline"><Copy size={13}/>Copy token</button>
              <div className="border-t border-amber-200 pt-2 space-y-1">
                <p className="font-bold">External Bot API</p>
                <p className="break-all font-mono">{apiBase}</p>
                <p>Use HTTPS POST + JSON and header: <code>Authorization: Bearer YOUR_BOT_TOKEN</code></p>
                <p>Methods: <code>getMe</code>, <code>getUpdates</code>, <code>sendMessage</code>, <code>sendPhoto</code>, <code>sendDocument</code>, <code>setWebhook</code>, <code>deleteWebhook</code>.</p>
                <p className="text-amber-800">Polling and webhook modes are supported. Never put this token in browser-side public code.</p>
              </div>
            </div>}
          </section>
        )}

        {selectedBot && !editing && (
          <section className="bg-white rounded-2xl p-4 shadow-sm">
            <h2 className="font-bold text-slate-900 flex items-center gap-2 mb-3"><MessageSquare size={18}/>Test this bot inside Privet-chat</h2>
            {historyError && <p role="alert" className="mb-3 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700">{historyError}</p>}
            <div className="h-64 overflow-y-auto rounded-xl bg-slate-50 border p-3 space-y-2">
              {messages.map((message,index) => (
                <div key={message.id || index} className={`flex ${message.sender === 'user' ? 'justify-end' : 'justify-start'}`}>
                  <div className={`max-w-[85%] rounded-2xl px-3 py-2 text-sm whitespace-pre-wrap break-words ${message.sender === 'user' ? 'bg-blue-600 text-white' : 'bg-white border text-slate-800'}`}>
                    {message.type === 'image' && message.mediaUrl && <img src={message.mediaUrl} alt={message.caption || 'Bot image'} className="max-h-56 rounded-lg mb-1" loading="lazy"/>}
                    {message.type === 'document' && message.mediaUrl && <a href={message.mediaUrl} target="_blank" rel="noreferrer" className="underline font-semibold">Open document</a>}
                    {message.text && <div>{message.text}</div>}
                  </div>
                </div>
              ))}
              {messages.length === 0 && <p className="text-center text-xs text-slate-400 py-8">/start bhejkar bot test karein.</p>}
            </div>
            <form onSubmit={sendMessage} className="flex gap-2 mt-3">
              <input value={messageInput} onChange={e=>setMessageInput(e.target.value)} maxLength={2000} placeholder="Message ya /command…" className="min-w-0 flex-1 rounded-xl border p-3"/>
              <button disabled={sending || !messageInput.trim()} className="min-w-12 rounded-xl bg-blue-600 text-white flex items-center justify-center disabled:opacity-50"><Send size={18}/></button>
            </form>
            {!selectedBot.isActive && <p className="text-xs text-amber-700 mt-2">Bot stopped hai. Sirf owner/admin test kar sakta hai.</p>}
          </section>
        )}
      </main>
    </div>
  );
}
