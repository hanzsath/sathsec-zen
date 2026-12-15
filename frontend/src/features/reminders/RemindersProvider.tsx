import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { BookOpen, CalendarDays, Check, Droplets, MoonStar, X } from 'lucide-react';
import { useAuth } from '../../auth/auth-context';
import { ApiError } from '../../services/api';
import { reminderApi, type ReminderItem, type ReminderPreferences } from './reminders-api';
import './reminders.css';

type ContextValue = { items: ReminderItem[]; inboxError: boolean; dismiss: (id: string) => Promise<void>; reload: () => Promise<void> };
const Context = createContext<ContextValue | null>(null);
// The provider and hook intentionally share their private context in this feature module.
// eslint-disable-next-line react-refresh/only-export-components
export function useReminders() { const value = useContext(Context); if (!value) throw new Error('useReminders must be inside RemindersProvider.'); return value; }
const iconFor = (type: string) => type === 'TASK_DEADLINE' ? Check : type === 'UPCOMING_ACTIVITY' ? CalendarDays : type === 'WATER_REMINDER' ? Droplets : type === 'BEDTIME_REMINDER' ? MoonStar : BookOpen;
const moduleFor = (type: string): keyof ReminderPreferences['modules'] | null => type === 'TASK_DEADLINE' ? 'tasks' : type === 'UPCOMING_ACTIVITY' ? 'timetable' : type === 'WATER_REMINDER' ? 'water' : type === 'BEDTIME_REMINDER' ? 'sleep' : null;

export function RemindersProvider({ children }: { children: ReactNode }) {
  const { account, state } = useAuth();
  const [items, setItems] = useState<ReminderItem[]>([]);
  const [toasts, setToasts] = useState<Array<Pick<ReminderItem, 'id' | 'type' | 'title' | 'body' | 'href'>>>([]);
  const [preferences, setPreferences] = useState<ReminderPreferences | null>(null);
  const [inboxError, setInboxError] = useState(false);
  const busy = useRef(false);
  const lastEvaluation = useRef(0);
  const authIdentity = useRef<string | null>(null);
  authIdentity.current = state === 'authenticated' ? account?.id ?? null : null;

  const reload = useCallback(async () => {
    if (state !== 'authenticated' || !account) return;
    const identity = account.id;
    try {
      const result = await reminderApi.list();
      if (authIdentity.current === identity) { setItems(result.items); setInboxError(false); }
    } catch { if (authIdentity.current === identity) setInboxError(true); }
  }, [account, state]);

  const evaluate = useCallback(async (force = false) => {
    if (state !== 'authenticated' || !account || document.visibilityState === 'hidden' || !navigator.onLine || busy.current) return;
    if (!force && Date.now() - lastEvaluation.current < 30_000) return;
    busy.current = true; lastEvaluation.current = Date.now();
    const identity = account.id;
    try {
      const result = await reminderApi.evaluate();
      if (authIdentity.current !== identity) return;
      if (result.created.length) setToasts((current) => [...current, ...result.created.filter((item) => !current.some((existing) => existing.id === item.id))].slice(-3));
      await reload();
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) setItems([]);
    } finally { busy.current = false; }
  }, [account, reload, state]);

  useEffect(() => {
    let active = true;
    setItems([]); setToasts([]); setPreferences(null); setInboxError(false);
    if (state !== 'authenticated' || !account) return;
    void reminderApi.preferences().then(({ preferences: value }) => { if (active) { setPreferences(value); if (Object.values(value.modules).some(Boolean)) void evaluate(true); else void reload(); } }).catch(() => undefined);
    return () => { active = false; };
  }, [account, evaluate, reload, state]);

  useEffect(() => {
    const refresh = () => { void reminderApi.preferences().then(({ preferences: value }) => { setPreferences(value); setToasts((current) => current.filter((item) => { const module = moduleFor(item.type); return module !== null && value.modules[module]; })); if (Object.values(value.modules).some(Boolean)) void evaluate(true); }).catch(() => undefined); };
    window.addEventListener('zen:reminders-preferences-updated', refresh);
    return () => window.removeEventListener('zen:reminders-preferences-updated', refresh);
  }, [evaluate]);

  useEffect(() => {
    if (state !== 'authenticated' || !account || !preferences || !Object.values(preferences.modules).some(Boolean)) return;
    let poll: number | undefined;
    const stop = () => { if (poll !== undefined) window.clearTimeout(poll); poll = undefined; };
    const schedule = () => {
      stop();
      if (document.visibilityState !== 'visible' || !navigator.onLine) return;
      poll = window.setTimeout(() => { void evaluate(); schedule(); }, 60_000);
    };
    const visible = () => { if (document.visibilityState === 'visible') { void evaluate(); schedule(); } else stop(); };
    const online = () => { void evaluate(); schedule(); };
    const offline = () => stop();
    schedule();
    document.addEventListener('visibilitychange', visible); window.addEventListener('online', online); window.addEventListener('offline', offline);
    return () => { stop(); document.removeEventListener('visibilitychange', visible); window.removeEventListener('online', online); window.removeEventListener('offline', offline); };
  }, [account, evaluate, preferences, state]);

  useEffect(() => { if (!toasts.length) return; const timer = window.setTimeout(() => setToasts((current) => current.slice(1)), 8_000); return () => window.clearTimeout(timer); }, [toasts]);
  const dismiss = useCallback(async (id: string) => { try { await reminderApi.dismiss(id); setItems((current) => current.map((item) => item.id === id ? { ...item, active: false, dismissedAt: new Date().toISOString() } : item)); setToasts((current) => current.filter((item) => item.id !== id)); } catch { /* The persisted list remains authoritative on the next refresh. */ } }, []);

  const visibleItems = state === 'authenticated' && account ? items : [];
  const visibleToasts = state === 'authenticated' && account ? toasts : [];
  return <Context.Provider value={{ items: visibleItems, inboxError: state === 'authenticated' && !!account && inboxError, dismiss, reload }}>
    {children}
    <div className="reminder-toasts" aria-live="polite" aria-label="Reminders">
      {visibleToasts.map((item) => { const Icon = iconFor(item.type); return <article className="reminder-toast" key={item.id}>
        <Icon size={18} aria-hidden="true" /><div className="reminder-toast__copy"><strong>{item.title}</strong><p>{item.body}</p><a href={item.href}>{item.type === 'WATER_REMINDER' ? 'Open Water Tracker' : item.type === 'BEDTIME_REMINDER' ? 'Open Sleep Tracker' : item.type === 'UPCOMING_ACTIVITY' ? 'Open Timetable' : 'Open Tasks'}</a></div>
        <button type="button" aria-label="Dismiss reminder" onClick={() => void dismiss(item.id)}><X size={16} /></button>
      </article>; })}
    </div>
  </Context.Provider>;
}
