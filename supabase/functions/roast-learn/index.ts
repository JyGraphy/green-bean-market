// 로스팅 AI 누적 학습 기록 함수
//
// 사이트에서 프로파일을 분석할 때마다(저장 여부와 무관) 판독 결과를 비공개 스토리지에 쌓는다.
// 매주 roast-learning.yml 이 이 기록을 모아 기준값 재계산·판독 정확도 재측정·규칙 갱신을 한다.
//   - AI 원본 판독, 픽셀 추출 결과, 화면 종류·기기
//   - 데이터 파일을 함께 올린 경우 그 곡선(= 정답) → 자동으로 검증 사례가 된다
//   - 사용자가 동의한 경우에만 사진 원본
//   - 커핑 결과(맛 평가): 프로파일마다 사용자가 남긴 정해진 형식의 평가 + 그 시점 프로파일 곡선
//     → 로스팅 판단 두뇌(scripts/roast_brain.py)의 학습 정답
//   - 내 Cropster 자료: 사용자가 올린 자기 로스터리 기록(프로파일 + brain.json 요약)
//     → private/<user_id>/ 에만 두고 그 사용자에게만 돌려준다 (다른 계정·공개 저장소·주간 공개 집계에 쓰지 않음)
//
// 저장 위치: Storage 버킷 'roast-learning' (비공개). 공개 저장소(GitHub)에는 원본을 두지 않는다.
// 인증: 로그인한 사용자 토큰만 받는다(익명 키 거부).
import { serve } from 'https://deno.land/std@0.177.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4'

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}
const BUCKET = 'roast-learning'
const MAX_IMAGES = 4
const MAX_IMAGE_BYTES = 6 * 1024 * 1024
const MAX_READING_BYTES = 2 * 1024 * 1024   // 판독 기록(JSON) 상한 — 5초 곡선 수백 점 + AI 원본이면 수십 KB
const CUPPING_FLAGS = ['under', 'over', 'baked', 'astringent', 'sour'] as const
const PROFILE_COLS = 'id,bean_name,roaster,roast_date,created_at,charge_weight,drop_weight,weight_loss,' +
  'charge_temp,drop_temp,total_time,dtr,events,time_series,bt_series,et_series'
const OWNER_MAX_FILES = 4
const OWNER_MAX_BYTES = 8 * 1024 * 1024

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405)

  const url = Deno.env.get('SUPABASE_URL')!
  const service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
  const admin = createClient(url, service, { auth: { persistSession: false } })

  // 로그인 사용자 확인 (익명 키로는 user 가 없다)
  const jwt = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '')
  const { data: userData } = await admin.auth.getUser(jwt)
  const user = userData?.user
  if (!user) return json({ error: '로그인이 필요합니다.' }, 401)

  let body: any
  try { body = await req.json() } catch { return json({ error: 'JSON 본문이 필요합니다.' }, 400) }

  // 버킷이 없으면 만든다 (비공개)
  const { error: bErr } = await admin.storage.getBucket(BUCKET)
  if (bErr) await admin.storage.createBucket(BUCKET, { public: false })

  if (body?.action === 'cupping_save' || body?.action === 'cupping_delete' || body?.action === 'cupping_list')
    return cupping(admin, user.id, body)
  if (body?.action === 'owner_upload' || body?.action === 'owner_brain' || body?.action === 'owner_delete')
    return ownerData(admin, user.id, body)

  if (body?.action !== 'log' || !body.reading || typeof body.reading !== 'object') return json({ error: '잘못된 요청' }, 400)
  const readingText = JSON.stringify(body.reading)
  if (readingText.length > MAX_READING_BYTES) return json({ error: '기록이 너무 큽니다.' }, 413)

  const now = new Date()
  const month = now.toISOString().slice(0, 7)
  const id = `${now.toISOString().replace(/[:.]/g, '-')}_${crypto.randomUUID().slice(0, 8)}`
  const base = `readings/${month}/${id}`

  const images: string[] = []
  if (body.consent === true && Array.isArray(body.images)) {
    for (const [i, im] of body.images.slice(0, MAX_IMAGES).entries()) {
      try {
        const bytes = Uint8Array.from(atob(String(im.base64 || '')), c => c.charCodeAt(0))
        if (!bytes.length || bytes.length > MAX_IMAGE_BYTES) continue
        const type = String(im.media_type || 'image/png')
        const ext = type.includes('jpeg') || type.includes('jpg') ? 'jpg' : type.includes('webp') ? 'webp' : 'png'
        const path = `${base}_${i}.${ext}`
        const { error } = await admin.storage.from(BUCKET).upload(path, bytes, { contentType: type, upsert: false })
        if (!error) images.push(path)
      } catch { /* 이미지 하나 실패는 기록 전체를 막지 않는다 */ }
    }
  }

  // 서버가 정하는 필드를 뒤에 둬서 클라이언트 값이 덮어쓰지 못하게 한다
  const record = {
    ...body.reading,
    id, created_at: now.toISOString(), user_id: user.id,
    consent: body.consent === true, images,
  }
  const { error } = await admin.storage.from(BUCKET)
    .upload(`${base}.json`, new TextEncoder().encode(JSON.stringify(record)), { contentType: 'application/json', upsert: false })
  if (error) return json({ error: `기록 저장 실패: ${error.message}` }, 500)
  return json({ ok: true, id, images: images.length })
})

