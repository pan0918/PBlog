"use client";
import { useState, useEffect, useRef, useCallback } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { motion, AnimatePresence } from 'framer-motion';
import { siteConfig } from '../siteConfig';
import { useTheme } from './ThemeProvider';
import { useMusic } from './MusicProvider';
import PetCat, { type PetMood } from './PetCat';
import { PET_ASK_EVENT, readPetEvents, splitChatText, type PetAction, type PetAskDetail } from '../lib/ai/pet-events';
import { normalizeSitePath } from '../lib/ai/site-paths';

interface ChatMessage { role: 'user' | 'cat'; text: string; }

// Match the server-side limits in app/api/chat/route.ts.
const MAX_MESSAGE_LENGTH = 300;
const MAX_QUOTE_LENGTH = 300;
const QUOTE_PREVIEW_LENGTH = 60;
const IDLE_BUBBLE_EVERY_MS = 25_000;
const IDLE_BUBBLE_FOR_MS = 5_000;
const TITLE_SUFFIX = ` | ${siteConfig.title}`;

interface AskInput {
  /** What appears in the visitor's bubble and in the history sent next time. */
  display: string;
  message: string;
  quote?: { text: string; context: string };
}

function useIsMobile() {
  const [isMobile, setIsMobile] = useState(false);
  useEffect(() => {
    const query = window.matchMedia('(max-width: 767px)');
    const update = () => setIsMobile(query.matches);
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  return isMobile;
}

function CatReply({ text, onNavigate }: { text: string; onNavigate: () => void }) {
  return (
    <>
      {splitChatText(text).map((segment, index) => segment.type === 'link' ? (
        <Link key={index} href={segment.href} onClick={onNavigate} className="font-bold text-indigo-500 dark:text-indigo-300 underline underline-offset-2 decoration-indigo-300/60 hover:text-indigo-600">
          {segment.text}
        </Link>
      ) : (
        <span key={index}>{segment.text}</span>
      ))}
    </>
  );
}

function loadHistory(): ChatMessage[] {
  if (typeof window === 'undefined') return [];
  try {
    const s = sessionStorage.getItem('pet-history');
    if (s) {
      const parsed = JSON.parse(s);
      return Array.isArray(parsed) ? parsed.slice(-50) : [];
    }
  } catch {}
  return [];
}
function saveHistory(m: ChatMessage[]) { try { sessionStorage.setItem('pet-history', JSON.stringify(m.slice(-50))); } catch {} }

const IDLE_PHRASES = [
  "喵~", "肚子饿了喵~", "要小鱼干！", "在写代码吗？",
  "摸鱼中~", "困了zzZ", "无聊喵~", "想出去玩",
  "今天天气不错喵", "主人在忙什么呀",
];

export default function CyberCat() {
  const [isOpen, setIsOpen] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [isTyping, setIsTyping] = useState(false);
  // The typing dots end at the first words; sending stays off until the reply ends.
  const [isStreaming, setIsStreaming] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [idlePhrase, setIdlePhrase] = useState('');
  const [idleBubbleShown, setIdleBubbleShown] = useState(false);
  const [mood, setMood] = useState<PetMood>('idle');
  const [proactiveMsg, setProactiveMsg] = useState<string | null>(null);
  const [isHovered, setIsHovered] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const timeoutRefs = useRef(new Set<ReturnType<typeof setTimeout>>());
  const chatAbortRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);
  // A drag ends with a click on the cat; this keeps it from opening the chat.
  const draggedRef = useRef(false);
  const isMobile = useIsMobile();
  const pathname = usePathname();
  const router = useRouter();
  const { isDark, toggleTheme } = useTheme();
  const music = useMusic();

  // Actions arrive mid-stream, so they read the latest page state through a ref.
  const pageRef = useRef({ pathname, router, isDark, toggleTheme, music, isMobile });
  useEffect(() => {
    pageRef.current = { pathname, router, isDark, toggleTheme, music, isMobile };
  }, [pathname, router, isDark, toggleTheme, music, isMobile]);

  const scheduleTimeout = useCallback((callback: () => void, delay: number) => {
    const timeout = setTimeout(() => {
      timeoutRefs.current.delete(timeout);
      callback();
    }, delay);
    timeoutRefs.current.add(timeout);
    return timeout;
  }, []);

  useEffect(() => {
    const timeouts = timeoutRefs.current;
    return () => {
      mountedRef.current = false;
      chatAbortRef.current?.abort();
      timeouts.forEach(clearTimeout);
      timeouts.clear();
    };
  }, []);

  useEffect(() => {
    setMessages(loadHistory());
    setIdlePhrase(IDLE_PHRASES[Math.floor(Math.random() * IDLE_PHRASES.length)]);

    // The idle bubble pops up now and then instead of covering the page all the time.
    const t = setInterval(() => {
      if (document.hidden) return;
      setIdlePhrase(IDLE_PHRASES[Math.floor(Math.random() * IDLE_PHRASES.length)]);
      setIdleBubbleShown(true);
      scheduleTimeout(() => setIdleBubbleShown(false), IDLE_BUBBLE_FOR_MS);
    }, IDLE_BUBBLE_EVERY_MS);
    return () => clearInterval(t);
  }, [scheduleTimeout]);

  useEffect(() => {
    // Only scroll when page is visible
    if (!document.hidden) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [messages, isTyping, status]);

  // Re-scroll when page becomes visible
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (!document.hidden) {
        messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange);
  }, []);

  // Proactive - reduce frequency when page is hidden
  useEffect(() => {
    const proactiveInterval = siteConfig.petConfig.proactiveInterval;

    const t = setInterval(() => {
      if (document.hidden || isOpen) return;
      const msgs = siteConfig.petConfig.proactiveMessages;
      setProactiveMsg(msgs[Math.floor(Math.random() * msgs.length)]);
      setMood('talk');
      scheduleTimeout(() => { setProactiveMsg(null); setMood('idle'); }, 5000);
    }, document.hidden ? proactiveInterval * 3 : proactiveInterval); // 3x slower when hidden

    return () => clearInterval(t);
  }, [isOpen, scheduleTimeout]);

  // Sleep when idle - faster sleep when page is hidden
  useEffect(() => {
    if (isOpen || isHovered || proactiveMsg) { if (mood === 'sleep') setMood('idle'); return; }
    const sleepDelay = document.hidden ? 10000 : 30000; // Sleep faster when hidden
    const t = setTimeout(() => setMood('sleep'), sleepDelay);
    return () => clearTimeout(t);
  }, [isOpen, isHovered, proactiveMsg, mood]);

  // The bottom sheet covers most of the screen, so leave it when the cat sends
  // the visitor somewhere.
  const closeOnMobile = useCallback(() => {
    if (pageRef.current.isMobile) setIsOpen(false);
  }, []);

  const runAction = useCallback((action: PetAction) => {
    const page = pageRef.current;
    if (action.type === 'theme') {
      if ((action.mode === 'dark') !== document.documentElement.classList.contains('dark')) page.toggleTheme();
    } else if (action.type === 'navigate') {
      const path = normalizeSitePath(action.path);
      if (!path) return;
      page.router.push(path);
      closeOnMobile();
    } else if (action.command === 'play_song') {
      const index = page.music.playlist.findIndex((song) => String(song.id) === action.songId);
      if (index >= 0) page.music.playSong(index);
    } else if (action.command === 'play') {
      if (!page.music.isPlaying) page.music.togglePlay();
    } else if (action.command === 'pause') {
      if (page.music.isPlaying) page.music.togglePlay();
    } else if (action.command === 'next') {
      page.music.nextSong();
    } else {
      page.music.prevSong();
    }
  }, [closeOnMobile]);

  const ask = useCallback(async ({ display, message, quote }: AskInput) => {
    const newMsgs = [...messages, { role: 'user' as const, text: display }];
    setMessages(newMsgs);
    saveHistory(newMsgs);
    setIsTyping(true);
    setIsStreaming(true);
    setStatus(null);
    setMood('think');

    const page = pageRef.current;
    const title = document.title.endsWith(TITLE_SUFFIX) ? document.title.slice(0, -TITLE_SUFFIX.length) : '';
    const song = page.music.currentSong;
    const historyForApi = newMsgs.slice(-10, -1).map(m => ({ role: m.role === 'cat' ? 'assistant' : 'user', content: m.text }));
    chatAbortRef.current?.abort();
    const controller = new AbortController();
    chatAbortRef.current = controller;

    let replyText = '';
    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message,
          quote,
          history: historyForApi,
          context: {
            path: page.pathname,
            title,
            theme: page.isDark ? 'dark' : 'light',
            music: song ? { title: song.title, artist: song.artist, playing: page.music.isPlaying } : null,
          },
        }),
      });
      if (res.headers.get('content-type')?.includes('application/json')) {
        // Local replies (resting, rate limited, errors) arrive as JSON.
        const data = await res.json();
        replyText = typeof data.reply === 'string' ? data.reply : '';
      } else if (res.body) {
        for await (const event of readPetEvents(res.body)) {
          if (!mountedRef.current) return;
          if (event.type === 'status') {
            setStatus(event.text);
            setMood('think');
          } else if (event.type === 'action') {
            runAction(event.action);
          } else {
            replyText += event.text;
            // The first words replace the typing dots and any status line.
            setIsTyping(false);
            setStatus(null);
            setMood('talk');
            setMessages([...newMsgs, { role: 'cat', text: replyText.trim() }]);
          }
        }
      }
      if (controller.signal.aborted || !mountedRef.current) return;
      const updated = [...newMsgs, { role: 'cat' as const, text: replyText.trim() || '喵？听不懂...' }];
      setMessages(updated);
      saveHistory(updated);
      setMood('happy');
      scheduleTimeout(() => setMood('idle'), 2000);
    } catch {
      if (controller.signal.aborted || !mountedRef.current) return;
      // Keep the part of the reply that already arrived.
      setMessages([...newMsgs, { role: 'cat' as const, text: replyText.trim() || '网络出问题了喵~' }]);
      setMood('idle');
    } finally {
      if (chatAbortRef.current === controller) {
        chatAbortRef.current = null;
      }
      if (!controller.signal.aborted && mountedRef.current) {
        setIsTyping(false);
        setIsStreaming(false);
        setStatus(null);
      }
    }
  }, [messages, runAction, scheduleTimeout]);

  const sendMessage = useCallback(() => {
    const text = input.trim();
    if (!text || isStreaming) return;
    setInput('');
    void ask({ display: text, message: text });
  }, [ask, input, isStreaming]);

  // A quote picked with the "问煤球" button in an article.
  const askRef = useRef(ask);
  useEffect(() => { askRef.current = ask; }, [ask]);
  useEffect(() => {
    const onAsk = (event: Event) => {
      const detail = (event as CustomEvent<PetAskDetail>).detail;
      const quote = detail?.quote?.trim().slice(0, MAX_QUOTE_LENGTH);
      if (!quote) return;
      const preview = quote.length > QUOTE_PREVIEW_LENGTH ? `${quote.slice(0, QUOTE_PREVIEW_LENGTH)}…` : quote;
      setIsOpen(true);
      setProactiveMsg(null);
      void askRef.current({
        display: `「${preview}」这段是什么意思？`,
        message: '',
        quote: { text: quote, context: detail.context ?? '' },
      });
    };
    window.addEventListener(PET_ASK_EVENT, onAsk);
    return () => window.removeEventListener(PET_ASK_EVENT, onAsk);
  }, []);

  const suggestions = [
    ...(pathname.startsWith('/posts/') ? ['这篇文章讲了什么？'] : []),
    '推荐一篇文章',
    '放首歌吧',
    isDark ? '换成浅色模式' : '换成深色模式',
  ];

  // FloatingPlayer shows on every page but the homepage. The cat then sits on
  // top of the player instead of covering its buttons.
  const playerVisible = pathname !== '/' && Boolean(music.currentSong);
  const busy = isTyping || Boolean(status);
  const statusLine = status ?? (isTyping ? '正在输入…' : '在线');
  const showIdleBubble = !isOpen && !proactiveMsg && mood !== 'sleep' && Boolean(idlePhrase) && (isHovered || idleBubbleShown);
  const catAvatar = (
    <div className="w-7 h-7 rounded-full bg-amber-100 dark:bg-stone-800 ring-1 ring-amber-200/70 dark:ring-white/10 overflow-hidden flex-shrink-0">
      <PetCat mood="idle" face still className="w-full h-full" />
    </div>
  );

  return (
    <>
      {/* Pet */}
      <motion.div
        drag
        dragMomentum={false}
        dragConstraints={{ left: -300, right: -10, top: -500, bottom: -10 }}
        onDragStart={() => { draggedRef.current = true; setMood('happy'); }}
        onDragEnd={() => { scheduleTimeout(() => setMood('idle'), 1000); }}
        onMouseEnter={() => setIsHovered(true)}
        onMouseLeave={() => setIsHovered(false)}
        className={`pet-perch fixed z-[56] hidden md:block cursor-grab active:cursor-grabbing ${playerVisible ? 'bottom-[114px] right-9' : 'bottom-4 right-4'}`}
      >
        <div className="relative">
          <button
            type="button"
            aria-label={isOpen ? `收起和${siteConfig.petConfig.name}的聊天` : `和${siteConfig.petConfig.name}聊天`}
            onPointerDown={() => { draggedRef.current = false; }}
            onClick={() => {
              if (draggedRef.current) return;
              setIsOpen(!isOpen);
              setProactiveMsg(null);
              setMood(isOpen ? 'idle' : 'happy');
              if (!isOpen) scheduleTimeout(() => setMood((current) => current === 'happy' ? 'idle' : current), 1400);
            }}
            className="block w-16 h-16 rounded-2xl cursor-[inherit] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-500"
          >
            <PetCat mood={mood} gaze className="w-full h-full" />
          </button>

          {/* Idle bubble */}
          <AnimatePresence>
            {showIdleBubble && (
              <motion.div
                initial={{ opacity: 0, y: 4, scale: 0.9 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 4, scale: 0.9 }}
                className="absolute -top-8 right-1 whitespace-nowrap px-2.5 py-1 rounded-xl rounded-br-sm bg-white/95 dark:bg-stone-800/95 text-[11px] font-bold text-stone-600 dark:text-stone-300 shadow-md ring-1 ring-stone-200/70 dark:ring-white/10 pointer-events-none"
              >
                {idlePhrase}
              </motion.div>
            )}
          </AnimatePresence>

          {/* Proactive bubble */}
          <AnimatePresence>
            {proactiveMsg && !isOpen && (
              <motion.button
                type="button"
                initial={{ opacity: 0, y: 4, scale: 0.9 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 4, scale: 0.9 }}
                onClick={() => { setIsOpen(true); setProactiveMsg(null); }}
                className="absolute -top-8 right-1 whitespace-nowrap px-2.5 py-1 rounded-xl rounded-br-sm bg-amber-500 hover:bg-amber-600 text-white text-[11px] font-bold shadow-md shadow-amber-500/30 transition-colors"
              >
                {proactiveMsg}
              </motion.button>
            )}
          </AnimatePresence>
        </div>
      </motion.div>

      {/* Phones: a small cat button opens the chat as a bottom sheet. It sits
          above the article comments button, which takes the bottom-right corner. */}
      {!isOpen && (
        <button
          type="button"
          onClick={() => setIsOpen(true)}
          aria-label={`和${siteConfig.petConfig.name}聊天`}
          className="md:hidden fixed bottom-[calc(env(safe-area-inset-bottom)+5rem)] right-4 z-[55] w-12 h-12 rounded-2xl overflow-hidden bg-[#fffaf4] dark:bg-stone-800 ring-1 ring-amber-200/80 dark:ring-white/10 shadow-lg shadow-stone-900/15 active:scale-95 transition-transform"
        >
          <PetCat mood="idle" face className="w-full h-full" />
        </button>
      )}

      {/* Chat window */}
      <AnimatePresence>
        {isOpen && isMobile && (
          <motion.div
            key="backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setIsOpen(false)}
            className="md:hidden fixed inset-0 z-[66] bg-stone-900/40"
          />
        )}
        {isOpen && (
          <motion.div
            key="panel"
            role="dialog"
            aria-label={`和${siteConfig.petConfig.name}聊天`}
            initial={isMobile ? { y: '100%' } : { opacity: 0, y: 16, scale: 0.96 }}
            animate={isMobile ? { y: 0 } : { opacity: 1, y: 0, scale: 1 }}
            exit={isMobile ? { y: '100%' } : { opacity: 0, y: 16, scale: 0.96 }}
            transition={isMobile ? { type: 'tween', duration: 0.25, ease: 'easeOut' } : { type: 'spring', stiffness: 320, damping: 26 }}
            // A solid surface instead of backdrop blur: blur re-renders whatever scrolls behind it.
            className={`fixed z-[67] inset-x-0 bottom-0 h-[72dvh] rounded-t-3xl md:z-[57] md:inset-x-auto md:right-4 md:w-[22rem] md:h-[28rem] md:rounded-3xl md:origin-bottom-right ${playerVisible ? 'md:bottom-[186px] md:max-h-[calc(100dvh-16.5rem)]' : 'md:bottom-24 md:max-h-[calc(100dvh-11rem)]'} bg-[#fffaf4] dark:bg-stone-900 shadow-2xl shadow-stone-900/20 ring-1 ring-stone-900/5 dark:ring-white/10 flex flex-col overflow-hidden`}
          >
            <div className="md:hidden flex justify-center pt-2 shrink-0" aria-hidden="true">
              <div className="w-10 h-1 rounded-full bg-stone-300 dark:bg-stone-600" />
            </div>
            {/* Header */}
            <div className="px-4 py-3 flex items-center justify-between shrink-0 bg-gradient-to-r from-amber-100/80 via-orange-50/50 to-transparent dark:from-amber-500/10 dark:via-transparent border-b border-stone-200/60 dark:border-white/5">
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-2xl overflow-hidden bg-white/85 dark:bg-stone-800 ring-1 ring-amber-200/70 dark:ring-white/10 shadow-sm">
                  <PetCat mood={mood === 'sleep' ? 'idle' : mood} face className="w-full h-full" />
                </div>
                <div>
                  <span className="text-sm font-bold text-stone-800 dark:text-stone-100 block leading-tight">{siteConfig.petConfig.name}</span>
                  <span className="mt-0.5 flex items-center gap-1.5 text-[11px] text-stone-500 dark:text-stone-400" aria-live="polite">
                    <span className={`w-1.5 h-1.5 rounded-full ${busy ? 'bg-amber-400 animate-pulse' : 'bg-emerald-400'}`} />
                    {statusLine}
                  </span>
                </div>
              </div>
              <div className="flex items-center gap-0.5">
                <button onClick={() => { setMessages([]); saveHistory([]); }} className="p-2 rounded-xl text-stone-400 hover:text-stone-600 dark:hover:text-stone-200 hover:bg-stone-900/5 dark:hover:bg-white/5 transition-colors" title="清空聊天" aria-label="清空聊天">
                  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" /></svg>
                </button>
                <button onClick={() => setIsOpen(false)} className="p-2 rounded-xl text-stone-400 hover:text-stone-600 dark:hover:text-stone-200 hover:bg-stone-900/5 dark:hover:bg-white/5 transition-colors" aria-label="关闭">
                  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto overscroll-contain px-4 py-4 space-y-3">
              {/* Welcome */}
              <div className="flex gap-2">
                {catAvatar}
                <div className="px-3 py-2 rounded-2xl rounded-tl-md bg-white dark:bg-stone-800 ring-1 ring-stone-200/70 dark:ring-white/5 shadow-sm text-sm text-stone-700 dark:text-stone-200 max-w-[85%] leading-relaxed">
                  你好呀~ 我是{siteConfig.petConfig.name}，能帮你找文章、讲文章、放歌、换深色模式。看文章时选中一段字，也可以问我喵~
                </div>
              </div>
              {messages.length === 0 && !isStreaming && (
                <div className="flex flex-wrap gap-1.5 pl-9">
                  {suggestions.map((text) => (
                    <button
                      key={text}
                      type="button"
                      onClick={() => void ask({ display: text, message: text })}
                      className="px-2.5 py-1 rounded-full text-xs font-medium bg-white dark:bg-stone-800 ring-1 ring-amber-200 dark:ring-amber-400/20 text-amber-700 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-500/10 transition-colors"
                    >
                      {text}
                    </button>
                  ))}
                </div>
              )}
              {messages.map((msg, i) => (
                <motion.div
                  key={i}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  className={`flex gap-2 ${msg.role === 'user' ? 'justify-end' : ''}`}
                >
                  {msg.role === 'cat' && catAvatar}
                  <div className={`px-3 py-2 rounded-2xl text-sm max-w-[85%] leading-relaxed whitespace-pre-wrap break-words ${msg.role === 'user' ? 'bg-gradient-to-br from-indigo-500 to-violet-500 text-white rounded-tr-md shadow-sm shadow-indigo-500/20' : 'bg-white dark:bg-stone-800 text-stone-700 dark:text-stone-200 rounded-tl-md ring-1 ring-stone-200/70 dark:ring-white/5 shadow-sm'}`}>
                    {msg.role === 'cat' ? <CatReply text={msg.text} onNavigate={closeOnMobile} /> : msg.text}
                  </div>
                </motion.div>
              ))}
              {isTyping && (
                <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="flex gap-2">
                  {catAvatar}
                  <div className="px-3.5 rounded-2xl rounded-tl-md bg-white dark:bg-stone-800 ring-1 ring-stone-200/70 dark:ring-white/5 shadow-sm flex items-center gap-1.5 h-9">
                    <span className="w-1.5 h-1.5 bg-amber-400/80 rounded-full animate-bounce" style={{ animationDelay: '0ms' }} />
                    <span className="w-1.5 h-1.5 bg-amber-400/80 rounded-full animate-bounce" style={{ animationDelay: '150ms' }} />
                    <span className="w-1.5 h-1.5 bg-amber-400/80 rounded-full animate-bounce" style={{ animationDelay: '300ms' }} />
                  </div>
                </motion.div>
              )}
              {status && (
                <div className="pl-9">
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber-100/70 dark:bg-amber-500/10 text-xs text-amber-700 dark:text-amber-300">
                    <span aria-hidden="true">🐾</span>
                    {status}
                  </span>
                </div>
              )}
              <div ref={messagesEndRef} />
            </div>
            <div className="px-3 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] shrink-0 border-t border-stone-200/60 dark:border-white/5">
              <div className="flex items-center gap-2 pl-3.5 pr-1.5 py-1.5 rounded-2xl bg-white dark:bg-stone-800 ring-1 ring-stone-200 dark:ring-white/10 focus-within:ring-2 focus-within:ring-amber-400/60 transition-shadow">
                <input
                  type="text"
                  value={input}
                  maxLength={MAX_MESSAGE_LENGTH}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && !e.nativeEvent.isComposing && sendMessage()}
                  placeholder={`和${siteConfig.petConfig.name}说点什么...`}
                  className="flex-1 min-w-0 bg-transparent outline-none text-base md:text-sm text-stone-800 dark:text-stone-100 placeholder:text-stone-400"
                />
                <button
                  type="button"
                  onClick={sendMessage}
                  disabled={!input.trim() || isStreaming}
                  aria-label="发送"
                  className="w-8 h-8 shrink-0 rounded-xl bg-indigo-500 text-white flex items-center justify-center hover:bg-indigo-600 active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed disabled:active:scale-100 transition"
                >
                  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.2} d="M5 12h13M12 5l7 7-7 7" /></svg>
                </button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
