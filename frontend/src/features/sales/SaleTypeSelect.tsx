import { crc, pricing, isNonAdmission, type PricedTicketType } from '../tickets/ticketPricing';

export function SaleTypeSelect({ types, value, disabled, onChange }: {
  types: PricedTicketType[]; value: string; disabled: boolean; onChange: (id: string) => void;
}) {
  const entries = types.filter(type => !isNonAdmission(type));
  const products = types.filter(isNonAdmission);
  const option = (type: PricedTicketType) => <option key={type.id} value={type.id}>{type.name} · {crc(pricing(type).total)}</option>;
  return <label>Qué va a vender<select aria-label="Qué va a vender" value={value} disabled={disabled} required onChange={event => onChange(event.target.value)}><option value="" disabled>Seleccione una opción</option>{!!entries.length && <optgroup label="Entradas al evento">{entries.map(option)}</optgroup>}{!!products.length && <optgroup label="Productos y parqueo">{products.map(option)}</optgroup>}</select></label>;
}
