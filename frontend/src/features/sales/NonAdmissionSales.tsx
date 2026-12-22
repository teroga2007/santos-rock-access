import { useToast } from '../../components/ToastProvider';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { supabase } from '../../lib/supabase';
import { ListPagination, useDebouncedSearch } from '../../components/ListPagination';
import { crc, type PricedTicketType } from '../tickets/ticketPricing';

type Request = { p_event_id: string; p_type_id: string; p_request_id: string; p_quantity: number; p_payment_method: string; p_expected_price_crc: number; p_payment_confirmed: boolean };
type Sale = { id: string; name: string; kind: string; quantity: number; total_crc: number; payment_method: string; status: string; created_at: string; void_reason?: string };
export function NonAdmissionSales({ eventId, eventStatus, type, disabled, onPendingChange, onChanged, onRefresh }: {
 eventId: string; eventStatus: string; type: PricedTicketType; disabled: boolean; onPendingChange: (pending: boolean) => void; onChanged: () => void; onRefresh: () => void;
}) {
 const notify = useToast();
 const [quantity, setQuantity] = useState(1);
 const [method, setMethod] = useState('cash');
 const [confirmed, setConfirmed] = useState(false);
 const [busy, setBusy] = useState(false);
 const [pending, setPending] = useState<Request | null>(null);
 const [error, setError] = useState('');
 const [lastSale, setLastSale] = useState<Sale | null>(null);
 const [revision, setRevision] = useState(0);
 const [sales, setSales] = useState<Sale[]>([]);
 const [listBusy, setListBusy] = useState(false);
 const [listError, setListError] = useState('');
 const [total, setTotal] = useState<number | null>(null);
 const [totalAll, setTotalAll] = useState(0);
 const [page, setPage] = useState(0);
 const [pageSize, setPageSize] = useState(20);
 const [search, setSearch] = useState('');
 const searchState = useDebouncedSearch(search);
 const [voiding, setVoiding] = useState<Sale | null>(null);
 const [reason, setReason] = useState('');
 const lock = useRef(false);
 const quantityInput = useRef<HTMLInputElement>(null);
 const reasonInput = useRef<HTMLInputElement>(null);
 const historyHeading = useRef<HTMLHeadingElement>(null);
 const focusNext = useRef(false);
 const price = Number(type.price_crc);
 const allowed = eventStatus !== 'closed' && eventStatus !== 'cancelled';
 const protectedState = busy || !!pending || !!voiding;
 useEffect(() => {
  if (!focusNext.current || pending || busy || disabled) return;
  const frame = requestAnimationFrame(() => { if (quantityInput.current && !quantityInput.current.matches(':disabled')) { quantityInput.current.focus(); focusNext.current = false; } });
  return () => cancelAnimationFrame(frame);
 }, [pending, busy, disabled]);
 useEffect(() => { if (voiding) { reasonInput.current?.focus(); reasonInput.current?.scrollIntoView({ block: 'nearest' }); } }, [voiding?.id]);
 useEffect(() => { setConfirmed(false); }, [quantity, method, price]);
 useEffect(() => { onPendingChange(protectedState); return () => onPendingChange(false); }, [protectedState, onPendingChange]);
 useEffect(() => { const warn = (event: BeforeUnloadEvent) => event.preventDefault(); if (protectedState) window.addEventListener('beforeunload', warn); return () => window.removeEventListener('beforeunload', warn); }, [protectedState]);
 useEffect(() => {
  if (!supabase || searchState.pending) return;
  let active = true; setListBusy(true); setListError('');
  Promise.resolve(supabase.rpc('list_event_sales', { p_event_id: eventId, p_query: searchState.query, p_limit: pageSize, p_offset: page * pageSize })).then(({ data, error }) => {
   if (!active) return;
   if (error || !Array.isArray(data?.items) || !Number.isSafeInteger(data?.total)) { setListError('No se pudieron consultar las ventas. Actualice para reintentar.'); setTotal(null); setSales([]); setListBusy(false); return; }
   const lastPage = Math.max(0, Math.ceil(data.total / pageSize) - 1);
   if (page > lastPage) { setPage(lastPage); return; }
   setSales(data.items); setTotal(data.total); setTotalAll(data.total_all); setListBusy(false);
  }).catch(() => { if (active) { setListBusy(false); setListError('No se pudieron consultar las ventas.'); setTotal(null); } });
  return () => { active = false; };
 }, [eventId, revision, page, pageSize, searchState.query, searchState.pending]);
 async function send(request: Request) {
  if (!supabase || lock.current) return;
  lock.current = true; setBusy(true); setError('');
  try {
   const { data, error } = await supabase.rpc('record_event_sale', request);
   if (error) {
    const definitive = ['42501','22023','23514','23505','P0001','PGRST202'].includes(error.code);
    setError(error.code === 'P0001' ? 'El precio cambió. Actualice y confirme el pago nuevamente.' : definitive ? 'No se registró la venta. Revise el concepto, el pago y el estado del evento.' : 'No se pudo confirmar la venta. Reintente la misma solicitud antes de cobrar de nuevo.');
    if (definitive) { setPending(null); setConfirmed(false); if (error.code === 'P0001') onRefresh(); }
    return;
   }
   if (data?.id !== request.p_request_id || !Number.isFinite(Number(data.total_crc))) { setError('Respuesta incompleta. Reintente la misma solicitud.'); return; }
   focusNext.current = true; setPending(null); setQuantity(1); setConfirmed(false); setPage(0); setRevision(value => value + 1);
   if (data.status === 'voided') { notify('La venta original ya estaba anulada.', 'info'); setLastSale(null); } else { setLastSale(data); notify('Venta registrada.'); } onChanged();
  } catch { setError('No se pudo confirmar la venta. Reintente la misma solicitud antes de cobrar de nuevo.'); }
  finally { lock.current = false; setBusy(false); }
 }
 function submit(event: FormEvent) {
  event.preventDefault(); if (protectedState || disabled || !allowed || !confirmed) return;
  const request = { p_event_id: eventId, p_type_id: type.id, p_request_id: crypto.randomUUID(), p_quantity: quantity, p_payment_method: method, p_expected_price_crc: price, p_payment_confirmed: confirmed };
  setPending(request); void send(request);
 }
 async function voidSale(event: FormEvent) {
  event.preventDefault(); if (!supabase || !voiding || lock.current) return;
  lock.current = true; setBusy(true); setError('');
  try {
   const { error } = await supabase.rpc('void_event_sale', { p_sale_id: voiding.id, p_reason: reason.trim() });
   if (error) { setError('No se pudo anular el registro. Revise el motivo y sus permisos.'); return; }
   setVoiding(null); setReason(''); setLastSale(current => current?.id === voiding.id ? null : current); notify('Venta anulada. El historial se conserva.'); requestAnimationFrame(() => historyHeading.current?.focus()); setRevision(value => value + 1); onChanged();
  } catch { setError('No se pudo confirmar la anulación. Actualice las ventas antes de reintentar.'); }
  finally { lock.current = false; setBusy(false); }
 }
 return <section className="non-admission-sales" aria-label="Venta de productos y servicios">
  <h3>Detalle de la venta</h3><p className="field-help">{type.category === 'parking' ? 'El comprobante de parqueo se entrega en físico.' : 'La entrega del producto se maneja en físico. No incluye acceso al evento.'}</p>
  <div aria-live="off">{lastSale && <div className="sale-receipt"><h4>Última venta registrada</h4><p>{lastSale.quantity} × {lastSale.name}</p><strong>{crc(Number(lastSale.total_crc))}</strong><span>{lastSale.payment_method === 'cash' ? 'Efectivo' : 'SINPE'}</span></div>}</div>{error && <p role="alert" className="notice">{error}</p>}
  {!allowed && <p className="notice">Este evento ya no admite ventas nuevas.</p>}
  {pending ? <div className="notice"><p>La venta está pendiente de confirmación. Conserve esta pantalla y no vuelva a cobrar.</p><button className="btn quiet" disabled={busy} onClick={() => send(pending)}>{busy ? 'Confirmando…' : 'Reintentar la misma venta'}</button></div> : <form onSubmit={submit}><fieldset disabled={busy || disabled || !allowed || !!voiding}>
   <label>Cantidad<input ref={quantityInput} type="number" inputMode="numeric" min={1} max={1000} step={1} value={quantity} onChange={e => setQuantity(Number(e.target.value))} required/></label>
   <dl className="price-breakdown"><div><dt>Precio unitario</dt><dd>{crc(price)}</dd></div><div><dt>Total a cobrar</dt><dd>{crc(price * quantity)}</dd></div></dl>
   <label>Medio de pago<select aria-label="Medio de pago" value={method} onChange={e => setMethod(e.target.value)}><option value="cash">Efectivo</option><option value="sinpe">SINPE</option></select></label>
   <label className="saved-check"><input type="checkbox" required checked={confirmed} onChange={e => setConfirmed(e.target.checked)}/> Pago recibido</label>
   <button className="btn primary">{busy ? 'Registrando…' : 'Registrar venta'}</button>
  </fieldset></form>}
  <h3 ref={historyHeading} tabIndex={-1}>Historial de ventas</h3><div className="list-filters"><label>Buscar ventas<input type="search" maxLength={160} value={search} onChange={e => { setSearch(e.target.value); setPage(0); }} placeholder="Concepto, efectivo o SINPE"/></label><button className="btn quiet" disabled={listBusy || busy} onClick={() => setRevision(value => value + 1)}>Actualizar ventas</button></div>
  {listError && <p role="alert" className="notice">{listError}</p>}{(listBusy || searchState.pending) && <p role="status">Consultando ventas…</p>}
  {!!sales.length && <div className="ticket-table"><table aria-label="Ventas de productos y servicios"><thead><tr><th>Concepto</th><th>Cantidad</th><th>Pago</th><th>Total</th><th>Fecha</th><th>Estado</th><th>Acción</th></tr></thead><tbody>{sales.map(sale => <tr key={sale.id}><td>{sale.name}</td><td>{sale.quantity}</td><td>{sale.payment_method === 'cash' ? 'Efectivo' : 'SINPE'}</td><td>{crc(Number(sale.total_crc))}</td><td>{new Intl.DateTimeFormat('es-CR', { timeZone: 'America/Costa_Rica', dateStyle: 'short', timeStyle: 'short' }).format(new Date(sale.created_at))}</td><td>{sale.status === 'voided' ? 'Anulado' : 'Registrado'}</td><td>{sale.status === 'recorded' && <button className="btn quiet" disabled={protectedState || listBusy} aria-label={`Anular venta ${sale.name}`} onClick={() => { setVoiding(sale); setReason(''); }}>Anular venta</button>}</td></tr>)}</tbody></table></div>}
  {!sales.length && !listBusy && !searchState.pending && !listError && <p>No hay ventas con estos criterios.</p>}
  {voiding && <form className="notice" onSubmit={voidSale} aria-label="Anular registro de venta"><h4>Anular {voiding.name}</h4><p>Se excluirá el importe de Finanzas y se conservará el historial. Esta acción no realiza un reembolso.</p><label>Motivo<input ref={reasonInput} required minLength={5} maxLength={300} placeholder="Ej. Registro duplicado" value={reason} onChange={e => setReason(e.target.value)} disabled={busy}/></label><button className="btn quiet danger-button" disabled={busy}>Confirmar anulación</button><button className="btn quiet" type="button" disabled={busy} onClick={() => { setVoiding(null); requestAnimationFrame(() => historyHeading.current?.focus()); }}>Cancelar</button></form>}
  {total !== null && !listError && <ListPagination page={page} pageSize={pageSize} total={total} totalAll={totalAll} noun="ventas" disabled={listBusy || searchState.pending || protectedState} onPageChange={setPage} onPageSizeChange={size => { setPageSize(size); setPage(0); }}/>} 
 </section>;
}
