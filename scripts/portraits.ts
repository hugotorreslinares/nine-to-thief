// Genera los retratos felices (selección de personaje) editando cada foto de fichaje, para que sea la misma persona.
//   node --env-file=.env.local scripts/portraits.ts [id ...]   (sin ids: todos los de public/mugshots)
// Salida: public/portraits/<id>.jpg. Necesita AI_GATEWAY_API_KEY en .env.local.
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'

const MODEL = 'bfl/flux-kontext-pro'
const PROMPT = 'Keep exactly the same person, face, hair, clothes and accessories. Change the expression to a big happy confident smile, relaxed cheerful eyes, no tears, no sadness. Remove the black placard and the hands holding it. Replace the grey wall with a bright, warm modern office background, soft natural lighting. Photorealistic portrait, head and chest, vertical framing.'

const key = process.env.AI_GATEWAY_API_KEY
if (!key) throw new Error('Falta AI_GATEWAY_API_KEY en .env.local')
const ids = process.argv.length > 2 ? process.argv.slice(2) : (await readdir('public/mugshots')).filter((f) => f.endsWith('.jpg')).map((f) => f.replace('.jpg', ''))
await mkdir('public/portraits', { recursive: true })
for (const id of ids) {
  const source = (await readFile(`public/mugshots/${id}.jpg`)).toString('base64')
  const send = (): Promise<Response> => fetch('https://ai-gateway.vercel.sh/v1/images/edits', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: MODEL, prompt: PROMPT, images: [{ image_url: `data:image/jpeg;base64,${source}` }] }),
  })
  let res = await send()
  // Límite del proveedor: pocas peticiones por minuto; se espera y se reintenta.
  for (let tries = 0; res.status === 429 && tries < 6; tries++) {
    await new Promise((r) => setTimeout(r, 15000))
    res = await send()
  }
  if (!res.ok) throw new Error(`${id}: ${res.status} ${await res.text()}`)
  const json = (await res.json()) as { data?: { b64_json?: string }[] }
  const b64 = json.data?.[0]?.b64_json
  if (!b64) throw new Error(`${id}: respuesta sin imagen`)
  await writeFile(`public/portraits/${id}.jpg`, Buffer.from(b64, 'base64'))
  console.log('ok', id)
}
