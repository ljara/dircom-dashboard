// api/correos-pendientes.js — Vercel Cron Job
// Envía los correos que se programaron para las 8:00 del próximo día hábil (casilla del formulario de tarea).
// Corre a las 11:00 UTC (8:00 en Chile con horario de verano); api/keepalive.js, a las 12:00 UTC,
// hace lo mismo y cubre el horario de invierno. Solo envía los que ya cumplieron su hora.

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
