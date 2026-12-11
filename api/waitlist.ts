import { EMAIL } from './play.ts'
import { json, limited, readJson, redis, tooBig } from './scores.ts'

// Lista de espera y correos: hash `waitlist` de Redis, correo -> { at, lang, from }.
// from: 'waitlist' (quiere el art toy) o 'demo' (dejó el correo para desbloquear más niveles y aceptó recibir novedades).
// Se lee con: node --env-file=.env.local scripts/waitlist.ts
// ponytail: sin confirmación del correo; añadir doble opt-in si llega basura.

export async function POST(request: Request): Promise<Response> {
  if (tooBig(request, 1000)) return json({ error: 'Cuerpo demasiado grande' }, 413)
  if (await limited(request, 'waitlist', 20)) return json({ error: 'Demasiados intentos, prueba más tarde' }, 429)
  const body = await readJson(request)
  const { email: raw, lang, from } = typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {}
  const email = typeof raw === 'string' ? raw.trim().toLowerCase() : ''
  if (!EMAIL.test(email)) return json({ error: 'Correo inválido' }, 400)
  try {
    // HSETNX: apuntarse dos veces conserva la primera fecha.
    await redis([['HSETNX', 'waitlist', email, JSON.stringify({ at: Date.now(), lang: lang === 'en' ? 'en' : 'es', from: from === 'demo' ? 'demo' : 'waitlist' })]])
    return json({ ok: true })
  } catch (err) {
    console.error(err)
    return json({ error: 'Servicio no disponible' }, 503)
  }
}
