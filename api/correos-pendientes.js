// api/correos-pendientes.js — envío de los correos programados
// Envía los correos que se programaron para las 8:00 del próximo día hábil (casilla del formulario de tarea).
// Lo llama pg_cron de Supabase de lunes a viernes a las 11:00 y 12:00 UTC en punto (8:00 en Chile con
// horario de verano o de invierno; ver README). Solo envía los que ya cumplieron su hora.
// Respaldo: api/keepalive.js (cron de Vercel, 12:00 UTC) hace lo mismo si un día falla Supabase.

import { enviarCorreosPendientes } from './data.js';

export default async function handler(req, res) {
  const secreto = process.env.CRON_SECRET;
  if (secreto && req.headers.authorization !== `Bearer ${secreto}`) {
    return res.status(401).json({ error: 'No autorizado' });
  }
  try {
    const enviados = await enviarCorreosPendientes();
    return res.json({ ok: true, enviados, fecha: new Date().toISOString() });
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
}
