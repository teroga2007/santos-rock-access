import { test, expect, type Page } from '@playwright/test';

const eventId = '11111111-1111-4111-8111-111111111111';
const userId = '22222222-2222-4222-8222-222222222222';
const organizationId = '33333333-3333-4333-8333-333333333333';
const ticketId = '44444444-4444-4444-8444-444444444444';
const event = { id: eventId, organization_id: organizationId, name: 'Encuentro Santos Rock', venue: 'Los Santos', starts_at: '2027-01-16T22:00:00Z', ends_at: null, timezone: 'America/Costa_Rica', status: 'live' };

async function fixture(page: Page, role: string, options: { failPermissions?: boolean; uncertainIssue?: boolean; priced?: boolean; financeError?: boolean; emptyFinance?: boolean; deleteError?: boolean; door?: boolean; uncertainDoor?: boolean; staleDoor?: boolean; typeInUse?: boolean; manyTickets?: boolean; listCount?: number; listError?: boolean; physical?: boolean; uncertainSale?: boolean; mailEnabled?: boolean; mailUnavailable?: boolean; mailFailureOnce?: boolean; mailStatus?: string; mailGate?: Promise<void> } = {}) {
  const writes: string[] = [];
  const redeemed = new Set<string>();
  let deleted = false;
  let doorCalls = 0;
  let doorPrice = 16000;
  let physicalCalls = 0;
  const physicalSales = new Map<string, Record<string, unknown>>();
  let typeDeleted = false;
  let mailPosts = 0;
  const ticketRecipients = new Map<string, string>();
  await page.route('https://**.supabase.co/**', async route => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    const respond = (data: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) });
    if (path.endsWith('/profiles')) return respond(url.searchParams.get('user_id') ? { display_name: 'equipo' } : [{ user_id: userId, display_name: 'equipo' }]);
    if (path.endsWith('/events')) return respond(url.searchParams.get('id') ? deleted ? null : event : deleted ? [] : [event]);
    if (path.endsWith('/rpc/issue_ticket_purchases')) {
      const body = route.request().postDataJSON();
      if (body.p_source === 'door') {
        doorCalls++; writes.push('door');
        if (options.uncertainDoor && doorCalls === 1) return respond({ code: '08006' }, 503);
        if (options.staleDoor && doorCalls === 1) { doorPrice = 17000; return respond({ code: 'P0001' }, 400); }
      } else if (!body.p_import) {
        writes.push('issue');
        if (options.uncertainIssue) return respond({ code: '08006' }, 503);
      }
      const tickets = body.p_rows.flatMap((row: { quantity: number }, buyer: number) => Array.from({ length: row.quantity }, (_, index) => ({ row: 0, buyer_row: buyer + 1, quantity_index: index + 1, ticket_id: '44444444-4444-4444-8444-' + String(buyer * 100 + index + 1).padStart(12, '0') })));
      tickets.forEach((ticket: { row: number; buyer_row: number; ticket_id: string }, index: number) => { ticket.row = index + 1; ticketRecipients.set(ticket.ticket_id, body.p_rows[ticket.buyer_row - 1].email); });
      const total = (Number(body.p_expected_price_crc || 0) + Number(body.p_expected_transport_crc || 0)) * tickets.length;
      return respond({ tickets, quantity: tickets.length, total_crc: total, cash_change_crc: body.p_payment_method === 'cash' ? body.p_cash_received_crc - total : null });
    }
    if (path.endsWith('/rpc/delete_test_event')) {
      if (options.deleteError) return respond({ code: '55000' }, 409);
      writes.push('delete'); deleted = true; return respond({ deleted: true });
    }
    if (path.endsWith('/organizations')) return respond(url.searchParams.get('id') ? { name: 'Santos Rock' } : [{ id: organizationId, name: 'Santos Rock' }]);
    if (path.endsWith('/organization_members')) {
      if (options.failPermissions) return respond({ code: '42501', message: 'Forbidden' }, 403);
      return respond([{ user_id: userId, organization_id: organizationId, role: role === 'owner' ? 'owner' : 'member' }]);
    }
    if (path.endsWith('/event_members')) return respond(role === 'owner' ? [] : [{ user_id: userId, role }]);
    if (path.endsWith('/ticket_types') && typeDeleted) return respond([]);
    if (path.endsWith('/ticket_types')) { const access = options.door ? [
      { id: 'door', name: 'Día del evento / puerta', capacity: 999, access_zone: 'general', price_crc: doorPrice, transport_price_crc: 0, category: 'admission' },
      { id: 'bundle', name: 'Fase 1 + transporte', price_crc: 10000, transport_price_crc: 7500, category: 'admission' },
      { id: 'staff', name: 'Staff', price_crc: 0, transport_price_crc: 0, category: 'accreditation' },
    ] : [{ id: 'general', name: options.priced ? 'Fase 1 + transporte' : 'General', capacity: 999, access_zone: 'general', ...(options.priced ? { price_crc: 10000, transport_price_crc: 7500, category: 'admission' } : {}) }]; return respond([...access, ...(options.physical ? [{ id: 'merch', name: 'Camiseta festival', price_crc: 10000, transport_price_crc: 0, category: 'merch', access_zone: 'physical' }, { id: 'parking', name: 'Parqueo', price_crc: 3000, transport_price_crc: 0, category: 'parking', access_zone: 'physical' }] : [])]); }
    if (path.endsWith('/rpc/record_event_sale')) {
      const q = route.request().postDataJSON(); physicalCalls++; writes.push('sale');
      if (options.uncertainSale && physicalCalls === 1) return respond({ code: '08006' }, 503);
      if (!physicalSales.has(q.p_request_id)) physicalSales.set(q.p_request_id, { id: q.p_request_id, name: q.p_type_id === 'parking' ? 'Parqueo' : 'Camiseta festival', kind: q.p_type_id === 'parking' ? 'parking' : 'merch', quantity: q.p_quantity, total_crc: q.p_quantity * q.p_expected_price_crc, payment_method: q.p_payment_method, status: 'recorded', created_at: new Date().toISOString() });
      return respond(physicalSales.get(q.p_request_id));
    }
    if (path.endsWith('/rpc/list_event_sales')) {
      const q = route.request().postDataJSON(); const all = [...physicalSales.values()];
      const filtered = all.filter(sale => !q.p_query || String(sale.name).toLowerCase().includes(q.p_query.toLowerCase()));
      return respond({ items: filtered.slice(q.p_offset, q.p_offset + q.p_limit), total: filtered.length, total_all: all.length });
    }
    if (path.endsWith('/rpc/void_event_sale')) { const q = route.request().postDataJSON(); writes.push('void-sale'); const sale = physicalSales.get(q.p_sale_id); if (sale) sale.status = 'voided'; return respond(null); }
    if (path.endsWith('/rpc/save_ticket_type_prices')) { writes.push('price'); return respond('general'); }
    if (path.endsWith('/rpc/delete_ticket_type')) {
      if (options.typeInUse) return respond({ code: '23503' }, 409);
      writes.push('delete-type'); typeDeleted = true; return respond('general');
    }
    if (path.endsWith('/rpc/configure_event_ticket_prices')) { writes.push('defaults'); return respond(7); }
    if (path.endsWith('/rpc/get_event_finances')) {
      if (options.financeError) return respond({ code: '42501' }, 403);
      const filtered = route.request().postDataJSON()?.p_source === 'sinpe';
      return respond({
        generated_at: '2026-11-03T18:00:00Z', currency: 'CRC',
        totals: { gross_crc: (options.emptyFinance ? 0 : filtered ? 17500 : 31000) + (options.physical ? filtered ? 6000 : 26000 : 0), merch_crc: options.physical && !filtered ? 20000 : 0, parking_crc: options.physical ? 6000 : 0, merch_units: options.physical && !filtered ? 2 : 0, parking_units: options.physical ? 2 : 0, admission_crc: options.emptyFinance ? 0 : filtered ? 10000 : 23500, transport_crc: options.emptyFinance ? 0 : 7500, sold: options.emptyFinance ? 0 : filtered ? 1 : 2, transport_count: options.emptyFinance ? 0 : 1, free: options.emptyFinance ? 0 : 1, without_amount: options.emptyFinance ? 0 : 2, issued: options.emptyFinance ? 0 : 5, admitted: 0, pending: options.emptyFinance ? 0 : 5, voided: 0, voided_paid: 0, unverified: 0, cancelled: 0, refunded: 0 },
        breakdown: [...options.emptyFinance ? [] : [
          { type_id: 'general', type_name: 'Fase 1 + transporte', kind: 'admission', source: 'sinpe', payment_status: 'verified', unit_price_crc: 10000, quantity: 1, gross_crc: 10000 },
          { type_id: 'general', type_name: 'Fase 1 + transporte', kind: 'transport', source: 'sinpe', payment_status: 'verified', unit_price_crc: 7500, quantity: 1, gross_crc: 7500 },
          ...filtered ? [] : [{ type_id: 'phase2', type_name: 'Fase 2', kind: 'admission', source: 'door', payment_status: 'verified', unit_price_crc: 13500, quantity: 1, gross_crc: 13500 }],
        ], ...(options.physical ? [{ type_id: 'merch', type_name: 'Camiseta festival', kind: 'merch', source: 'door', payment_status: 'verified', unit_price_crc: 10000, quantity: 2, gross_crc: 20000 }, { type_id: 'parking', type_name: 'Parqueo', kind: 'parking', source: 'sinpe', payment_status: 'verified', unit_price_crc: 3000, quantity: 2, gross_crc: 6000 }] : [])],
        sources: options.emptyFinance ? [] : [{ source: 'sinpe', sold: 1, admission_crc: 10000, transport_crc: 7500, gross_crc: 17500 }, ...filtered ? [] : [{ source: 'door', sold: 1, admission_crc: 13500, transport_crc: 0, gross_crc: 13500 }]],
        types: [{ id: 'general', name: 'Fase 1 + transporte' }, { id: 'phase2', name: 'Fase 2' }],
      });
    }
    if (path.endsWith('/ticket_email_jobs')) return respond([]);
    if (path.endsWith('/rpc/get_ticket_email_recipient')) return respond('titular@example.com');
    if (path.endsWith('/rpc/manage_ticket_credential')) { writes.push('reissue'); return respond(ticketId); }
    if (path.endsWith('/rpc/get_event_dashboard')) return respond({ generated_at: '2026-11-03T18:00:00Z', event_status: event.status, totals: { total: 10, admitted: 3, pending: 7, voided: 0 }, sources: [], types: [], recent: [] });
    if (path.endsWith('/rpc/search_event_tickets') || path.endsWith('/rpc/search_event_email_deliveries')) {
      if (options.listError) return respond({ code: '08006' }, 503);
      const q = route.request().postDataJSON();
      const mail = path.endsWith('/rpc/search_event_email_deliveries');
      const count = options.listCount ?? (options.manyTickets ? 25 : mail ? 0 : 1);
      const rows = Array.from({ length: count }, (_, i) => mail
        ? { id: String(i), recipient: 'persona' + String(i + 1).padStart(2, '0') + '@example.com', ticket_count: 2, cancelled_count: 0, status: 'pending', attempts: i + 1, created_at: new Date(Date.UTC(2026, 10, 3, 18, i)).toISOString(), last_error: null }
        : { id: count === 1 ? ticketId : '44444444-4444-4444-8444-' + String(i + 1).padStart(12, '0'), full_name: count === 1 ? 'Persona invitada' : 'Persona ' + String(i + 1).padStart(2, '0'), email: 'persona' + String(i + 1).padStart(2, '0') + '@example.com', type_name: 'General', source: 'complimentary', status: 'issued', issued_at: new Date(Date.UTC(2026, 10, 3, 18, i)).toISOString() });
      const normalize = (value: string) => value.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
      const filtered = rows.filter(row => (!q.p_status || row.status === q.p_status) && (!q.p_source || ('source' in row && row.source === q.p_source)) && normalize(q.p_query || '').split(/\s+/).every((word: string) => normalize(Object.values(row).join(' ')).includes(word)));
      filtered.sort((a, b) => (q.p_sort_by === 'attempts' ? Number('attempts' in a ? a.attempts : 0) - Number('attempts' in b ? b.attempts : 0) : String(a[q.p_sort_by as keyof typeof a]).localeCompare(String(b[q.p_sort_by as keyof typeof b]))) * (q.p_ascending ? 1 : -1));
      return respond({ items: filtered.slice(q.p_offset, q.p_offset + q.p_limit), total: filtered.length, total_all: rows.length, ticket_total: mail ? filtered.length * 2 : filtered.length });
    }
    if (path.endsWith('/rpc/issue_priced_ticket')) {
      writes.push('issue');
      return options.uncertainIssue ? respond({ code: '08006' }, 503) : respond(ticketId);
    }
    if (path.endsWith('/rpc/redeem_ticket')) {
      writes.push('redeem'); const result = redeemed.has(route.request().postDataJSON().p_token) ? 'duplicate' : 'accepted'; redeemed.add(route.request().postDataJSON().p_token);
      return respond({ result, type_name: 'General', access_zone: 'general' });
    }
    if (path.endsWith('/auth/v1/user')) return respond({ id: userId, email: 'equipo@example.com', aud: 'authenticated' });
    // Any unexpected request is blocked; these tests never access the real project.
    return respond({ code: 'UNEXPECTED_FIXTURE_REQUEST' }, 400);
  });
  await page.route('**/.netlify/functions/**', async route => {
    if (route.request().method() !== 'POST') return route.fulfill({ status: options.mailUnavailable ? 503 : 200, contentType: 'application/json', body: JSON.stringify({ configured: !options.mailUnavailable, sending_enabled: !!options.mailEnabled, daily_limit: 80 }) });
    mailPosts++; writes.push('mail');
    if (options.mailGate) await options.mailGate;
    if (options.mailFailureOnce && mailPosts === 1) return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'uncertain' }) });
    const body = route.request().postDataJSON();
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ jobs: body.items.map((item: { ticket_id: string }, i: number) => ({ id: 'job-' + i, ticket_id: item.ticket_id, delivery_id: 'delivery-' + (ticketRecipients.get(item.ticket_id) || item.ticket_id), status: options.mailStatus || 'pending' })), sending_enabled: !!options.mailEnabled, daily_limit: 80 }) });
  });
  await page.addInitScript(({ userId }) => {
    const expires = Math.floor(Date.now() / 1000) + 3600;
    const payload = btoa(JSON.stringify({ sub: userId, exp: expires, role: 'authenticated' }));
    localStorage.setItem('sb-ui-check-auth-token', JSON.stringify({ access_token: 'eyJhbGciOiJIUzI1NiJ9.' + payload + '.fixture', refresh_token: 'fixture', token_type: 'bearer', expires_at: expires, expires_in: 3600, user: { id: userId, email: 'equipo@example.com', aud: 'authenticated' } }));
  }, { userId });
  return writes;
}

