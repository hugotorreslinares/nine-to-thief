// Genera las fotos de fichaje (fotorrealistas) con Vercel AI Gateway.
//   node --env-file=.env.local scripts/mugshots.ts [id ...]   (sin ids: todos)
// Salida: public/mugshots/<id>.jpg. Necesita AI_GATEWAY_API_KEY en .env.local.
import { mkdir, writeFile } from 'node:fs/promises'

const MODEL = 'bfl/flux-pro-1.1'

/** Cómo es cada personaje, en palabras que el generador entienda. */
const WHO: Readonly<Record<string, string>> = {
  nine: 'a man in his 30s with short dark brown hair, a black office shirt with a loosened black tie, wearing a black backwards baseball cap',
  bea: 'a woman in her 50s with long silver-grey hair, a purple blouse and drop earrings',
  marco: 'a man in his 40s with short black hair and a short beard, a teal shirt with a tie and a company lanyard',
  teo: 'a stocky young man with short ginger hair and fair skin, a light blue shirt and a phone headset around his neck',
  lucia: 'a young woman with long black hair, a pink blouse, earrings and a company lanyard',
  omar: 'a dark-skinned man in his 40s with short black hair and rectangular glasses, a dark grey shirt with a tie and a lanyard',
  sara: 'a petite young woman with red hair in a bun, a yellow blouse and a phone headset',
  felix: 'a man in his 50s with a receding hairline and thinning light brown hair, a grey shirt with a tie and a lanyard',
  elsa: 'an elderly woman with short white hair and round glasses, a green cardigan and a scarf',
  pablo: 'a man in his 30s with short black hair and glasses, a purple shirt with a tie and a phone headset',
  dani: 'a very tall young man with short orange-red hair, a light blue shirt with a tie and a baseball cap',
  ramon: 'a heavyset bald man with a thick black beard, an orange-brown shirt and a bow tie',
  clara: 'a tall woman in her 60s with curly grey hair, a teal blouse, earrings and a scarf',
  nacho: 'a man in his 60s with thinning grey hair, a slate-blue shirt with a tie and a lanyard',
  rita: 'a young woman with long dark brown hair, a bright green blouse and a phone headset',
  ivan: 'a young man with short dark navy hair, a coral orange shirt with a tie and a lanyard',
  lobo: 'a rugged man in his 40s with long unkempt grey hair, a thick beard, pointed wolf-like ears and sharp features, a dark charcoal shirt',
  benjamin: 'a bald man in his 50s with a dark burgundy shirt, a gold tie and a bow tie, no mustache',
}

const SCENE = 'crying heavily, thick wet tears streaming down both cheeks, red watery eyes, sad trembling pouting face looking into the camera. Photorealistic police mugshot: grey weathered concrete wall with plain black horizontal height marking lines with no numbers or text, harsh frontal flash lighting, gritty documentary photo, shallow depth of field. He or she holds a blank black rectangular booking placard with both hands at chest level (the placard is empty, no text). Vertical portrait, head to chest.'

const ids = process.argv.slice(2)
const todo = ids.length > 0 ? ids : Object.keys(WHO)
const key = process.env.AI_GATEWAY_API_KEY
if (!key) throw new Error('Falta AI_GATEWAY_API_KEY en .env.local')
await mkdir('public/mugshots', { recursive: true })
for (const id of todo) {
  const who = WHO[id]
  if (!who) throw new Error(`Personaje desconocido: ${id}`)
  // Límite del proveedor: 5 por minuto; se espera y se reintenta.
  const send = (): Promise<Response> => fetch('https://ai-gateway.vercel.sh/v1/images/generations', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: MODEL, prompt: `${who}, ${SCENE}`, n: 1, size: '1024x1280', response_format: 'b64_json' }),
  })
  let res = await send()
  for (let tries = 0; res.status === 429 && tries < 5; tries++) {
    await new Promise((r) => setTimeout(r, 15000))
    res = await send()
  }
  if (!res.ok) throw new Error(`${id}: ${res.status} ${await res.text()}`)
  const json = (await res.json()) as { data?: { b64_json?: string }[] }
  const b64 = json.data?.[0]?.b64_json
  if (!b64) throw new Error(`${id}: respuesta sin imagen`)
  await writeFile(`public/mugshots/${id}.jpg`, Buffer.from(b64, 'base64'))
  console.log('ok', id)
}