// ── 커핑 결과 ─────────────────────────────────────────────────────────
// 사용자마다 파일 하나(cupping/<user_id>.json)에 { 프로파일 id: 평가 + 프로파일 곡선 } 으로 둔다.
// 곡선은 클라이언트가 아니라 DB의 본인 프로파일에서 직접 읽어 붙인다.
async function cupping(admin: any, userId: string, body: any) {
  const path = `cupping/${userId}.json`
  const read = async () => {
    const { data } = await admin.storage.from(BUCKET).download(path)
    if (!data) return { user_id: userId, items: {} as Record<string, any> }
    try { return JSON.parse(await data.text()) } catch { return { user_id: userId, items: {} } }
  }
  const write = async (doc: any) => {
    doc.updated_at = new Date().toISOString()
    const { error } = await admin.storage.from(BUCKET)
      .upload(path, new TextEncoder().encode(JSON.stringify(doc)), { contentType: 'application/json', upsert: true })
    return error
  }

  if (body.action === 'cupping_list') {
    const doc = await read()
    const items: Record<string, unknown> = {}
    for (const [id, it] of Object.entries<any>(doc.items || {})) items[id] = { ...it.cupping, saved_at: it.saved_at }
    return json({ items })
  }

  const pid = Number(body.profile_id)
  if (!Number.isInteger(pid) || pid <= 0) return json({ error: '프로파일 id가 필요합니다.' }, 400)
  const doc = await read()

  if (body.action === 'cupping_delete') {
    delete doc.items[String(pid)]
    const error = await write(doc)
    return error ? json({ error: error.message }, 500) : json({ ok: true })
  }

  // cupping_save — 값 검증 (정해진 형식만 받는다)
  const c = body.cupping || {}
  const clean: Record<string, unknown> = {}
  for (const f of CUPPING_FLAGS) clean[f] = c[f] === true
  const overall = Number(c.overall)
  clean.overall = Number.isInteger(overall) && overall >= 1 && overall <= 5 ? overall : null
  const agtron = Number(c.agtron)
  clean.agtron = c.agtron != null && c.agtron !== '' && isFinite(agtron) && agtron > 0 && agtron < 150 ? agtron : null
  if (clean.overall == null && !CUPPING_FLAGS.some(f => clean[f])) return json({ error: '평가를 하나 이상 선택하세요.' }, 400)

  const { data: profile, error: pErr } = await admin.from('roasting_profiles')
    .select(PROFILE_COLS).eq('id', pid).eq('user_id', userId).maybeSingle()
  if (pErr || !profile) return json({ error: '본인 프로파일만 평가할 수 있습니다.' }, 403)

  doc.items[String(pid)] = { saved_at: new Date().toISOString(), cupping: clean, profile }
  const error = await write(doc)
  return error ? json({ error: error.message }, 500) : json({ ok: true, cupping: clean })
}

