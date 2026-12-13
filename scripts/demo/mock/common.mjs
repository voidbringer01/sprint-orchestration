export const day = (offset, hhmm = '08:00') => `${new Date(Date.now() + offset * 864e5).toLocaleDateString('sv-SE')}T${hhmm}:00`;
export const H = 3600_000, now = Date.now();
export const iso = ago => new Date(now - ago).toISOString();
export const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
