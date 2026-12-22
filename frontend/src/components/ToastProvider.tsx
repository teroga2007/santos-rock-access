import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { CheckCircle2, Info, X } from 'lucide-react';

type Tone = 'success' | 'info';
type Notice = { id: number; message: string; tone: Tone };
type Notify = (message: string, tone?: Tone) => void;
const ToastContext = createContext<Notify | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [notices, setNotices] = useState<Notice[]>([]);
  const nextId = useRef(0);
  const notify = useCallback<Notify>((message, tone = 'success') => {
    const notice = { id: ++nextId.current, message, tone };
    setNotices(current => [...current.filter(item => item.message !== message), notice].slice(-3));
  }, []);
  const dismiss = useCallback((id: number) => setNotices(current => current.filter(notice => notice.id !== id)), []);
  return <ToastContext.Provider value={notify}>{children}<aside className="app-toasts" role="status" aria-live="polite" aria-relevant="additions text" aria-atomic="false" aria-label="Notificaciones">{notices.map(notice => <Toast key={notice.id} notice={notice} onDismiss={dismiss}/>)}</aside></ToastContext.Provider>;
}
function Toast({ notice, onDismiss }: { notice: Notice; onDismiss: (id: number) => void }) {
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    if (hovered || focused) return;
    const timer = setTimeout(() => onDismiss(notice.id), 8000);
    return () => clearTimeout(timer);
  }, [notice.id, hovered, focused, onDismiss]);
  return <div className={`app-toast app-toast-${notice.tone}`} onMouseEnter={() => setHovered(true)} onMouseLeave={() => setHovered(false)} onFocusCapture={() => setFocused(true)} onBlurCapture={event => { if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false); }}>
    {notice.tone === 'success' ? <CheckCircle2 size={20} aria-hidden="true"/> : <Info size={20} aria-hidden="true"/>}<p>{notice.message}</p><button type="button" aria-label="Cerrar notificación" onClick={() => onDismiss(notice.id)}><X size={18}/></button>
  </div>;
}
export function useToast() {
  const notify = useContext(ToastContext);
  if (!notify) throw new Error('ToastProvider is required');
  return notify;
}