// ── 내 Cropster 자료 (사용자 본인 전용) ─────────────────────────────────
// 올린 원본은 private/<user_id>/cropster/<시각>/ 에, 요약(brain.json)은 private/<user_id>/brain.json 에 둔다.
// brain.json 은 기계·시기별 P5·중앙값·P95(machines)와 가공별 QC 상·하위 절반 비교(qc_process)를 담는다.
async function ownerData(admin: any, userId: string, body: any) {
  const root = `private/${userId}`
  const store = admin.storage.from(BUCKET)

  if (body.action === 'owner_brain') {
    const { data } = await store.download(`${root}/brain.json`)
    if (!data) return json({ brain: null })
    try {
      const b = JSON.parse(await data.text())
      return json({ brain: { updated: b.updated, source: b.source, note: b.note, machines: b.machines, qc_process: b.qc_process,
                             uploaded_at: b.uploaded_at, profiles: b.profiles } })
    } catch { return json({ brain: null }) }
  }

  if (body.action === 'owner_delete') {
    const paths: string[] = []
    const walk = async (prefix: string) => {
      const { data } = await store.list(prefix, { limit: 1000 })
      for (const it of data || []) {
        const full = `${prefix}/${it.name}`
        if (it.id == null) await walk(full); else paths.push(full)
      }
    }
    await walk(root)
    if (paths.length) {
      const { error } = await store.remove(paths)
      if (error) return json({ error: error.message }, 500)
    }
    return json({ ok: true, removed: paths.length })
  }

  // owner_upload — brain.json 은 필수, 프로파일 원본(.jsonl.gz)·README 는 함께 보관
  const files = Array.isArray(body.files) ? body.files.slice(0, OWNER_MAX_FILES) : []
  let brain: any = null
  const decoded: { name: string, bytes: Uint8Array, type: string }[] = []
  for (const f of files) {
    const name = String(f.name || '').split(/[\\/]/).pop()!.replace(/^[0-9a-f]{8}-/, '')
    if (!/^(brain\.json|README\.md|[\w.-]+\.jsonl\.gz)$/.test(name)) return json({ error: `받을 수 없는 파일: ${name}` }, 400)
    let bytes: Uint8Array
    try { bytes = Uint8Array.from(atob(String(f.base64 || '')), c => c.charCodeAt(0)) } catch { return json({ error: `${name} 읽기 실패` }, 400) }
    if (!bytes.length || bytes.length > OWNER_MAX_BYTES) return json({ error: `${name} 크기가 맞지 않습니다.` }, 400)
    if (name === 'brain.json') {
      try { brain = JSON.parse(new TextDecoder().decode(bytes)) } catch { return json({ error: 'brain.json 형식이 아닙니다.' }, 400) }
      if (!brain || typeof brain.machines !== 'object' || !Object.keys(brain.machines).length)
        return json({ error: 'brain.json 에 기계별 요약(machines)이 없습니다.' }, 400)
    }
    decoded.push({ name, bytes, type: name.endsWith('.gz') ? 'application/gzip' : name.endsWith('.json') ? 'application/json' : 'text/markdown' })
  }
  if (!brain) return json({ error: 'brain.json 이 필요합니다.' }, 400)

  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  for (const f of decoded) {
    const { error } = await store.upload(`${root}/cropster/${stamp}/${f.name}`, f.bytes, { contentType: f.type, upsert: true })
    if (error) return json({ error: `${f.name} 저장 실패: ${error.message}` }, 500)
  }
  const profiles = Object.values<any>(brain.machines).reduce((s, m) => s + (Number(m.n) || 0), 0)
  const summary = { ...brain, uploaded_at: new Date().toISOString(), profiles }
  const { error } = await store.upload(`${root}/brain.json`, new TextEncoder().encode(JSON.stringify(summary)),
                                       { contentType: 'application/json', upsert: true })
  if (error) return json({ error: `요약 저장 실패: ${error.message}` }, 500)
  return json({ ok: true, machines: Object.keys(brain.machines), profiles })
}