test('login uses the Santos Rock brand without setup copy', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Iniciar sesión' })).toBeVisible();
  await expect(page.getByAltText('Santos Rock')).toBeVisible();
  await expect(page.getByLabel('Correo electrónico')).toBeVisible();
  await expect(page.locator('body')).not.toContainText('.env.local');
  expect(await page.locator('body').evaluate(el => getComputedStyle(el).fontFamily)).toContain('DM Sans');
  await page.screenshot({ path: 'test-results/access-login.png', fullPage: true, animations: 'disabled' });
});

test('owner sees task navigation and ticket drafts survive section changes', async ({ page }) => {
  await fixture(page, 'owner');
  await page.goto('/events/' + eventId);
  const nav = page.getByRole('navigation', { name: 'Secciones del evento' });
  await expect(nav.getByRole('button')).toHaveText(['Resumen', 'Ingreso', 'Ventas', 'Entradas', 'Finanzas', 'Equipo']);
  await nav.getByRole('button', { name: 'Entradas', exact: true }).click();
  await page.getByRole('button', { name: 'Emitir entradas', exact: true }).click();
  await page.getByLabel('Nombre del comprador').fill('Nombre conservado');
  await nav.getByRole('button', { name: 'Resumen' }).click();
  await nav.getByRole('button', { name: 'Entradas', exact: true }).click();
  await expect(page.getByLabel('Nombre del comprador')).toHaveValue('Nombre conservado');
  await nav.getByRole('button', { name: 'Resumen' }).click();
  await expect(page.getByRole('heading', { name: 'Resumen de accesos' })).toBeVisible();
  expect(await page.locator('.skip-link').evaluate(el => el.matches(':focus'))).toBe(false);
  await page.screenshot({ path: 'test-results/access-desktop.png', fullPage: true, animations: 'disabled' });
});

test('supervisor can consult tickets without issuance or team administration', async ({ page }) => {
  await fixture(page, 'supervisor');
  await page.goto('/events/' + eventId);
  const nav = page.getByRole('navigation', { name: 'Secciones del evento' });
  await expect(nav.getByRole('button')).toHaveText(['Resumen', 'Ingreso', 'Entradas', 'Finanzas']);
  await nav.getByRole('button', { name: 'Entradas', exact: true }).click();
  await expect(page.getByRole('cell', { name: /^Persona invitada/ })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Emitir entradas', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Anular', exact: true })).toHaveCount(0);
});

