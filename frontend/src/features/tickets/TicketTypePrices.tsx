import { Pencil, Plus, Trash2 } from 'lucide-react';
import { SortHeader, useTableSort } from '../../components/tableSort';
import { useToast } from '../../components/ToastProvider';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { supabase } from '../../lib/supabase';
import { crc, pricing, isNonAdmission, type PricedTicketType } from './ticketPricing';

const categories: Record<string, { label: string; help: string; example: string }> = {
  admission: { label: 'Entrada al evento', help: 'Permite ingresar al evento. Se genera un QR por entrada.', example: 'Ej. General — preventa' },
  accreditation: { label: 'Acceso gratuito', help: 'Para cortesías, staff o prensa. Permite ingresar sin registrar un cobro.', example: 'Ej. Staff' },
  merch: { label: 'Productos (merch)', help: 'Para productos como camisetas. Registra la venta y no incluye acceso al evento.', example: 'Ej. Camiseta Santos Rock' },
  parking: { label: 'Parqueo', help: 'Registra el cobro del parqueo. El comprobante se entrega en físico.', example: 'Ej. Parqueo de automóvil' },
};
function draftFor(type: PricedTicketType | null) {
  return { name: type?.name || '', category: type?.category || 'admission', price: type?.price_crc == null ? '' : String(type.price_crc), transport: String(type?.transport_price_crc || 0), includeTransport: Number(type?.transport_price_crc || 0) > 0, capacity: type?.capacity == null ? '' : String(type.capacity), zone: type?.access_zone || 'general' };
}
export function TicketTypePrices({ eventId, types, disabled, onChanged, onPendingChange }: {
  eventId: string; types: PricedTicketType[]; disabled: boolean; onChanged: () => void; onPendingChange: (pending: boolean) => void;
}) {
  const notify = useToast(); const id = useId();
  const [editing, setEditing] = useState<PricedTicketType | null>(null);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(draftFor(null));
  const physical = draft.category === 'merch' || draft.category === 'parking';
  const free = draft.category === 'accreditation';
  const [removing, setRemoving] = useState<PricedTicketType | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [nameInvalid, setNameInvalid] = useState(false);
  const formHeading = useRef<HTMLHeadingElement>(null);
  const deleteHeading = useRef<HTMLHeadingElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  useEffect(() => { if (nameInvalid) nameInput.current?.focus(); }, [nameInvalid]);
  const dirty = open && JSON.stringify(draft) !== JSON.stringify(draftFor(editing));
  const typeSort = useTableSort(types, { name: t => t.name, price: t => pricing(t).known ? pricing(t).admission : null, transport: t => pricing(t).known ? pricing(t).transport : null, total: t => pricing(t).known ? pricing(t).total : null });
  useEffect(() => { onPendingChange(busy || !!removing); return () => onPendingChange(false); }, [busy, removing, onPendingChange]);
  useEffect(() => { const warn = (event: BeforeUnloadEvent) => event.preventDefault(); if (dirty || busy) window.addEventListener('beforeunload', warn); return () => window.removeEventListener('beforeunload', warn); }, [dirty, busy]);
  useEffect(() => { if (open) { formHeading.current?.focus(); formHeading.current?.scrollIntoView({ block: 'nearest' }); } }, [open, editing?.id]);
  useEffect(() => { if (removing) { deleteHeading.current?.focus(); deleteHeading.current?.scrollIntoView({ block: 'center' }); } }, [removing]);
  function edit(type: PricedTicketType | null) { setEditing(type); setDraft(draftFor(type)); setError(''); setNameInvalid(false); setOpen(true); }
  function cancel() { setOpen(false); setEditing(null); setDraft(draftFor(null)); setError(''); setNameInvalid(false); }
  function changeCategory(category: string) { setDraft(current => ({ ...current, category, price: category === 'accreditation' ? '0' : current.category === 'accreditation' ? '' : current.price, transport: '0', includeTransport: false, capacity: ['merch','parking'].includes(category) ? '' : current.capacity, zone: ['merch','parking'].includes(category) ? 'physical' : current.zone === 'physical' ? 'general' : current.zone })); }
  function failure(code?: string) {
    return code === '23505' ? 'Ya existe un tipo con ese nombre. Use uno diferente.' : code === '42501' ? 'Su cuenta no tiene permiso para modificar los tipos.' : code === '22023' ? 'Revise el precio y los campos del tipo seleccionado.' : code === '23514' ? 'El evento está cerrado o el cambio afecta registros existentes. Para otro concepto, cree un tipo nuevo.' : 'No se pudo confirmar el cambio. Actualice el listado antes de reintentar.';
  }
  async function remove() {
    if (!supabase || busy || disabled || !removing) return;
    setBusy(true); setError('');
    try {
      const { data, error } = await supabase.rpc('delete_ticket_type', { p_event_id: eventId, p_type_id: removing.id, p_type_name: removing.name });
      if (error) { setError(error.code === '23503' ? 'No se puede eliminar: ya tiene entradas, ventas o importaciones registradas. El historial se conserva aunque estén anuladas.' : error.code === '22023' ? 'El nombre cambió. Actualice el listado antes de eliminarlo.' : failure(error.code)); return; }
      if (data !== removing.id) { setError('No se pudo confirmar la eliminación. Actualice el listado antes de reintentar.'); return; }
      if (editing?.id === removing.id) cancel();
      setRemoving(null); notify('Tipo eliminado.'); onChanged();
    } catch { setError('No se pudo confirmar la eliminación. Actualice el listado antes de reintentar.'); }
    finally { setBusy(false); }
  }
  async function defaults() {
    if (!supabase || busy || disabled || dirty) return;
    setBusy(true); setError('');
    try {
      const { data, error } = await supabase.rpc('configure_event_ticket_prices', { p_event_id: eventId });
      if (error) { setError(failure(error.code)); return; }
      notify(data ? `${data} tipos agregados.` : 'Los tipos sugeridos ya están disponibles.', data ? 'success' : 'info'); onChanged();
    } catch { setError(failure()); }
    finally { setBusy(false); }
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!supabase || busy || disabled) return;
    setBusy(true); setError(''); setNameInvalid(false);
    try {
      const { data, error } = await supabase.rpc('save_ticket_type_prices', {
        p_event_id: eventId, p_type_id: editing?.id || null, p_name: draft.name.trim(),
        p_price_crc: free ? 0 : Number(draft.price), p_transport_price_crc: physical || free || !draft.includeTransport ? 0 : Number(draft.transport),
        p_category: draft.category, p_capacity: !physical && draft.capacity ? Number(draft.capacity) : null,
        p_access_zone: physical ? 'physical' : draft.zone.trim(),
      });
      if (error) { setError(failure(error.code)); setNameInvalid(error.code === '23505'); return; }
      if (typeof data !== 'string' || !data) { setError('No se pudo confirmar el cambio. Actualice el listado antes de reintentar.'); return; }
      notify(editing ? 'Cambios guardados.' : `Tipo «${draft.name.trim()}» creado.`); cancel(); onChanged();
    } catch { setError(failure()); }
    finally { setBusy(false); }
  }
  return <section aria-label="Tipos y precios">
    <div className="form-heading"><div><h3>Tipos y precios</h3><p className="field-help">Configure lo que se puede emitir o vender en este evento.</p></div>{!open && <div className="scanner-actions"><button className="btn quiet" disabled={busy || disabled || dirty || !!removing} onClick={defaults}>Agregar tipos sugeridos</button><button className="btn primary" disabled={busy || disabled || dirty || !!removing} onClick={() => edit(null)}><Plus size={16}/>Nuevo tipo</button></div>}</div>
    {!types.length && !open && !disabled && <p>No hay tipos configurados.</p>}
    {error && <p id={id + '-error'} className="notice" role="alert">{error}</p>}
    {open && <form className="type-editor" onSubmit={save} aria-labelledby={id + '-heading'}><h3 id={id + '-heading'} ref={formHeading} tabIndex={-1}>{editing ? `Editar ${editing.name}` : 'Crear tipo'}</h3><fieldset disabled={busy || disabled || !!removing}>
      <label>Tipo de registro<select name="category" aria-label="Tipo de registro" value={draft.category} aria-describedby={id + '-category-help'} onChange={e => changeCategory(e.target.value)}>{Object.entries(categories).map(([value, item]) => <option value={value} key={value}>{item.label}</option>)}</select></label><p id={id + '-category-help'} className="field-help">{categories[draft.category]?.help}</p>
      <label>Nombre<input name="name" ref={nameInput} value={draft.name} onChange={e => { setDraft(current => ({ ...current, name: e.target.value })); if (nameInvalid) { setNameInvalid(false); setError(''); } }} placeholder={categories[draft.category]?.example} minLength={2} maxLength={100} required aria-invalid={nameInvalid || undefined} aria-describedby={nameInvalid ? id + '-error' : undefined}/></label>
      <label>{physical ? 'Precio unitario (CRC)' : 'Precio de la entrada (CRC)'}<input name="price" type="number" inputMode="decimal" min={physical ? 0.01 : 0} max={9999999999.99} step="0.01" value={free ? '0' : draft.price} onChange={e => setDraft(current => ({ ...current, price: e.target.value }))} readOnly={free} placeholder="Ej. 10000" required/></label>
      {draft.category === 'admission' && <><label className="choice-check"><input type="checkbox" checked={draft.includeTransport} onChange={e => setDraft(current => ({ ...current, includeTransport: e.target.checked }))}/>Incluye transporte</label>{draft.includeTransport && <><label>Precio del transporte (CRC)<input type="number" name="transport" inputMode="decimal" min={0} max={9999999999.99} step="0.01" value={draft.transport} onChange={e => setDraft(current => ({ ...current, transport: e.target.value }))} aria-describedby={id + '-transport-help'} required/></label><p id={id + '-transport-help'} className="field-help">Se suma al precio de la entrada y se registra por separado en Finanzas.</p></>}</>}
      <p className="type-price-preview">Precio final por unidad: <strong>{crc((free ? 0 : Number(draft.price) || 0) + (draft.includeTransport ? Number(draft.transport) || 0 : 0))}</strong></p>
      {!physical && <details className="type-access-options"><summary>Opciones de acceso</summary><div><label>Cupo (opcional)<input name="capacity" type="number" inputMode="numeric" min={0} max={2147483647} step={1} value={draft.capacity} onChange={e => setDraft(current => ({ ...current, capacity: e.target.value }))} placeholder="Sin límite para este tipo" aria-describedby={id + '-capacity-help'}/></label><p id={id + '-capacity-help'} className="field-help">Limita las entradas disponibles para este tipo.</p><label>Zona de acceso<input name="zone" value={draft.zone} onChange={e => setDraft(current => ({ ...current, zone: e.target.value }))} maxLength={80} required aria-describedby={id + '-zone-help'}/></label><p id={id + '-zone-help'} className="field-help">Use General si no hay áreas separadas en el evento.</p></div></details>}
      {dirty && <p className="field-help">Cambios sin guardar.</p>}
      <div className="scanner-actions"><button className="btn primary">{busy ? 'Guardando…' : editing ? 'Guardar cambios' : 'Crear tipo'}</button><button type="button" className="btn quiet" onClick={cancel} disabled={busy}>Cancelar</button></div>
    </fieldset></form>}
    {removing && <section className="notice" role="alertdialog" aria-modal="false" aria-labelledby={id + '-delete-heading'}><h4 id={id + '-delete-heading'} ref={deleteHeading} tabIndex={-1}>Eliminar {removing.name}</h4><p>Solo se puede eliminar si no tiene entradas ni ventas registradas. Esta acción no se puede deshacer.</p><div className="scanner-actions"><button className="btn quiet danger-button" disabled={busy || disabled} onClick={remove}>{busy ? 'Eliminando…' : 'Confirmar eliminación'}</button><button className="btn quiet" disabled={busy} onClick={() => { setRemoving(null); setError(''); }}>Cancelar</button></div></section>}
    {!!types.length && <div className="ticket-table"><table><thead><tr><SortHeader column="name" sort={typeSort.sort} onSort={typeSort.toggle}>Tipo</SortHeader><SortHeader column="price" sort={typeSort.sort} onSort={typeSort.toggle}>Precio base</SortHeader><SortHeader column="transport" sort={typeSort.sort} onSort={typeSort.toggle}>Transporte</SortHeader><SortHeader column="total" sort={typeSort.sort} onSort={typeSort.toggle}>Total</SortHeader><th>Acciones</th></tr></thead><tbody>{typeSort.rows.map(type => { const price = pricing(type); return <tr key={type.id}><td>{type.name}<small>{categories[type.category || 'admission']?.label}</small></td><td>{price.known ? crc(price.admission) : 'Sin precio'}</td><td>{isNonAdmission(type) ? '—' : price.known ? crc(price.transport) : '—'}</td><td>{price.known ? crc(price.total) : '—'}</td><td><div className="ticket-row-actions"><button className="btn quiet" aria-label={`Editar ${type.name}`} disabled={busy || disabled || dirty || !!removing} onClick={() => edit(type)}><Pencil size={16} aria-hidden="true"/>Editar</button><button className="btn quiet danger-button" aria-label={`Eliminar ${type.name}`} disabled={busy || disabled || dirty || !!removing} onClick={() => { setRemoving(type); setError(''); }}><Trash2 size={16} aria-hidden="true"/>Eliminar</button></div></td></tr>; })}</tbody></table></div>}
  </section>;
}