test('door staff opens the scanner and distinguishes accepted and duplicate', async ({ page }) => {
  const writes = await fixture(page, 'scanner');
  await page.goto('/events/' + eventId);
  const nav = page.getByRole('navigation', { name: 'Secciones del evento' });
  await expect(nav.getByRole('button')).toHaveText(['Resumen', 'Ingreso']);
  await expect(nav.getByRole('button', { name: 'Ingreso' })).toHaveAttribute('aria-current', 'page');
  await page.getByText('Cargar imagen o ingresar código', { exact: true }).click();
  const token = 'sra1_' + 'a'.repeat(43);
  await page.getByLabel('Código de la entrada', { exact: true }).fill(token);
  await page.getByRole('button', { name: 'Registrar ingreso', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Ingreso autorizado' })).toBeVisible();
  await page.getByRole('button', { name: 'Siguiente lectura' }).click();
  await page.getByLabel('Código de la entrada', { exact: true }).fill(token);
  await page.getByRole('button', { name: 'Registrar ingreso', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Entrada ya utilizada' })).toBeVisible();
  expect(writes).toEqual(['redeem', 'redeem']);
});

test('unsaved QR blocks navigation until explicitly saved', async ({ page }) => {
  const writes = await fixture(page, 'owner');
  await page.goto('/events/' + eventId);
  const nav = page.getByRole('navigation', { name: 'Secciones del evento' });
  await nav.getByRole('button', { name: 'Entradas', exact: true }).click();
  await page.getByRole('button', { name: 'Emitir entradas', exact: true }).click();
  await page.getByLabel('Nombre del comprador').fill('Persona invitada');
  await page.getByRole('button', { name: 'Emitir entrada', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Entrada emitida', exact: true })).toBeVisible();
  await expect(nav.getByRole('button', { name: 'Ingreso' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Emitir otra entrada' })).toBeDisabled();
  await page.getByLabel('Confirmo que guardé el QR').check();
  await expect(nav.getByRole('button', { name: 'Ingreso' })).toBeEnabled();
  expect(writes).toEqual(['issue']);
});

test('uncertain issuance preserves the request and blocks leaving', async ({ page }) => {
  await fixture(page, 'owner', { uncertainIssue: true });
  await page.goto('/events/' + eventId);
  const nav = page.getByRole('navigation', { name: 'Secciones del evento' });
  await nav.getByRole('button', { name: 'Entradas', exact: true }).click();
  await page.getByRole('button', { name: 'Emitir entradas', exact: true }).click();
  await page.getByLabel('Nombre del comprador').fill('Persona invitada');
  await page.getByRole('button', { name: 'Emitir entrada', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Reintentar la misma emisión' })).toBeVisible();
  await expect(nav.getByRole('button', { name: 'Resumen' })).toBeDisabled();
  await expect(page.getByRole('heading', { name: 'Entrada emitida', exact: true })).toHaveCount(0);
});

test('permission failure offers retry without exposing tools', async ({ page }) => {
  await fixture(page, 'owner', { failPermissions: true });
  await page.goto('/events/' + eventId);
  await expect(page.getByRole('heading', { name: 'Evento no disponible' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Reintentar', exact: true })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Secciones del evento' })).toHaveCount(0);
});

test('mobile navigation and ticket tools fit the viewport', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await fixture(page, 'owner');
  await page.goto('/events/' + eventId);
  await page.getByRole('navigation', { name: 'Secciones del evento' }).getByRole('button', { name: 'Entradas', exact: true }).click();
  await page.getByRole('button', { name: 'Emitir entradas', exact: true }).click();
  await expect(page.getByLabel('Nombre del comprador')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Listado', exact: true })).toBeEnabled();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await expect(page.getByRole('button', { name: 'Emitir entradas', exact: true })).toHaveAttribute('aria-current', 'page');
  await page.screenshot({ path: 'test-results/access-mobile.png', fullPage: true, animations: 'disabled' });
});

test('leaving the scanner releases the camera stream', async ({ page }) => {
  await fixture(page, 'scanner');
  await page.goto('/events/' + eventId);
  await page.getByRole('button', { name: 'Activar cámara', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Apagar cámara', exact: true })).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Activar cámara', exact: true })).toBeVisible();
  const tracks = await page.locator('video').evaluateHandle(video => (video.srcObject as MediaStream).getTracks());
  await page.getByRole('navigation', { name: 'Secciones del evento' }).getByRole('button', { name: 'Resumen' }).click();
  expect(await tracks.evaluate(list => list.every(track => track.readyState === 'ended'))).toBe(true);
});

test('bundle shows separate amounts and requires confirmed payment', async ({ page }) => {
  const writes = await fixture(page, 'owner', { priced: true });
  await page.goto('/events/' + eventId);
  await page.getByRole('navigation', { name: 'Secciones del evento' }).getByRole('button', { name: 'Entradas', exact: true }).click();
  await page.getByRole('button', { name: 'Emitir entradas', exact: true }).click();
  const breakdown = page.locator('.price-breakdown');
  await expect(breakdown).toContainText('Concierto');
  await expect(breakdown).toContainText('10');
  await expect(breakdown).toContainText('Transporte');
  await expect(breakdown).toContainText('7');
  expect(await breakdown.locator('dd').allTextContents()).toEqual([
    new Intl.NumberFormat('es-CR', { style: 'currency', currency: 'CRC', maximumFractionDigits: 2 }).format(10000),
    new Intl.NumberFormat('es-CR', { style: 'currency', currency: 'CRC', maximumFractionDigits: 2 }).format(7500),
    new Intl.NumberFormat('es-CR', { style: 'currency', currency: 'CRC', maximumFractionDigits: 2 }).format(17500),
  ]);
  await expect(page.getByRole('combobox', { name: 'Origen', exact: true })).toHaveValue('sinpe');
  await expect(page.getByRole('option', { name: 'Cortesía / acreditación' })).toHaveAttribute('disabled', '');
  await page.getByLabel('Nombre del comprador').fill('Compra con transporte');
  await page.getByRole('button', { name: 'Emitir entrada', exact: true }).click();
  expect(writes).toEqual([]);
  await expect(page.getByLabel('Referencia de pago')).toHaveCount(0);
  await page.getByLabel('Pago verificado').check();
  await page.getByRole('button', { name: 'Emitir entrada', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Entrada emitida', exact: true })).toBeVisible();
  expect(writes).toEqual(['issue']);
});

test('price editor supports defaults and independent transportation prices', async ({ page }) => {
  const writes = await fixture(page, 'owner', { priced: true });
  await page.goto('/events/' + eventId);
  await page.getByRole('navigation', { name: 'Secciones del evento' }).getByRole('button', { name: 'Entradas', exact: true }).click();
  await page.getByRole('button', { name: 'Tipos y precios', exact: true }).click();
  await page.getByRole('button', { name: 'Agregar tipos sugeridos' }).click();
  await expect(page.getByText('7 tipos agregados.', { exact: false })).toBeVisible();
  await page.getByRole('button', { name: 'Editar Fase 1 + transporte' }).click();
  await expect(page.getByLabel('Precio de la entrada (CRC)')).toHaveValue('10000');
  await expect(page.getByLabel('Precio del transporte (CRC)')).toHaveValue('7500');
  await page.getByLabel('Precio de la entrada (CRC)').fill('13500');
  await page.getByRole('button', { name: 'Guardar cambios' }).click();
  await expect(page.getByText('Cambios guardados.', { exact: false })).toBeVisible();
  expect(writes).toEqual(['defaults', 'price']);
});

test('owner sees financial totals, separate transportation, filters and CSV', async ({ page }) => {
  await fixture(page, 'owner');
  await page.goto('/events/' + eventId);
  await page.getByRole('navigation', { name: 'Secciones del evento' }).getByRole('button', { name: 'Finanzas', exact: true }).click();
  const panel = page.getByRole('region', { name: 'Finanzas del evento' });
  await expect(panel.locator('.finance-metrics > div').filter({ hasText: 'Total bruto' }).locator('dd')).toContainText('31');
  await expect(panel.getByText('2 entradas sin importe registrado.', { exact: false })).toBeVisible();
  await expect(panel.getByRole('progressbar')).toHaveCount(2);
  await page.screenshot({ path: 'test-results/finances-desktop.png', fullPage: true, animations: 'disabled' });
  await panel.getByRole('combobox', { name: 'Origen de venta', exact: true }).selectOption('sinpe');
  await expect(panel.getByRole('button', { name: 'Exportar CSV' })).toBeDisabled();
  const query = page.waitForRequest(request => request.url().endsWith('/rpc/get_event_finances') && request.postDataJSON()?.p_source === 'sinpe');
  await panel.getByRole('button', { name: 'Aplicar filtros' }).click();
  expect((await query).postDataJSON()).toMatchObject({ p_event_id: eventId, p_source: 'sinpe', p_from: null, p_to: null });
  await expect(panel.locator('.finance-metrics > div').filter({ hasText: 'Total bruto' }).locator('dd')).toContainText('17');
  const download = page.waitForEvent('download');
  await panel.getByRole('button', { name: 'Exportar CSV' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe('finanzas-' + eventId + '.csv');
  const { readFile } = await import('node:fs/promises');
  const content = await readFile((await file.path())!, 'utf8');
  expect(content).toContain('Transporte'); expect(content).toContain('7500');
  expect(content).not.toContain('13500');
});

test('supervisor can access finance', async ({ page }) => {
  await fixture(page, 'supervisor');
  await page.goto('/events/' + eventId);
  await page.getByRole('navigation', { name: 'Secciones del evento' }).getByRole('button', { name: 'Finanzas', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Detalle por tipo y concepto' })).toBeVisible();
});

test('event administrator has no financial navigation', async ({ page }) => {
  await fixture(page, 'admin');
  await page.goto('/events/' + eventId);
  const nav = page.getByRole('navigation', { name: 'Secciones del evento' });
  await expect(nav).toBeVisible();
  await expect(nav.getByRole('button', { name: 'Finanzas', exact: true })).toHaveCount(0);
});

test('finance permissions failure shows an error instead of zero revenue', async ({ page }) => {
  await fixture(page, 'owner', { financeError: true });
  await page.goto('/events/' + eventId);
  await page.getByRole('navigation', { name: 'Secciones del evento' }).getByRole('button', { name: 'Finanzas', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('no tiene acceso');
  await expect(page.locator('.finance-metrics')).toHaveCount(0);
});

test('financial panel fits mobile and distinguishes an empty event', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const state = { emptyFinance: false };
  await fixture(page, 'owner', state);
  await page.goto('/events/' + eventId);
  await page.getByRole('navigation', { name: 'Secciones del evento' }).getByRole('button', { name: 'Finanzas', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Detalle por tipo y concepto' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: 'test-results/finances-mobile.png', fullPage: true, animations: 'disabled' });
  state.emptyFinance = true;
  await page.getByRole('region', { name: 'Finanzas del evento' }).getByRole('button', { name: 'Actualizar', exact: true }).click();
  await expect(page.getByText('No hay movimientos con estos filtros.', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Exportar CSV' })).toBeDisabled();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('owner must acknowledge test data and enter the exact event name to delete', async ({ page }) => {
  const writes = await fixture(page, 'owner');
  await page.goto('/events/' + eventId);
  await page.getByText('Eliminar evento de prueba', { exact: true }).click();
  const remove = page.getByRole('button', { name: 'Eliminar evento y sus datos', exact: true });
  await expect(remove).toBeDisabled();
  await page.getByLabel('Confirmo que este evento y todas sus ventas son de prueba.').check();
  await page.getByRole('textbox', { name: /^Escriba el nombre exacto del evento/ }).fill('Otro evento');
  await expect(remove).toBeDisabled();
  await page.getByRole('textbox', { name: /^Escriba el nombre exacto del evento/ }).fill(event.name);
  await expect(remove).toBeEnabled();
  await remove.click();
  await expect(page).toHaveURL('/');
  await expect(page.getByRole('heading', { name: 'Eventos', exact: true })).toBeVisible();
  expect(writes).toEqual(['delete']);
});

test('processing email blocks deletion and supervisor does not see the control', async ({ page }) => {
  await fixture(page, 'owner', { deleteError: true });
  await page.goto('/events/' + eventId);
  await page.getByText('Eliminar evento de prueba', { exact: true }).click();
  await page.getByLabel('Confirmo que este evento y todas sus ventas son de prueba.').check();
  await page.getByRole('textbox', { name: /^Escriba el nombre exacto del evento/ }).fill(event.name);
  await page.getByRole('button', { name: 'Eliminar evento y sus datos', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('correo en procesamiento');
  await expect(page).toHaveURL('/events/' + eventId);
});

test('supervisor has no event deletion control', async ({ page }) => {
  await fixture(page, 'supervisor');
  await page.goto('/events/' + eventId);
  await expect(page.getByRole('navigation', { name: 'Secciones del evento' })).toBeVisible();
  await expect(page.getByText('Eliminar evento de prueba', { exact: true })).toHaveCount(0);
});

async function openDoor(page: Page) {
  await page.goto('/events/' + eventId);
  await page.getByRole('navigation', { name: 'Secciones del evento' }).getByRole('button', { name: 'Ventas', exact: true }).click();
  await expect(page.getByRole('combobox', { name: 'Qué va a vender', exact: true })).toHaveValue('door');
}

test('door cash sale offers no transport, calculates change and protects the QR', async ({ page }) => {
  await fixture(page, 'owner', { door: true }); await openDoor(page);
  await expect(page.getByLabel(/^Agregar transporte/)).toHaveCount(0);
  await expect(page.getByRole('option', { name: /^Fase 1 \+ transporte/ })).toHaveCount(0);
  await page.getByLabel('Nombre del comprador').fill('Ventas');
  await page.getByLabel('Efectivo recibido (CRC)').fill('20000');
  await expect(page.locator('.door-change')).toContainText(new Intl.NumberFormat('es-CR', { style: 'currency', currency: 'CRC' }).format(4000));
  await page.getByLabel('Pago recibido').check();
  const request = page.waitForRequest(r => r.url().endsWith('/rpc/issue_ticket_purchases'));
  await page.getByRole('button', { name: /^Registrar venta/ }).click();
  const body = (await request).postDataJSON();
  expect(body).toMatchObject({ p_type_id: 'door', p_payment_method: 'cash', p_cash_received_crc: 20000, p_expected_price_crc: 16000 });
  expect(body).not.toHaveProperty('p_include_transport');
  await expect(page.getByRole('heading', { name: 'Venta registrada' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Siguiente venta' })).toBeDisabled();
  const nav = page.getByRole('navigation', { name: 'Secciones del evento' });
  await expect(nav.getByRole('button', { name: 'Resumen' })).toBeDisabled();
  await page.getByLabel('Confirmo que guardé o entregué el QR').check();
  await page.getByRole('button', { name: 'Siguiente venta' }).click();
  await expect(page.getByLabel('Nombre del comprador')).toHaveValue('');
  await expect(page.getByLabel('Pago recibido')).not.toBeChecked();
});

test('door SINPE requires payment confirmation without a reference and excludes free types', async ({ page }) => {
  await fixture(page, 'owner', { door: true }); await openDoor(page);
  await expect(page.getByRole('option', { name: /^Staff/ })).toHaveCount(0);
  await page.getByRole('combobox', { name: 'Medio de pago', exact: true }).selectOption('sinpe');
  await expect(page.getByLabel('Efectivo recibido (CRC)')).toHaveCount(0);
  await page.getByLabel('Nombre del comprador').fill('Compra SINPE');
  await page.getByLabel('Pago recibido').check();
  await expect(page.getByLabel('Referencia de pago')).toHaveCount(0);
  const request = page.waitForRequest(r => r.url().endsWith('/rpc/issue_ticket_purchases'));
  await page.getByRole('button', { name: /^Registrar venta/ }).click();
  expect((await request).postDataJSON()).toMatchObject({ p_type_id: 'door', p_payment_method: 'sinpe', p_cash_received_crc: null });
  await expect(page.getByRole('heading', { name: 'Venta registrada' })).toBeVisible();
});

test('uncertain door sale retries the same request without asking for payment again', async ({ page }) => {
  await fixture(page, 'owner', { door: true, uncertainDoor: true }); await openDoor(page);
  await page.getByLabel('Nombre del comprador').fill('Venta pendiente');
  await page.getByLabel('Efectivo recibido (CRC)').fill('20000');
  await page.getByLabel('Pago recibido').check();
  const first = page.waitForRequest(r => r.url().endsWith('/rpc/issue_ticket_purchases'));
  await page.getByRole('button', { name: /^Registrar venta/ }).click();
  const original = (await first).postDataJSON();
  await expect(page.getByText('La venta está pendiente de confirmación.', { exact: false })).toBeVisible();
  await expect(page.getByRole('img', { name: 'QR de la entrada vendida en puerta' })).toHaveCount(0);
  const retry = page.waitForRequest(r => r.url().endsWith('/rpc/issue_ticket_purchases'));
  await page.getByRole('button', { name: 'Reintentar la misma venta' }).click();
  expect((await retry).postDataJSON()).toEqual(original);
  await expect(page.getByRole('heading', { name: 'Venta registrada' })).toBeVisible();
});

test('changed door price requires a new payment confirmation', async ({ page }) => {
  await fixture(page, 'owner', { door: true, staleDoor: true }); await openDoor(page);
  await page.getByLabel('Nombre del comprador').fill('Tarifa actualizada');
  await page.getByLabel('Efectivo recibido (CRC)').fill('20000');
  await page.getByLabel('Pago recibido').check();
  await page.getByRole('button', { name: /^Registrar venta/ }).click();
  await expect(page.getByText('La tarifa cambió. Revise el nuevo total y confirme el pago nuevamente.', { exact: true })).toBeVisible();
  await expect(page.getByRole('definition').last()).toContainText('17');
  await expect(page.getByLabel('Pago recibido')).not.toBeChecked();
  await expect(page.getByRole('button', { name: /^Registrar venta/ })).toBeDisabled();
});

test('door sale works on mobile', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await fixture(page, 'owner', { door: true }); await openDoor(page);
  await page.getByLabel('Nombre del comprador').fill('Venta móvil');
  await page.getByLabel('Efectivo recibido (CRC)').fill('20000');
  await expect(page.getByRole('definition').last()).toContainText('16');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: 'test-results/door-mobile.png', fullPage: true, animations: 'disabled' });
});

async function openTypePrices(page: Page) {
  await page.goto('/events/' + eventId);
  await page.getByRole('navigation', { name: 'Secciones del evento' }).getByRole('button', { name: 'Entradas', exact: true }).click();
  await page.getByRole('button', { name: 'Tipos y precios', exact: true }).click();
}
test('unused ticket type deletion requires confirmation and refreshes the list', async ({ page }) => {
  const writes = await fixture(page, 'owner', { priced: true }); await openTypePrices(page);
  await page.getByRole('button', { name: 'Eliminar Fase 1 + transporte', exact: true }).click();
  await expect(page.getByRole('alertdialog')).toBeVisible();
  expect(writes).toEqual([]);
  await page.getByRole('alertdialog').getByRole('button', { name: 'Cancelar', exact: true }).click();
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  await page.getByRole('button', { name: 'Eliminar Fase 1 + transporte', exact: true }).click();
  await page.getByRole('button', { name: 'Confirmar eliminación', exact: true }).click();
  await expect(page.getByText('Tipo eliminado.', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Eliminar Fase 1 + transporte', exact: true })).toHaveCount(0);
  expect(writes).toEqual(['delete-type']);
});
test('ticket type history blocks deletion and keeps the type visible', async ({ page }) => {
  await fixture(page, 'owner', { priced: true, typeInUse: true }); await openTypePrices(page);
  await page.getByRole('button', { name: 'Eliminar Fase 1 + transporte', exact: true }).click();
  await page.getByRole('button', { name: 'Confirmar eliminación', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('ya tiene entradas, ventas o importaciones');
  await page.getByRole('alertdialog').getByRole('button', { name: 'Cancelar', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Eliminar Fase 1 + transporte', exact: true })).toBeVisible();
});

test('finance columns sort numeric money in both directions with keyboard support', async ({ page }) => {
  await fixture(page, 'owner'); await page.goto('/events/' + eventId);
  await page.getByRole('navigation', { name: 'Secciones del evento' }).getByRole('button', { name: 'Finanzas', exact: true }).click();
  const header = page.getByRole('columnheader', { name: 'Precio unitario', exact: true });
  await header.getByRole('button').click(); await expect(header).toHaveAttribute('aria-sort', 'ascending');
  const table = page.getByRole('table').filter({ has: header });
  await expect(table.locator('tbody tr').first().locator('td').nth(5)).toContainText('7');
  await header.getByRole('button').press('Enter'); await expect(header).toHaveAttribute('aria-sort', 'descending');
  await expect(table.locator('tbody tr').first().locator('td').nth(5)).toContainText('13');
});
test('ticket sort is requested before pagination and resets to the first page', async ({ page }) => {
  await fixture(page, 'owner', { manyTickets: true }); await page.goto('/events/' + eventId);
  await page.getByRole('navigation', { name: 'Secciones del evento' }).getByRole('button', { name: 'Entradas', exact: true }).click();
  const table = page.getByRole('table').filter({ has: page.getByRole('columnheader', { name: 'Titular', exact: true }) });
  await expect(table.locator('tbody tr').first()).toContainText('Persona 25');
  await page.getByRole('button', { name: 'Siguiente', exact: true }).click();
  await expect(page.getByText('Página 2 de 2', { exact: true })).toBeVisible();
  const query = page.waitForRequest(r => r.url().endsWith('/rpc/search_event_tickets') && r.postDataJSON()?.p_sort_by === 'full_name');
  await table.getByRole('columnheader', { name: 'Titular', exact: true }).getByRole('button').click();
  expect((await query).postDataJSON()).toMatchObject({ p_offset: 0, p_ascending: true });
  await expect(table.locator('tbody tr').first()).toContainText('Persona 01');
  await page.getByRole('button', { name: 'Siguiente', exact: true }).click();
  await expect(table.locator('tbody tr').first()).toContainText('Persona 21');
  await table.getByRole('columnheader', { name: 'Titular', exact: true }).getByRole('button').click();
  await expect(table.locator('tbody tr').first()).toContainText('Persona 25');
  await expect(page.getByText('Página 1 de 2', { exact: true })).toBeVisible();
});
test('email attempts sort numerically across pages', async ({ page }) => {
  await fixture(page, 'owner', { manyTickets: true }); await page.goto('/events/' + eventId);
  await page.getByRole('navigation', { name: 'Secciones del evento' }).getByRole('button', { name: 'Entradas', exact: true }).click();
  await page.getByRole('button', { name: 'Correos', exact: true }).click();
  const table = page.getByRole('table').filter({ has: page.getByRole('columnheader', { name: 'Intentos', exact: true }) });
  await expect(table.locator('tbody tr').first()).toContainText('persona25@');
  await page.getByRole('button', { name: 'Siguiente', exact: true }).click();
  await expect(page.locator('.mail-queue').getByText('Página 2 de 2', { exact: true })).toBeVisible();
  await table.getByRole('columnheader', { name: 'Intentos', exact: true }).getByRole('button').click();
  await expect(table.locator('tbody tr').first()).toContainText('persona01@');
  await expect(page.locator('.mail-queue').getByText('Página 1 de 2', { exact: true })).toBeVisible();
  await table.getByRole('columnheader', { name: 'Intentos', exact: true }).getByRole('button').click();
  await expect(table.locator('tbody tr').first()).toContainText('persona25@');
});
test('CSV preview sorting preserves original row numbers and import order', async ({ page }) => {
  await fixture(page, 'owner'); await page.goto('/events/' + eventId);
  await page.getByRole('navigation', { name: 'Secciones del evento' }).getByRole('button', { name: 'Entradas', exact: true }).click();
  await page.getByRole('button', { name: 'Importar CSV', exact: true }).click();
  await page.locator('.import-panel input[type="file"]').setInputFiles({ name: 'personas.csv', mimeType: 'text/csv', buffer: Buffer.from('nombre,correo,cantidad\nZeta,,1\nAna,,1\n') });
  const preview = page.locator('.import-preview table');
  await preview.getByRole('columnheader', { name: 'Nombre', exact: true }).getByRole('button').click();
  await expect(preview.locator('tbody tr').first()).toContainText('Ana');
  await expect(preview.locator('tbody tr').first().locator('td').first()).toHaveText('3');
  await page.getByRole('checkbox', { name: /^Revisé los compradores/ }).check();
  const query = page.waitForRequest(r => r.url().endsWith('/rpc/issue_ticket_purchases'));
  await page.getByRole('button', { name: 'Importar 2 entradas y generar sus QR', exact: true }).click();
  expect((await query).postDataJSON().p_rows.map((r: { name: string }) => r.name)).toEqual(['Zeta', 'Ana']);
});

async function openIssue(page: Page) {
  await page.goto('/events/' + eventId);
  await page.getByRole('navigation', { name: 'Secciones del evento' }).getByRole('button', { name: 'Entradas', exact: true }).click();
  await page.getByRole('button', { name: 'Emitir entradas', exact: true }).click();
  await page.getByLabel('Nombre del comprador').fill('Titular de correo');
  await page.getByLabel('Correo (opcional)', { exact: true }).fill('titular@example.com');
}
test('email is opt-in and auto queue displays recipient and paused status', async ({ page }) => {
  let release = () => {}; const gate = new Promise<void>(resolve => { release = resolve; });
  const writes = await fixture(page, 'owner', { mailGate: gate }); await openIssue(page);
  const choice = page.getByRole('checkbox', { name: 'Enviar entradas por correo', exact: true });
  await expect(choice).not.toBeChecked(); await choice.check();
  await expect(page.getByText('Para:', { exact: false }).filter({ hasText: 'titular@example.com' })).toBeVisible();
  const posting = page.waitForRequest(r => r.method() === 'POST' && r.url().includes('queue-ticket-emails'));
  await page.getByRole('button', { name: 'Emitir entrada', exact: true }).click();
  await posting;
  await expect(page.getByRole('heading', { name: 'Entrada emitida', exact: true })).toBeVisible();
  await page.getByLabel('Confirmo que guardé el QR').check();
  await expect(page.getByRole('button', { name: 'Emitir otra entrada', exact: true })).toBeDisabled();
  release();
  await expect(page.locator('.email-send')).toContainText('Pendiente');
  await expect(page.locator('.email-send')).toContainText('Envíos pausados');
  await expect(page.getByRole('button', { name: 'Emitir otra entrada', exact: true })).toBeEnabled();
  expect(writes).toEqual(['issue','mail']);
});
test('email failure retries only the same mail payload after issuance', async ({ page }) => {
  const writes = await fixture(page, 'owner', { mailFailureOnce: true, mailEnabled: true }); await openIssue(page);
  await page.getByRole('checkbox', { name: 'Enviar entradas por correo', exact: true }).check();
  const first = page.waitForRequest(r => r.method() === 'POST' && r.url().includes('queue-ticket-emails'));
  await page.getByRole('button', { name: 'Emitir entrada', exact: true }).click();
  const payload = (await first).postDataJSON();
  await expect(page.locator('.email-send').getByRole('alert')).toContainText('sin emitir otra entrada');
  const second = page.waitForRequest(r => r.method() === 'POST' && r.url().includes('queue-ticket-emails'));
  await page.getByRole('button', { name: 'Reintentar correo', exact: true }).click();
  expect((await second).postDataJSON()).toEqual(payload);
  await expect(page.locator('.email-send')).toContainText('cada 15 minutos');
  expect(writes).toEqual(['issue','mail','mail']);
});
test('email address alone does not automatically queue a message', async ({ page }) => {
  const writes = await fixture(page, 'owner'); await openIssue(page);
  await page.getByRole('button', { name: 'Emitir entrada', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Programar correo', exact: true })).toBeVisible();
  await expect(page.locator('.email-send')).toContainText('titular@example.com');
  expect(writes).toEqual(['issue']);
});
test('unavailable email keeps QR issuance available', async ({ page }) => {
  const writes = await fixture(page, 'owner', { mailUnavailable: true }); await openIssue(page);
  await expect(page.getByRole('checkbox', { name: 'Enviar entradas por correo', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: 'Emitir entrada', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Entrada emitida', exact: true })).toBeVisible();
  await expect(page.locator('.email-send')).toContainText('Correo no disponible');
  expect(writes).toEqual(['issue']);
});
test('CSV opt-in queues only rows with email and shows destinations', async ({ page }) => {
  await fixture(page, 'owner'); await page.goto('/events/' + eventId);
  await page.getByRole('navigation', { name: 'Secciones del evento' }).getByRole('button', { name: 'Entradas', exact: true }).click();
  await page.getByRole('button', { name: 'Importar CSV', exact: true }).click();
  await page.locator('.import-panel input[type="file"]').setInputFiles({ name: 'mail.csv', mimeType: 'text/csv', buffer: Buffer.from('nombre,correo,cantidad\nCon correo,titular@example.com,1\nSin correo,,1\n') });
  await page.getByRole('checkbox', { name: 'Enviar por correo al importar', exact: true }).check();
  await page.getByRole('checkbox', { name: /^Revisé los compradores/ }).check();
  const query = page.waitForRequest(r => r.method() === 'POST' && r.url().includes('queue-ticket-emails'));
  await page.getByRole('button', { name: 'Importar 2 entradas y generar sus QR', exact: true }).click();
  expect((await query).postDataJSON().items).toHaveLength(1);
  await expect(page.locator('.email-send')).toContainText('titular@example.com');
  await expect(page.locator('.email-send')).toContainText('Pendiente');
});
test('reissue shows registered recipient and can queue the new QR', async ({ page }) => {
  await fixture(page, 'owner'); await page.goto('/events/' + eventId);
  await page.getByRole('navigation', { name: 'Secciones del evento' }).getByRole('button', { name: 'Entradas', exact: true }).click();
  await page.getByRole('button', { name: 'Reemitir QR', exact: true }).click();
  const panel = page.getByRole('region', { name: 'Acción sobre la entrada' });
  await expect(panel).toContainText('titular@example.com');
  await panel.getByRole('checkbox', { name: 'Enviar el nuevo QR por correo', exact: true }).check();
  await panel.getByRole('textbox', { name: 'Motivo', exact: true }).fill('Reemisión de prueba');
  await panel.getByRole('checkbox', { name: 'Confirmo la operación sobre esta entrada sin usar', exact: true }).check();
  await panel.getByRole('button', { name: 'Invalidar QR anterior y generar nuevo', exact: true }).click();
  await expect(panel.locator('.email-send')).toContainText('Pendiente');
});

test('mail-ux door delivery programs only after payment confirmation', async ({ page }) => {
  const writes = await fixture(page, 'owner', { door: true }); await openDoor(page);
  await page.getByText('Enviar por correo (opcional)', { exact: true }).click();
  await page.getByLabel('Correo (opcional)', { exact: true }).fill('titular@example.com');
  await page.getByRole('checkbox', { name: 'Enviar entradas por correo', exact: true }).check();
  await page.getByLabel('Nombre del comprador').fill('Titular de puerta');
  await page.getByLabel('Efectivo recibido (CRC)').fill('20000');
  await page.getByRole('checkbox', { name: 'Pago recibido', exact: true }).check();
  await page.getByRole('button', { name: /^Registrar venta/ }).click();
  await expect(page.getByRole('heading', { name: 'Venta registrada' })).toBeVisible();
  await expect(page.locator('.email-send')).toContainText('Pendiente');
  await expect(page.locator('.email-send')).toContainText('titular@example.com');
  expect(writes).toEqual(['door','mail']);
});
test('mail-ux provider acceptance is not presented as confirmed delivery', async ({ page }) => {
  await fixture(page, 'owner', { mailStatus: 'submitted', mailEnabled: true }); await openIssue(page);
  await page.getByRole('checkbox', { name: 'Enviar entradas por correo', exact: true }).check();
  await page.getByRole('button', { name: 'Emitir entrada', exact: true }).click();
  await expect(page.locator('.email-send')).toContainText('Aceptado por Brevo');
  await expect(page.locator('.email-send')).toContainText('La entrega en la bandeja aún no está confirmada.');
});

for (const role of ['owner', 'supervisor', 'scanner']) {
  test('session identity persists across screens for ' + role, async ({ page }) => {
    await fixture(page, role);
    await page.goto('/');
    const header = page.getByRole('banner');
    await expect(header.getByLabel('Sesión de equipo')).toBeVisible();
    await expect(header.locator('.session-avatar')).toHaveText('E');
    await expect(page.locator('main .session')).toHaveCount(0);
    await page.getByRole('link', { name: 'Abrir evento' }).click();
    await expect(header.getByLabel('Sesión de equipo')).toBeVisible();
    await page.setViewportSize({ width: 375, height: 812 });
    await expect(header.getByRole('button', { name: 'Salir' })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    if (role === 'owner') {
      await page.getByRole('button', { name: 'Equipo', exact: true }).click();
      await expect(page.locator('.team-list .member-id')).toContainText('equipo');
    }
  });
}

test('email manual code admits once and the attached PNG is the same used entry', async ({ page }) => {
  const { emailMessage } = await import('../../backend/mail.mjs');
  const token = 'sra1_' + 'b'.repeat(43);
  const message = await emailMessage({ id: 'test-email', ticket_id: ticketId, recipient: 'test@example.invalid', holder_name: 'Javier', event_name: event.name, venue: event.venue, starts_at: event.starts_at, timezone: event.timezone, type_name: 'General', access_zone: 'general' }, token, { from: 'test@example.invalid' });
  const code = /Código de ingreso manual:\n(sra1_[A-Za-z0-9_-]{43})/.exec(message.textContent)?.[1];
  expect(code).toBe(token);
  const requests: string[] = [];
  page.on('request', request => {
    if (new URL(request.url()).pathname.endsWith('/rpc/redeem_ticket')) requests.push(request.postDataJSON().p_token);
  });
  await fixture(page, 'scanner');
  await page.goto('/events/' + eventId);
  await page.getByText('Cargar imagen o ingresar código', { exact: true }).click();
  await page.getByLabel('Código de la entrada', { exact: true }).fill('  ' + code + '  ');
  await page.getByRole('button', { name: 'Registrar ingreso', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Ingreso autorizado' })).toBeVisible();
  await page.getByRole('button', { name: 'Siguiente lectura' }).click();
  await page.getByLabel('Imagen del QR', { exact: true }).setInputFiles({ name: message.attachment[0].name, mimeType: 'image/png', buffer: Buffer.from(message.attachment[0].content, 'base64') });
  await expect(page.getByRole('heading', { name: 'Entrada ya utilizada' })).toBeVisible();
  expect(requests).toEqual([token, token]);
});

test('purchase quantity creates independent QR files and queues them together for the buyer', async ({ page }) => {
  await fixture(page, 'owner', { priced: true }); await openIssue(page);
  await page.getByLabel('Cantidad de entradas', { exact: true }).fill('3');
  await expect(page.getByLabel('Referencia de pago')).toHaveCount(0);
  await page.getByLabel('Pago verificado').check();
  await page.getByRole('checkbox', { name: 'Enviar entradas por correo', exact: true }).check();
  const purchase = page.waitForRequest(r => r.url().endsWith('/rpc/issue_ticket_purchases'));
  const queued = page.waitForRequest(r => r.method() === 'POST' && r.url().includes('queue-ticket-emails'));
  await page.getByRole('button', { name: 'Emitir 3 entradas', exact: true }).click();
  const body = (await purchase).postDataJSON();
  expect(body.p_rows[0].quantity).toBe(3);
  expect(new Set(body.p_rows[0].tokens).size).toBe(3);
  expect(body).not.toHaveProperty('p_payment_reference');
  expect((await queued).postDataJSON().items).toHaveLength(3);
  await expect(page.locator('.email-send')).toContainText('1 correo registrado para 3 entradas.');
  await expect(page.getByRole('heading', { name: '3 entradas emitidas', exact: true })).toBeVisible();
  const link = page.getByRole('link', { name: 'Descargar todos los QR (ZIP)', exact: true });
  const bytes = await page.evaluate(async href => Array.from(new Uint8Array(await (await fetch(href!)).arrayBuffer())), await link.getAttribute('href'));
  const { unzipSync } = await import('fflate');
  expect(Object.keys(unzipSync(Uint8Array.from(bytes))).filter(name => name.endsWith('.png'))).toHaveLength(3);
  await page.setViewportSize({ width: 375, height: 812 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
test('CSV preview expands quantities, preserves buyer order and blocks an oversized total', async ({ page }) => {
  await fixture(page, 'owner'); await page.goto('/events/' + eventId);
  await page.getByRole('navigation', { name: 'Secciones del evento' }).getByRole('button', { name: 'Entradas', exact: true }).click();
  await page.getByRole('button', { name: 'Importar CSV', exact: true }).click();
  const file = page.locator('.import-panel input[type="file"]');
  await file.setInputFiles({ name: 'buyers.csv', mimeType: 'text/csv', buffer: Buffer.from('nombre,correo,cantidad\nUno,buyer@example.com,60\nDos,buyer@example.com,41\n') });
  await expect(page.locator('.import-panel [role="alert"]')).toContainText('100 entradas');
  await file.setInputFiles({ name: 'buyers.csv', mimeType: 'text/csv', buffer: Buffer.from('nombre,correo,cantidad\nUno,buyer@example.com,2\nDos,buyer@example.com,1\n') });
  await expect(page.locator('.import-panel')).toContainText('2 compradores · 3 entradas');
  await page.getByRole('checkbox', { name: /^Revisé los compradores/ }).check();
  const request = page.waitForRequest(r => r.url().endsWith('/rpc/issue_ticket_purchases'));
  await page.getByRole('button', { name: 'Importar 3 entradas y generar sus QR', exact: true }).click();
  expect((await request).postDataJSON().p_rows.map((row: { quantity: number }) => row.quantity)).toEqual([2, 1]);
  await expect(page.getByRole('heading', { name: '3 entradas importadas', exact: true })).toBeVisible();
});
test('door quantity multiplies the total and calculates change for the complete purchase', async ({ page }) => {
  await fixture(page, 'owner', { door: true }); await openDoor(page);
  await page.getByLabel('Nombre del comprador').fill('Compra de dos');
  await page.getByLabel('Cantidad de entradas', { exact: true }).fill('2');
  await page.getByLabel('Efectivo recibido (CRC)').fill('50000');
  await page.getByLabel('Pago recibido').check();
  const request = page.waitForRequest(r => r.url().endsWith('/rpc/issue_ticket_purchases'));
  await page.getByRole('button', { name: /^Registrar venta/ }).click();
  expect((await request).postDataJSON().p_rows[0].quantity).toBe(2);
  await expect(page.locator('.door-change')).toContainText(new Intl.NumberFormat('es-CR', { style: 'currency', currency: 'CRC' }).format(18000));
  await expect(page.getByRole('link', { name: 'Descargar todos los QR (ZIP)' })).toBeVisible();
});

test('changing quantity requires a new payment confirmation', async ({ page }) => {
  await fixture(page, 'owner', { priced: true }); await openIssue(page);
  const confirmation = page.getByLabel('Pago verificado');
  await confirmation.check();
  await page.getByLabel('Cantidad de entradas', { exact: true }).fill('3');
  await expect(confirmation).not.toBeChecked();
});

async function openTicketList(page: Page) {
  await page.goto('/events/' + eventId);
  await page.getByRole('navigation', { name: 'Secciones del evento' }).getByRole('button', { name: 'Entradas', exact: true }).click();
}

test('ticket search covers every page and navigation has exact totals, jump and page sizes', async ({ page }) => {
  await fixture(page, 'owner', { listCount: 125 }); await openTicketList(page);
  const pagination = page.getByRole('navigation', { name: 'Paginación de entradas' });
  await expect(pagination).toContainText('Página 1 de 7');
  await expect(pagination).toContainText('125 entradas');
  await pagination.getByRole('button', { name: 'Última página', exact: true }).click();
  await expect(pagination).toContainText('Página 7 de 7');
  await expect(pagination.getByRole('button', { name: 'Siguiente', exact: true })).toBeDisabled();
  const query = page.waitForRequest(r => r.url().endsWith('/rpc/search_event_tickets') && r.postDataJSON().p_query === 'persona01@example.com');
  await page.getByLabel('Buscar entradas', { exact: true }).fill('persona01@example.com');
  expect((await query).postDataJSON().p_offset).toBe(0);
  await expect(pagination).toContainText('1 entrada');
  await expect(pagination).toContainText('125 en total');
  await expect(page.getByRole('table').filter({ has: page.getByRole('columnheader', { name: 'Titular', exact: true }) }).locator('tbody tr')).toHaveCount(1);
  await page.getByRole('button', { name: 'Limpiar filtros', exact: true }).click();
  await expect(pagination).toContainText('Página 1 de 7');
  await pagination.getByLabel('Ir a página', { exact: true }).fill('4');
  await pagination.getByRole('button', { name: 'Ir', exact: true }).click();
  await expect(pagination).toContainText('Página 4 de 7');
  await pagination.getByLabel('Por página', { exact: true }).selectOption('50');
  await expect(pagination).toContainText('Página 1 de 3');
  await expect(page.getByRole('table').filter({ has: page.getByRole('columnheader', { name: 'Titular', exact: true }) }).locator('tbody tr')).toHaveCount(50);
});

test('email search displays message and ticket totals and a recoverable empty state', async ({ page }) => {
  await fixture(page, 'owner', { listCount: 25 }); await openTicketList(page);
  await page.getByRole('button', { name: 'Correos', exact: true }).click();
  const pagination = page.getByRole('navigation', { name: 'Paginación de correos' });
  await expect(pagination).toContainText('25 correos');
  await expect(pagination).toContainText('50 entradas asociadas');
  await pagination.getByRole('button', { name: 'Última página', exact: true }).click();
  await expect(pagination).toContainText('Página 2 de 2');
  await page.getByLabel('Buscar correos', { exact: true }).fill('persona01@example.com');
  await expect(pagination).toContainText('1 correo');
  await expect(pagination).toContainText('2 entradas asociadas');
  await page.getByLabel('Estado del correo', { exact: true }).selectOption('failed');
  await expect(page.getByText('No hay correos que coincidan con la búsqueda.', { exact: true })).toBeVisible();
  await expect(pagination).toContainText('Página 0 de 0');
  await expect(pagination.getByRole('button', { name: 'Siguiente', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: 'Limpiar búsqueda', exact: true }).click();
  await expect(pagination).toContainText('25 correos');
});

test('pagination supports keyboard and mobile without horizontal overflow', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await fixture(page, 'owner', { listCount: 125 }); await openTicketList(page);
  const pagination = page.getByRole('navigation', { name: 'Paginación de entradas' });
  await expect(pagination.getByRole('button', { name: 'Página 3', exact: true })).toBeEnabled();
  await pagination.getByRole('button', { name: 'Página 3', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect(pagination).toContainText('Página 3 de 7');
  await expect(pagination.getByRole('button', { name: 'Página 3', exact: true })).toHaveAttribute('aria-current', 'page');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await pagination.scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'test-results/pagination-mobile.png' });
});

test('refresh clamps a page that disappeared instead of stranding the user', async ({ page }) => {
  const options = { listCount: 65 };
  await fixture(page, 'owner', options); await openTicketList(page);
  const pagination = page.getByRole('navigation', { name: 'Paginación de entradas' });
  await pagination.getByRole('button', { name: 'Última página', exact: true }).click();
  await expect(pagination).toContainText('Página 4 de 4');
  options.listCount = 5;
  await page.getByRole('button', { name: 'Actualizar', exact: true }).click();
  await expect(pagination).toContainText('Página 1 de 1');
  await expect(pagination).toContainText('5 entradas');
});

test('search failure shows an error instead of fabricated zero totals', async ({ page }) => {
  const options = { listCount: 25, listError: true };
  await fixture(page, 'owner', options); await openTicketList(page);
  await expect(page.getByRole('alert')).toContainText('No se pudo consultar el listado');
  await expect(page.getByRole('navigation', { name: 'Paginación de entradas' })).toHaveCount(0);
  await expect(page.getByText('No hay entradas para mostrar.', { exact: true })).toHaveCount(0);
  options.listError = false;
  await page.getByRole('button', { name: 'Actualizar', exact: true }).click();
  await expect(page.getByRole('navigation', { name: 'Paginación de entradas' })).toContainText('25 entradas');
});

async function openPhysicalSale(page: Page, concept: 'merch' | 'parking') {
 await page.goto('/events/' + eventId);
 await page.getByRole('navigation', { name: 'Secciones del evento' }).getByRole('button', { name: 'Ventas', exact: true }).click();
 await page.getByRole('combobox', { name: 'Qué va a vender', exact: true }).selectOption(concept);
 await expect(page.getByRole('heading', { name: 'Detalle de la venta', exact: true })).toBeVisible();
}

test('merch records money without preparing credentials, email or attendee data', async ({ page }) => {
 const writes = await fixture(page, 'owner', { door: true, physical: true });
 await openPhysicalSale(page, 'merch');
 await expect(page.getByLabel('Nombre del comprador', { exact: true })).toHaveCount(0);
 await expect(page.getByLabel('Correo (opcional)', { exact: true })).toHaveCount(0);
 await expect(page.getByLabel('Efectivo recibido (CRC)', { exact: true })).toHaveCount(0);
 await page.getByLabel('Cantidad', { exact: true }).fill('2');
 await page.getByLabel('Pago recibido').check();
 const request = page.waitForRequest(r => r.url().endsWith('/rpc/record_event_sale'));
 await page.getByRole('button', { name: 'Registrar venta', exact: true }).click();
 expect((await request).postDataJSON()).toMatchObject({ p_type_id: 'merch', p_quantity: 2, p_payment_method: 'cash', p_expected_price_crc: 10000 });
 expect((await request).postDataJSON()).not.toHaveProperty('p_token');
 await expect(page.getByRole('table', { name: 'Ventas de productos y servicios' })).toContainText('Camiseta festival');
 await expect(page.getByRole('link', { name: /Descargar.*QR/ })).toHaveCount(0);
 await expect(page.getByRole('checkbox', { name: /Confirmo que guardé/ })).toHaveCount(0);
 await expect(page.getByRole('navigation', { name: 'Secciones del evento' }).getByRole('button', { name: 'Resumen', exact: true })).toBeEnabled();
 expect(writes).toEqual(['sale']);
 await page.setViewportSize({ width: 375, height: 812 });
 expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
 await page.screenshot({ path: 'test-results/non-admission-mobile.png', fullPage: true });
});

test('parking accepts only cash or SINPE and supports an audited correction', async ({ page }) => {
 const writes = await fixture(page, 'owner', { door: true, physical: true });
 await openPhysicalSale(page, 'parking');
 await expect(page.getByRole('combobox', { name: 'Medio de pago', exact: true }).locator('option')).toHaveText(['Efectivo','SINPE']);
 await page.getByRole('combobox', { name: 'Medio de pago', exact: true }).selectOption('sinpe');
 await page.getByLabel('Cantidad', { exact: true }).fill('3');
 await page.getByLabel('Pago recibido').check();
 const request = page.waitForRequest(r => r.url().endsWith('/rpc/record_event_sale'));
 await page.getByRole('button', { name: 'Registrar venta', exact: true }).click();
 expect((await request).postDataJSON()).toMatchObject({ p_type_id: 'parking', p_quantity: 3, p_payment_method: 'sinpe', p_expected_price_crc: 3000 });
 await page.getByRole('button', { name: 'Anular venta Parqueo', exact: true }).click();
 await page.getByLabel('Motivo', { exact: true }).fill('Registro duplicado de parqueo');
 await page.getByRole('button', { name: 'Confirmar anulación', exact: true }).click();
 await expect(page.getByRole('table', { name: 'Ventas de productos y servicios' })).toContainText('Anulado');
 expect(writes).toEqual(['sale','void-sale']);
});

test('uncertain physical sale retries the same request and keeps navigation protected', async ({ page }) => {
 await fixture(page, 'owner', { door: true, physical: true, uncertainSale: true });
 await openPhysicalSale(page, 'merch');
 await page.getByLabel('Pago recibido').check();
 const first = page.waitForRequest(r => r.url().endsWith('/rpc/record_event_sale'));
 await page.getByRole('button', { name: 'Registrar venta', exact: true }).click();
 const body = (await first).postDataJSON();
 await expect(page.getByRole('navigation', { name: 'Secciones del evento' }).getByRole('button', { name: 'Resumen', exact: true })).toBeDisabled();
 const retry = page.waitForRequest(r => r.url().endsWith('/rpc/record_event_sale'));
 await page.getByRole('button', { name: 'Reintentar la misma venta', exact: true }).click();
 expect((await retry).postDataJSON()).toEqual(body);
 await expect(page.getByRole('table', { name: 'Ventas de productos y servicios' }).locator('tbody tr')).toHaveCount(1);
});

test('physical concepts are excluded from QR issuance and CSV options', async ({ page }) => {
 await fixture(page, 'owner', { physical: true }); await openTicketList(page);
 await page.getByRole('button', { name: 'Emitir entradas', exact: true }).click();
 await expect(page.getByRole('option', { name: /Camiseta festival|Parqueo/ })).toHaveCount(0);
 await page.getByRole('button', { name: 'Importar CSV', exact: true }).click();
 await expect(page.getByRole('option', { name: /Camiseta festival|Parqueo/ })).toHaveCount(0);
});

test('price editor offers merch without capacity, zone or transport fields', async ({ page }) => {
 await fixture(page, 'owner'); await openTicketList(page);
 await page.getByRole('button', { name: 'Tipos y precios', exact: true }).click();
 await page.getByRole('button', { name: 'Nuevo tipo', exact: true }).click();
 await page.getByRole('combobox', { name: 'Tipo de registro', exact: true }).selectOption('merch');
 await page.getByLabel('Nombre', { exact: true }).fill('Camiseta festival');
 await page.getByLabel('Precio unitario (CRC)', { exact: true }).fill('10000');
 await expect(page.getByLabel('Cupo (opcional)', { exact: true })).toHaveCount(0);
 await expect(page.getByLabel('Precio del transporte (CRC)', { exact: true })).toHaveCount(0);
 await expect(page.getByLabel('Zona de acceso', { exact: true })).toHaveCount(0);
 const query = page.waitForRequest(r => r.url().endsWith('/rpc/save_ticket_type_prices'));
 await page.getByRole('button', { name: 'Crear tipo', exact: true }).click();
 expect((await query).postDataJSON()).toMatchObject({ p_category: 'merch', p_price_crc: 10000, p_transport_price_crc: 0, p_capacity: null, p_access_zone: 'physical' });
});

test('finance separates merch and parking from attendee counts, including physical-only filters', async ({ page }) => {
 await fixture(page, 'supervisor', { physical: true, emptyFinance: true });
 await page.goto('/events/' + eventId);
 await page.getByRole('navigation', { name: 'Secciones del evento' }).getByRole('button', { name: 'Finanzas', exact: true }).click();
 const metrics = page.locator('.finance-metrics');
 await expect(metrics.locator('div').filter({ hasText: /^Merch/ }).locator('dd')).toContainText('20');
 await expect(metrics.locator('div').filter({ hasText: /^Parqueo/ }).locator('dd')).toContainText('6');
 await expect(metrics.locator('div').filter({ hasText: 'Entradas vendidas' }).locator('dd')).toHaveText('0');
 await expect(page.getByText('No hay movimientos con estos filtros.', { exact: true })).toHaveCount(0);
 await page.setViewportSize({ width: 375, height: 812 });
 expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('type confirmation waits for the server and pauses its expiry while being read', async ({ page }) => {
 await page.clock.install();
 await fixture(page, 'owner'); await openTypePrices(page);
 await page.getByRole('button', { name: 'Nuevo tipo', exact: true }).click();
 await page.getByRole('combobox', { name: 'Tipo de registro', exact: true }).selectOption('parking');
 await page.getByLabel('Nombre', { exact: true }).fill('Parqueo diario');
 await page.getByLabel('Precio unitario (CRC)', { exact: true }).fill('3000');
 let release = () => {}; const gate = new Promise<void>(resolve => { release = resolve; });
 await page.route('**/rpc/save_ticket_type_prices', async route => { await gate; await route.fulfill({ contentType: 'application/json', body: JSON.stringify('parking-new') }); });
 await page.getByRole('button', { name: 'Crear tipo', exact: true }).click();
 const notifications = page.getByRole('status', { name: 'Notificaciones', exact: true });
 await expect(notifications).not.toContainText('creado');
 await expect(page.getByRole('button', { name: 'Guardando…', exact: true })).toBeDisabled();
 release();
 await expect(notifications).toContainText('Tipo «Parqueo diario» creado.');
 await expect(page.getByRole('form', { name: 'Crear tipo', exact: true })).toHaveCount(0);
 await page.screenshot({ path: 'test-results/type-toast-desktop.png' });
 await notifications.locator('.app-toast').hover();
 await page.clock.fastForward(12000);
 await expect(notifications.locator('.app-toast')).toHaveCount(1);
 await page.mouse.move(0, 0);
 await page.clock.fastForward(8100);
 await expect(notifications.locator('.app-toast')).toHaveCount(0);
});

test('duplicate type keeps the draft, identifies the field and never shows success', async ({ page }) => {
 await fixture(page, 'owner'); await openTypePrices(page);
 await page.getByRole('button', { name: 'Nuevo tipo', exact: true }).click();
 await page.getByLabel('Nombre', { exact: true }).fill('General');
 await page.getByLabel('Precio de la entrada (CRC)', { exact: true }).fill('10000');
 await page.route('**/rpc/save_ticket_type_prices', route => route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ code: '23505', message: 'duplicate' }) }));
 await page.getByRole('button', { name: 'Crear tipo', exact: true }).click();
 const name = page.getByLabel('Nombre', { exact: true });
 await expect(name).toHaveValue('General');
 await expect(name).toHaveAttribute('aria-invalid', 'true');
 await expect(name).toBeFocused();
 await expect(page.getByRole('alert')).toContainText('Ya existe un tipo con ese nombre');
 await expect(page.getByRole('status', { name: 'Notificaciones', exact: true }).locator('.app-toast')).toHaveCount(0);
 await name.fill('General preventa');
 await expect(name).not.toHaveAttribute('aria-invalid', 'true');
});

test('type drafts survive section changes and access options remain optional', async ({ page }) => {
 await fixture(page, 'owner'); await openTypePrices(page);
 await page.getByRole('button', { name: 'Nuevo tipo', exact: true }).click();
 await page.getByLabel('Nombre', { exact: true }).fill('General nueva');
 await page.getByLabel('Precio de la entrada (CRC)', { exact: true }).fill('10000');
 await expect(page.getByLabel('Precio del transporte (CRC)', { exact: true })).toHaveCount(0);
 await page.getByLabel('Incluye transporte', { exact: true }).check();
 await page.getByLabel('Precio del transporte (CRC)', { exact: true }).fill('7500');
 await expect(page.locator('.type-price-preview')).toContainText(new Intl.NumberFormat('es-CR', { style: 'currency', currency: 'CRC' }).format(17500));
 await page.getByRole('button', { name: 'Listado', exact: true }).click();
 await page.getByRole('button', { name: 'Tipos y precios', exact: true }).click();
 await expect(page.getByLabel('Nombre', { exact: true })).toHaveValue('General nueva');
 await expect(page.getByLabel('Precio del transporte (CRC)', { exact: true })).toHaveValue('7500');
 await page.setViewportSize({ width: 375, height: 812 });
 expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
 await page.screenshot({ path: 'test-results/type-editor-ux-mobile.png', fullPage: true });
 await page.getByRole('button', { name: 'Cancelar', exact: true }).click();
 await expect(page.getByRole('form', { name: 'Crear tipo', exact: true })).toHaveCount(0);
});

test('sales have a concise action and an accessible success notice while receipt stays available', async ({ page }) => {
 await fixture(page, 'owner', { physical: true, door: true }); await openPhysicalSale(page, 'merch');
 await expect(page.getByRole('button', { name: 'Registrar venta', exact: true })).toBeVisible();
 await expect(page.getByText(/sin QR/i)).toHaveCount(0);
 await page.getByLabel('Cantidad', { exact: true }).fill('2');
 await page.getByLabel('Pago recibido', { exact: true }).check();
 await page.getByRole('button', { name: 'Registrar venta', exact: true }).click();
 const notifications = page.getByRole('status', { name: 'Notificaciones', exact: true });
 await expect(notifications).toHaveAttribute('aria-live', 'polite');
 await expect(notifications).toContainText('Venta registrada.');
 await expect(page.getByLabel('Cantidad', { exact: true })).toBeFocused();
 await notifications.getByRole('button', { name: 'Cerrar notificación', exact: true }).focus();
 await page.keyboard.press('Enter');
 await expect(notifications.locator('.app-toast')).toHaveCount(0);
 await expect(page.getByRole('heading', { name: 'Última venta registrada', exact: true })).toBeVisible();
 await expect(page.locator('.sale-receipt')).toContainText('2 × Camiseta festival');
 await page.setViewportSize({ width: 375, height: 812 });
 expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
 await page.screenshot({ path: 'test-results/sales-ux-mobile.png', fullPage: true });
});


test('external reader scans continuously without clicking and remembers its mode', async ({ page }) => {
 const writes = await fixture(page, 'scanner'); await page.goto('/events/' + eventId);
 await page.getByRole('button', { name: 'Lector externo', exact: true }).click();
 const input = page.getByLabel('Código de la entrada', { exact: true });
 await expect(input).toBeFocused(); await expect(input).toHaveAttribute('inputmode', 'none');
 const token = 'sra1_' + 'a'.repeat(43);
 await page.keyboard.type(token); await page.keyboard.press('Enter');
 await expect(page.getByRole('heading', { name: 'Ingreso autorizado', exact: true })).toBeVisible();
 await expect(input).toHaveValue(''); await expect(input).toBeFocused();
 await expect(page.getByRole('button', { name: 'Siguiente lectura' })).toHaveCount(0);
 await page.keyboard.type(token);
 await expect(page.getByRole('heading', { name: 'Entrada ya utilizada', exact: true })).toBeVisible();
 await expect(input).toBeFocused(); expect(writes).toEqual(['redeem', 'redeem']);
 await page.reload(); await expect(page.getByRole('button', { name: 'Lector externo', exact: true })).toHaveAttribute('aria-pressed', 'true'); await expect(input).toBeFocused();
 await page.setViewportSize({ width: 375, height: 812 });
 expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
 await page.screenshot({ path: 'test-results/external-reader-mobile.png', fullPage: true });
});

test('external reader recovers from an invalid code without another click', async ({ page }) => {
 const writes = await fixture(page, 'scanner'); await page.goto('/events/' + eventId);
 await page.getByRole('button', { name: 'Lector externo', exact: true }).click();
 await page.keyboard.type('invalid'); await page.keyboard.press('Enter');
 await expect(page.getByRole('heading', { name: 'Código no válido', exact: true })).toBeVisible();
 await expect(page.getByLabel('Código de la entrada', { exact: true })).toBeFocused();
 await page.keyboard.type('sra1_' + 'a'.repeat(43)); await page.keyboard.press('Tab');
 await expect(page.getByRole('heading', { name: 'Ingreso autorizado', exact: true })).toBeVisible(); expect(writes).toEqual(['redeem']);
});

test('external reader blocks new scans on an uncertain response and retries the same request', async ({ page }) => {
 await fixture(page, 'scanner'); let attempts: unknown[] = [];
 await page.route('**/rest/v1/rpc/redeem_ticket', async route => {
   attempts.push(route.request().postDataJSON());
   if (attempts.length === 1) return route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ code: '503' }) });
   return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ result: 'accepted', type_name: 'General', access_zone: 'General' }) });
 });
 await page.goto('/events/' + eventId); await page.getByRole('button', { name: 'Lector externo', exact: true }).click();
 await page.keyboard.type('sra1_' + 'a'.repeat(43)); await page.keyboard.press('Enter');
 await expect(page.getByRole('alert')).toContainText('No se pudo confirmar');
 await expect(page.getByLabel('Código de la entrada', { exact: true })).toHaveAttribute('readonly', '');
 await page.keyboard.type('sra1_' + 'b'.repeat(43)); await page.keyboard.press('Enter'); expect(attempts).toHaveLength(1);
 await page.getByRole('button', { name: 'Reintentar la misma lectura', exact: true }).click();
 await expect(page.getByRole('heading', { name: 'Ingreso autorizado', exact: true })).toBeVisible();
 expect(attempts).toHaveLength(2); expect(attempts[1]).toEqual(attempts[0]);
 await expect(page.getByLabel('Código de la entrada', { exact: true })).toBeFocused();
});
