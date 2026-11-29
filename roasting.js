'use strict';
/* ════════════════════════════════════════════════════════════
   로스팅 프로파일 분석 페이지
   - 사진 클릭 디지타이징 → 그래프 생성
   - DTR 계산 + 로스팅 포인트 분석
   - 원하는 다음 포인트 선택 → 피드백 (포인트 변경 가이드 + 종합 분석)
   ════════════════════════════════════════════════════════════ */

const { createClient } = supabase;
const sb = createClient(SUPABASE_URL, SUPABASE_ANON);
let currentUserId = null;

/* ── 로스팅 포인트 레퍼런스 (SCA Agtron 색도 스케일 기준 7단계, 다크까지) ──
   라이트 구간을 3단계(엑스트라 라이트·라이트·라이트 플러스)로 세분화.
   Agtron Gourmet 수치(높을수록 밝음), 배출온도(생두 기준), DTR%.
   출처: SCA Roast Color Classification, Coffee Review, Scott Rao(DTR).
   * 배출온도는 로스터 캘리브레이션에 따라 달라지는 실무 가이드값. */
const ROAST_POINTS = [
  { key:'엑스트라 라이트', en:'Extra Light / Filter', order:1, dropMin:191, dropMax:200, dtrMin:14, dtrMax:18, agtron:'90+', agtronNum:95,
    desc:'1차 크랙 직전~극초반 배출. 극도로 밝은 산미·꽃·과일, 티(tea) 같은 가벼운 바디. 필터·에어로프레스용 초경배전.' },
  { key:'라이트',          en:'Light',              order:2, dropMin:200, dropMax:207, dtrMin:16, dtrMax:20, agtron:'80–90', agtronNum:85,
    desc:'1차 크랙 직후. 밝고 선명한 산미·플로럴·베리. 라이트 바디, 원산지 개성 극대화.' },
  { key:'라이트 플러스',   en:'High / Light+',      order:3, dropMin:207, dropMax:213, dtrMin:19, dtrMax:22, agtron:'73–80', agtronNum:76,
    desc:'산미와 단맛의 균형이 잡히는 구간. 스페셜티 싱글오리진에서 가장 선호되는 지점.' },
  { key:'미디엄 라이트',   en:'City',               order:4, dropMin:213, dropMax:217, dtrMin:20, dtrMax:23, agtron:'66–73', agtronNum:70,
    desc:'산미와 바디의 균형. 스페셜티 하우스 로스트의 표준 영역.' },
  { key:'미디엄',          en:'City+ / Medium',     order:5, dropMin:217, dropMax:221, dtrMin:20, dtrMax:25, agtron:'58–66', agtronNum:62,
    desc:'단맛·바디 중심, 캐러멜·초콜릿 노트. 산미가 부드러워짐.' },
  { key:'미디엄 다크',     en:'Full City',          order:6, dropMin:221, dropMax:225, dtrMin:22, dtrMax:25, agtron:'50–58', agtronNum:54,
    desc:'2차 크랙 시작 부근. 초콜릿·견과 강화, 산미 약화. 표면에 약한 오일.' },
  { key:'다크',            en:'Full City+ / Dark',  order:7, dropMin:225, dropMax:240, dtrMin:24, dtrMax:30, agtron:'35–50', agtronNum:43,
    desc:'2차 크랙 진행. 쓴맛·스모키·다크초콜릿, 오일 표면화. 원산지 개성 약화, 에스프레소 블렌드에 자주 사용.' },
];

/* ── 상태 ── */
let allProfiles = [];
let activeId = null;
let chartInstance = null;
let detailChartInstance = null;
let deleteTargetId = null;
let wizardData = null;      // 생성 중인 프로파일 데이터
let selectedTarget = null;  // 선택된 타겟 포인트(생성 화면)
let detailTarget = null;    // 상세 화면에서 선택된 타겟 포인트
let cuppings = {};          // 프로파일 id → 커핑 결과 (roast-learn 함수가 비공개 저장소에 보관)
let cupOverall = null;      // 커핑 카드에서 고른 전체 평가 (1~5)
let ownerBrain = null;      // 내 Cropster 자료 요약 (roast-learn 이 본인에게만 돌려줌)

/* 디지타이저 상태 */
const digi = { img:null, cal:{x1:null,x2:null,y1:null,y2:null}, events:{}, curve:[], mode:null, scale:1, images:[], dataParsed:null };

/* ── DOM ── */
const $ = id => document.getElementById(id);
const welcomeView = $('welcomeView'), wizardView = $('wizardView'), detailView = $('detailView');
const step1 = $('step1'), step2 = $('step2'), step3 = $('step3');
const profileList = $('profileList'), listEmpty = $('listEmpty'), profileCount = $('profileCount');
const searchInput = $('searchInput');
const fileDrop = $('fileDrop'), fileInput = $('fileInput'), digitizer = $('digitizer');
const canvas = $('digiCanvas'), ctx = canvas.getContext('2d');
const confirmOverlay = $('confirmOverlay');

/* ════════ 초기화 ════════ */
(async () => {
  const { data:{ session } } = await sb.auth.getSession();
  if (!session) { location.href = 'auth.html?next=roasting.html'; return; }
  currentUserId = session.user.id;
  $('btnLogout').addEventListener('click', async () => { await sb.auth.signOut(); location.href = 'auth.html'; });
  wireUI();
  await loadProfiles();
  loadOwnerBrain();
})();

/* ════════ UI 배선 ════════ */
function wireUI() {
  // 커핑 결과 카드
  $('cupOverall').addEventListener('click', e => {
    const b = e.target.closest('button[data-v]'); if (!b) return;
    const v = +b.dataset.v;
    cupOverall = cupOverall === v ? null : v;
    markCupOverall();
  });
  $('btnCupSave').addEventListener('click', saveCupping);
  // 내 Cropster 자료
  $('ownFiles').addEventListener('change', e => { uploadOwnerFiles(e.target.files); e.target.value = ''; });
  $('ownDelete').addEventListener('click', deleteOwnerData);

  $('btnNewProfile').addEventListener('click', openWizard);
  $('btnWelcomeNew').addEventListener('click', openWizard);
  $('btnWizCancel1').addEventListener('click', closeWizard);
  $('btnToStep2').addEventListener('click', gotoStep2);
  $('btnBackStep1').addEventListener('click', () => showStep(1));
  $('btnBackStep2').addEventListener('click', () => showStep(2));
  $('btnGenerate').addEventListener('click', generateProfile);
  $('btnSaveProfile').addEventListener('click', saveProfile);
  searchInput.addEventListener('input', renderList);

  // 파일 업로드
  fileDrop.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', e => loadFiles(e.target.files));
  fileDrop.addEventListener('dragover', e => { e.preventDefault(); fileDrop.classList.add('drag-over'); });
  fileDrop.addEventListener('dragleave', () => fileDrop.classList.remove('drag-over'));
  fileDrop.addEventListener('drop', e => { e.preventDefault(); fileDrop.classList.remove('drag-over'); loadFiles(e.dataTransfer.files); });

  // 분석 실행 / 파일 추가 / 초기화
  $('btnAutoScan').addEventListener('click', runAnalysis);
  $('btnAddFile').addEventListener('click', () => fileInput.click());
  $('btnChangeImage').addEventListener('click', resetUpload);

  // 디지타이저 모드 버튼
  document.querySelectorAll('[data-mode]').forEach(btn => {
    btn.addEventListener('click', () => armMode(btn.dataset.mode, btn));
  });
  $('btnUndoCurve').addEventListener('click', () => { digi.curve.pop(); redraw(); updateMarks(); });
  $('btnClearAll').addEventListener('click', clearDigi);
  canvas.addEventListener('click', onCanvasClick);

  // 1차 크랙 수동 입력
  $('btnFcsApply').addEventListener('click', () => {
    const raw = $('fcsManualInput').value.trim();
    const sec = parseTimeStr(raw);
    if (!sec || sec <= 0 || sec >= wizardData.total_time) {
      $('fcsManualInput').style.borderColor = 'var(--red)'; return;
    }
    $('fcsManualInput').style.borderColor = '';
    wizardData.events.fcs = sec;
    wizardData.dtr = +(((wizardData.total_time - sec) / wizardData.total_time) * 100).toFixed(1);
    wizardData.current_roast_point = analyzeCurrentPoint(wizardData.drop_temp, wizardData.dtr, wizardData.fluid_bed)?.key || wizardData.current_roast_point;
    $('fcsInputRow').style.display = 'none';
    renderMetrics($('metricsRow'), wizardData);
    // 이벤트 선 다시 그리기
    chartInstance = buildChart('roastChart', wizardData.time_series, wizardData.bt_series, wizardData.et_series||[], wizardData.agitation_series||[], wizardData.ror||[], wizardData.et_ror||[], wizardData.events, chartInstance);
    renderFeedback($('feedbackPanel'), wizardData, selectedTarget);
  });

  // 삭제
  $('btnDelete').addEventListener('click', () => { deleteTargetId = activeId; confirmOverlay.style.display = 'flex'; });
  $('btnConfirmNo').addEventListener('click', () => confirmOverlay.style.display = 'none');
  $('btnConfirmYes').addEventListener('click', deleteProfile);

  // 1차 크랙 수동 입력
  $('btnFcsApply').addEventListener('click', applyManualFcs);
}

/* ════════ Supabase CRUD ════════ */
async function loadProfiles() {
  const { data, error } = await sb.from('roasting_profiles')
    .select('*').eq('user_id', currentUserId).order('created_at', { ascending:false });
  if (error) { console.error(error); return; }
  allProfiles = data || [];
  renderList();
  loadCuppings();
}

/* 커핑 결과 (로스팅 판단 두뇌의 학습 정답). 실패해도 화면은 그대로 쓴다. */
async function loadCuppings() {
  try {
    const { data, error } = await sb.functions.invoke('roast-learn', { body: { action: 'cupping_list' } });
    if (error) throw error;
    cuppings = data?.items || {};
    const p = allProfiles.find(x => x.id === activeId);
    if (p && detailView.style.display !== 'none') {
      fillCupCard(p);
      renderFeedback($('detailFeedback'), p, detailTarget);
    }
  } catch (e) { console.warn('커핑 결과를 불러오지 못했습니다:', e); }
}

async function saveProfile() {
  if (!wizardData) return;
  const payload = {
    user_id: currentUserId,
    bean_name: wizardData.bean_name,
    seller: wizardData.seller || null,
    roaster: wizardData.roaster || null,
    ambient_temp: wizardData.ambient_temp,
    ambient_humidity: wizardData.ambient_humidity,
    roast_date: wizardData.roast_date || null,
    memo: wizardData.memo || null,
    charge_temp: wizardData.charge_temp,
    drop_temp: wizardData.drop_temp,
    total_time: wizardData.total_time,
    dtr: wizardData.dtr,
    current_roast_point: wizardData.current_roast_point,
    target_roast_point: selectedTarget,
    time_series: wizardData.time_series,
    bt_series: wizardData.bt_series,
    et_series: wizardData.et_series?.length ? wizardData.et_series : null,
    agitation_series: wizardData.agitation_series?.length ? wizardData.agitation_series : null,
    et_ror_series: wizardData.et_ror?.length ? wizardData.et_ror : null,
    et_drop_temp: wizardData.et_drop_temp ?? null,
    charge_weight: wizardData.charge_weight ?? null,
    drop_weight: wizardData.drop_weight ?? null,
    weight_loss: wizardData.weight_loss ?? null,
    events: wizardData.events,
    et_drop_temp: wizardData.et_drop_temp ?? null,
    charge_weight: wizardData.charge_weight ?? null,
    drop_weight: wizardData.drop_weight ?? null,
    weight_loss: wizardData.weight_loss ?? null,
    et_ror_series: wizardData.et_ror?.length ? wizardData.et_ror : null,
    // AI 자동 학습 신호 (roasting-migration-ai-feedback.sql 로 추가한 컬럼)
    ai_raw: wizardData.ai_raw ?? null,
    ai_confidence: wizardData.ai_confidence ?? null,
    ai_machine: wizardData.ai_machine ?? null,
    ai_input_kind: wizardData.ai_input_kind ?? null,
  };
  const { error } = await sb.from('roasting_profiles').insert(payload);
  if (error) { alert('저장 실패: ' + error.message); return; }
  await loadProfiles();
  closeWizard();
  if (allProfiles[0]) showDetail(allProfiles[0]);
}

async function deleteProfile() {
  confirmOverlay.style.display = 'none';
  if (!deleteTargetId) return;
  const { error } = await sb.from('roasting_profiles').delete().eq('id', deleteTargetId);
  if (error) { alert('삭제 실패: ' + error.message); return; }
  const removedId = deleteTargetId;
  delete cuppings[removedId];
  sb.functions.invoke('roast-learn', { body: { action: 'cupping_delete', profile_id: removedId } })
    .catch(e => console.warn('커핑 결과 삭제 실패:', e));
  activeId = null; deleteTargetId = null;
  await loadProfiles();
  showView('welcome');
}

/* ════════ 목록 렌더 ════════ */
function renderList() {
  const q = searchInput.value.toLowerCase();
  const filtered = allProfiles.filter(p =>
    p.bean_name.toLowerCase().includes(q) || (p.seller||'').toLowerCase().includes(q));
  profileCount.textContent = filtered.length;
  profileList.innerHTML = '';
  if (!filtered.length) { profileList.appendChild(listEmpty); listEmpty.style.display=''; return; }
  filtered.forEach(p => {
    const el = document.createElement('div');
    el.className = 'rp-list-item' + (p.id===activeId ? ' active':'');
    el.innerHTML = `
      <div class="rp-list-name">${esc(p.bean_name)}</div>
      <div class="rp-list-sub">
        ${p.current_roast_point ? `<span class="rp-list-badge">${esc(p.current_roast_point)}</span>`:''}
        ${p.dtr!=null ? `<span>DTR ${(+p.dtr).toFixed(1)}%</span>`:''}
        ${p.roast_date ? `<span>${p.roast_date}</span>`:''}
      </div>`;
    el.addEventListener('click', () => showDetail(p));
    profileList.appendChild(el);
  });
}

/* ════════ 뷰 전환 ════════ */
function showView(name) {
  welcomeView.style.display = name==='welcome' ? '' : 'none';
  wizardView.style.display  = name==='wizard'  ? '' : 'none';
  detailView.style.display  = name==='detail'  ? '' : 'none';
}
function openWizard() {
  wizardData = null; selectedTarget = null; clearDigi();
  $('fBeanName').value=''; $('fSeller').value=''; $('fRoastDate').value=''; $('fRoaster').value='';
  $('fAmbientTemp').value=''; $('fAmbientHumidity').value=''; $('fMemo').value='';
  $('fChargeWeight').value=''; $('fDropWeight').value=''; $('fChargeTemp').value='';
  digitizer.style.display='none'; fileDrop.style.display='';
  $('aiPanel').style.display='none';
  $('fcsInputRow').style.display='none';
  digi.images = [];
  digi.dataParsed = null;
  activeId = null; renderList();
  showView('wizard'); showStep(1);
}
function closeWizard() { showView(allProfiles.length ? (activeId?'detail':'welcome') : 'welcome'); }

function showStep(n) {
  step1.style.display = n===1?'':'none';
  step2.style.display = n===2?'':'none';
  step3.style.display = n===3?'':'none';
  document.querySelectorAll('.rp-step').forEach(s => {
    const sn = +s.dataset.step;
    s.classList.toggle('active', sn===n);
    s.classList.toggle('done', sn<n);
  });
}

function gotoStep2() {
  const name = $('fBeanName').value.trim();
  if (!name) { $('fBeanName').focus(); $('fBeanName').style.borderColor='var(--red)'; return; }
  $('fBeanName').style.borderColor='';
  // 투입온도 필수
  const charge = numOrNull('fChargeTemp');
  if (charge == null) { $('fChargeTemp').focus(); $('fChargeTemp').style.borderColor='var(--red)'; return; }
  $('fChargeTemp').style.borderColor='';
  showStep(2);
}

/* ════════ 디지타이저 ════════ */
/* 업로드는 누적식: 사진·데이터 파일을 여러 번 나눠서 추가할 수 있다.
   (모바일은 사진앨범/파일앱을 동시에 못 고르므로 순차 추가가 필수) */
function loadFiles(files) {
  if (!files || !files.length) return;
  const arr = Array.from(files);

  const dataFile   = arr.find(f => /\.(alog|csv|json|xlsx|xls)$/i.test(f.name));
  const imageFiles = arr.filter(f => f.type.startsWith('image/'));

  const jobs = [];

  // 데이터 파일: 파싱해서 digi.dataParsed에 저장(교체)
  if (dataFile) {
    jobs.push(new Promise(res => {
      parseDataFileAsync(dataFile, (parse, err) => {
        if (err) alert('데이터 파일 파싱 실패: ' + err.message);
        else digi.dataParsed = parse;
        res();
      });
    }));
  }

  // 이미지: 기존 목록에 누적 (최대 4장)
  const room = Math.max(0, 4 - digi.images.length);
  const toAdd = imageFiles.slice(0, room);
  if (imageFiles.length > room)
    setTimeout(() => alert(`사진은 최대 4장까지입니다. ${imageFiles.length - room}장은 제외되었습니다.`), 0);
  toAdd.forEach(file => {
    jobs.push(new Promise(res => {
      const reader = new FileReader();
      reader.onload = e => {
        const dataUrl = e.target.result;
        digi.images.push({ base64: dataUrl.split(',')[1], mediaType: file.type, dataUrl });
        res();
      };
      reader.onerror = () => res();
      reader.readAsDataURL(file);
    }));
  });

  if (!jobs.length) return;

  Promise.all(jobs).then(() => {
    fileInput.value = '';   // 같은 파일 재선택 허용
    showStagePanel();
  });
}

/* 업로드 스테이징 패널 표시 (사진 썸네일 + 데이터 칩 + 액션 버튼) */
function showStagePanel() {
  fileDrop.style.display = 'none';
  digitizer.style.display = 'none';
  $('aiPanel').style.display = '';
  renderAiThumbs();
  updateAiMode();
  if (digi.images.length) loadCanvasImage(digi.images[0].dataUrl);
}

/* 수동 디지타이저 캔버스에 이미지 올리기 */
function loadCanvasImage(dataUrl) {
  const img = new Image();
  img.onload = () => {
    digi.img = img;
    const maxW = 720;
    digi.scale = Math.min(1, maxW / img.width);
    canvas.width = Math.round(img.width * digi.scale);
    canvas.height = Math.round(img.height * digi.scale);
    digi.cal = {x1:null,x2:null,y1:null,y2:null}; digi.events={}; digi.curve=[]; digi.mode=null;
    redraw(); updateMarks(); updateGenerateBtn();
  };
  img.src = dataUrl;
}

/* 업로드 전체 초기화 → 드롭 영역 복귀 */
function resetUpload() {
  digi.images = [];
  digi.dataParsed = null;
  digi.img = null;
  fileInput.value = '';
  $('aiPanel').style.display = 'none';
  digitizer.style.display = 'none';
  fileDrop.style.display = '';
}

/* 분석 실행: 사진 있으면 AI, 데이터만 있으면 즉시 그래프 생성 */
function runAnalysis() {
  if (digi.images.length) { autoScan(); return; }
  if (digi.dataParsed) { applyParsedData(digi.dataParsed); return; }
  alert('업로드된 파일이 없습니다.');
}

/* 업로드 상태에 맞춰 기본 버튼 라벨·안내 갱신 */
function updateAiMode() {
  const btn = $('btnAutoScan');
  const hasImg = digi.images.length > 0;
  const hasData = !!digi.dataParsed;
  if (btn) {
    btn.textContent = hasImg
      ? (hasData ? 'AI 통합 분석 (사진＋데이터)' : 'AI 자동 분석')
      : '데이터로 그래프 생성';
  }
  setAiStatus('idle');
}

function renderAiThumbs() {
  const container = $('aiThumbs');
  container.innerHTML = '';
  digi.images.forEach((img, i) => {
    const el = document.createElement('img');
    el.className = 'rp-ai-thumb';
    el.src = img.dataUrl;
    el.alt = `사진 ${i+1}`;
    container.appendChild(el);
  });
  if (digi.dataParsed) {
    const chip = document.createElement('div');
    chip.className = 'rp-ai-datachip';
    chip.innerHTML = `<strong>${esc(digi.dataParsed.title || '데이터 파일')}</strong><span>온도·시간 기준</span>`;
    container.appendChild(chip);
  }
}

/* ════════ 데이터 파일 파싱 (.alog / .csv / .json / .xlsx) ════════ */
function parseDataFileAsync(file, cb) {
  const isXlsx = /\.(xlsx|xls)$/i.test(file.name);
  const reader = new FileReader();
  reader.onload = e => {
    try {
      let parse;
      if (isXlsx) parse = parseXlsxProfile(e.target.result, file.name);
      else if (/\.(alog|json)$/i.test(file.name)) parse = parseArtisanAlog(e.target.result, file.name);
      else parse = parseCsvProfile(e.target.result, file.name);
      cb(parse, null);
    } catch (err) {
      cb(null, err);
    }
  };
  reader.onerror = () => cb(null, new Error('파일을 읽지 못했습니다.'));
  if (isXlsx) reader.readAsArrayBuffer(file);
  else reader.readAsText(file, 'utf-8');
}

function parseArtisanAlog(text, filename) {
  // Artisan .alog는 표준 JSON이거나 Python 스타일(단따옴표, None, True/False)일 수 있음
  let d;
  try {
    d = JSON.parse(text);
  } catch {
    const cleaned = text
      .replace(/'/g, '"')
      .replace(/\bNone\b/g, 'null')
      .replace(/\bTrue\b/g, 'true')
      .replace(/\bFalse\b/g, 'false');
    d = JSON.parse(cleaned);
  }

  const timex = (d.timex || []).map(Number);
  // Artisan 기본: temp1=ET, temp2=BT
  const rawBt = (d.temp2 || d.BT || []).map(Number);
  const rawEt = (d.temp1 || d.ET || []).map(Number);

  if (timex.length < 2 || rawBt.length < 2) throw new Error('BT 데이터를 찾지 못했습니다.');

  const btPts = timex.map((t, i) => ({ t, bt: rawBt[i] })).filter(p => !isNaN(p.bt) && p.bt > 10);
  const etPts = rawEt.length
    ? timex.map((t, i) => ({ t, bt: rawEt[i] })).filter(p => !isNaN(p.bt) && p.bt > 10)
    : [];

  const dropT = btPts[btPts.length - 1].t;
  const evTimes = { charge: 0, drop: dropT };

  // TP
  if (d.TP_idx != null && timex[d.TP_idx] != null) evTimes.tp = timex[d.TP_idx];

  // specialevents 배열로 이벤트 추출
  const evIdxs = d.specialevents || [];
  const evStrs = d.specialeventsStrings || [];
  evIdxs.forEach((idx, i) => {
    const label = (evStrs[i] || '').toUpperCase().replace(/\s+/g, '');
    const t = timex[idx];
    if (t == null) return;
    if (label.includes('DRYE') || label.includes('DRYEND')) evTimes.dry = t;
    else if (label === 'FCS' || label.includes('FCSTART') || label.includes('FIRSTCRACKSTART')) evTimes.fcs = t;
    else if (label === 'FCE' || label.includes('FCEND') || label.includes('FIRSTCRACKEND')) evTimes.fce = t;
    else if (label === 'DROP' || label.includes('SCO')) evTimes.drop = t;
    else if (label === 'TP' || label.includes('TURNING')) evTimes.tp = t;
  });

  // 직접 시간값 필드 (일부 버전)
  ['DRYe','FCs','FCe'].forEach(k => {
    if (d[k] != null && d[k] > 0) {
      const map = { DRYe:'dry', FCs:'fcs', FCe:'fce' };
      evTimes[map[k]] = +d[k];
    }
  });

  return {
    btPts, etPts, evTimes,
    dropT: evTimes.drop,
    title: d.title || d.name || filename.replace(/\.[^.]+$/, ''),
    ambient_temp: d.ambient != null ? +d.ambient : null,
    ambient_humidity: d.humidity != null ? +d.humidity : null,
  };
}

function parseCsvProfile(text, filename) {
  const lines = text.split(/\r?\n/).filter(l => l.trim());
  if (lines.length < 2) throw new Error('CSV 데이터가 너무 짧습니다.');
  // 구분자 자동 감지: 헤더(문자 포함) 행에서 가장 많은 컬럼을 만드는 문자
  const probe = lines.find(l => /[a-z가-힣]/i.test(l)) || lines[0];
  let sep = ',', best = 0;
  [',', ';', '\t'].forEach(c => { const n = probe.split(c).length; if (n > best) { best = n; sep = c; } });
  const rows = lines.map(l => l.split(sep));
  return parseRows(rows, filename);
}

function parseXlsxProfile(arrayBuffer, filename) {
  if (typeof XLSX === 'undefined') throw new Error('엑셀 파서를 불러오지 못했습니다. 새로고침 후 다시 시도하세요.');
  const wb = XLSX.read(new Uint8Array(arrayBuffer), { type: 'array' });
  const sheet = wb.Sheets[wb.SheetNames[0]];
  if (!sheet) throw new Error('엑셀에 시트가 없습니다.');
  const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: false, defval: '' });
  return parseRows(rows, filename);
}

/* 행 배열(셀 배열의 배열) → 프로파일 파싱. CSV·엑셀 공용 */
function parseRows(rows, filename) {
  rows = (rows || []).filter(r => r && r.some(c => String(c).trim() !== ''));
  if (rows.length < 3) throw new Error('데이터 행이 너무 적습니다.');

  // 헤더 행: 문자(영문/한글)가 포함된 첫 행
  let hdr = 0;
  for (let i = 0; i < Math.min(6, rows.length); i++) {
    if (rows[i].some(c => /[a-z가-힣]/i.test(String(c)))) { hdr = i; break; }
  }
  const cols = rows[hdr].map(c => String(c).trim().replace(/^"|"$/g, '').toLowerCase());

  // IKAWA 열풍식 로스터 CSV 감지 (구형: 'exaust temp'(원문 오타) / 신형: 'temp above')
  if (cols.includes('exaust temp') || cols.includes('temp above'))
    return parseIkawaRows(rows, hdr, cols, filename);

  // 온도 컬럼은 RoR·히터·비율 컬럼과 혼동되면 안 됨 → 제외 패턴
  const isRate = c => /ror|rate|히터|heater|비율|출력|파워|power|%/.test(c);
  const findCol = (...patterns) => cols.findIndex(c => patterns.some(p => p.test(c)));
  const findTemp = (...patterns) => cols.findIndex(c => !isRate(c) && patterns.some(p => p.test(c)));

  const tIdx   = findCol(/^(time|t|seconds?|sec|zeit|시간|시각)$/, /time.*sec/, /^hh:mm:ss/, /경과|시간|시각/);
  // BT = 원두 표면(bean surface) — 로스팅 레벨을 결정하는 온도
  const btIdx  = findTemp(/^(bt|bean.?temp|temp2|beansurface|bohnentemp)$/, /^bean/, /temp.*2/, /원두.?표면|원두|표면/);
  // ET = 내부/드럼 환경 온도
  const etIdx  = findTemp(/^(et|env.?temp|temp1|drum|internal|trommeltemp)$/, /temp.*1/, /내부/, /드럼.?표면|드럼/);
  const agitIdx = findCol(/^(agit|agitation|교반|stir)$/, /교반/);
  const noteIdx = findCol(/^(비고|remark|note|event|이벤트|메모|comment)$/, /비고|remark|event|이벤트/);
  const fcsIdx  = findCol(/^(fc.?start|first.?crack.?s|fcs|1차.?크랙.?시작)$/);
  const dropIdx = findCol(/^(drop|sco|ende|배출)$/);

  if (tIdx === -1) throw new Error(`시간(Time) 컬럼을 찾지 못했습니다. (헤더: ${cols.join(', ')})`);
  if (btIdx === -1) throw new Error(`BT(원두표면) 컬럼을 찾지 못했습니다. (헤더: ${cols.join(', ')})`);

  const parseTime = raw => {
    const s = String(raw).replace(/\s+/g, '');  // "00 : 00" → "00:00"
    if (s.includes(':')) return s.split(':').reverse().reduce((acc, v, j) => acc + (+v) * Math.pow(60, j), 0);
    return parseFloat(s);
  };

  // 비고(remark) 텍스트에서 이벤트 시각 추출
  const noteEvent = (txt, t) => {
    const s = String(txt).toLowerCase().replace(/\s+/g, '');
    if (/(t\.?p|turning|터닝|터닝포인트)/.test(s)) evTimes.tp = t;
    else if (/(1st|firstcrack|fc(s|start)?|1차|1차크랙)/.test(s)) { if (evTimes.fcs == null) evTimes.fcs = t; }
    else if (/(2nd|secondcrack|sc(e|start)?|2차|2차크랙)/.test(s)) { if (evTimes.fce == null) evTimes.fce = t; }
    else if (/(dryend|dry|건조)/.test(s)) evTimes.dry = t;
    else if (/(drop|배출|out|discharge)/.test(s)) evTimes.drop = t;
  };

  const btPts = [], etPts = [], agitPts = [];
  const evTimes = { charge: 0 };

  for (let i = hdr + 1; i < rows.length; i++) {
    const vals = rows[i].map(v => String(v).trim().replace(/^"|"$/g, ''));
    const t = parseTime(vals[tIdx] || '');
    const bt = parseFloat(vals[btIdx]);
    if (isNaN(t) || isNaN(bt) || bt <= 0) continue;
    btPts.push({ t, bt });
    if (etIdx !== -1) {
      const et = parseFloat(vals[etIdx]);
      if (!isNaN(et) && et > 0) etPts.push({ t, bt: et });
    }
    if (agitIdx !== -1) {
      const ag = parseFloat(vals[agitIdx]);
      if (!isNaN(ag)) agitPts.push({ t, v: ag });
    }
    if (noteIdx !== -1 && vals[noteIdx]) noteEvent(vals[noteIdx], t);
    if (fcsIdx !== -1 && vals[fcsIdx] && parseFloat(vals[fcsIdx]) > 0 && evTimes.fcs == null) evTimes.fcs = t;
    if (dropIdx !== -1 && vals[dropIdx] && parseFloat(vals[dropIdx]) > 0) evTimes.drop = t;
  }

  if (btPts.length < 2) throw new Error('유효한 BT 포인트가 부족합니다.');
  if (!evTimes.drop) evTimes.drop = btPts[btPts.length - 1].t;

  // 교반 컬럼이 있으면 변화 지점만 step 포인트로 압축
  let agitSorted = null;
  if (agitPts.length) {
    agitSorted = [];
    agitPts.forEach(p => {
      if (!agitSorted.length || agitSorted[agitSorted.length - 1].v !== p.v) agitSorted.push(p);
    });
  }

  return {
    btPts, etPts, evTimes, dropT: evTimes.drop, agitSorted,
    title: filename.replace(/\.[^.]+$/, ''), ambient_temp: null, ambient_humidity: null,
    // Stronghold Boost 엑셀은 '원두 표면 온도'·'할로겐 히터' 컬럼을 가진다
    machine: cols.some(c => /원두\s*표면/.test(c)) && cols.some(c => /할로겐/.test(c)) ? 'S7X' : null,
  };
}

/* ── IKAWA 열풍식 로스터 CSV 전용 파서 ──
   Artisan ikawa.py와 동일한 규칙:
   - BT 대용 = 배기온도('exaust temp' 구형 / 'temp above' 신형), ET = 유입('inlet temp'/'temp below')
   - time 컬럼 무시, 1행 = 1초 (행 인덱스가 시간)
   - state: 'doser open' → 투입(CHARGE), 'cooling' → 배출(DROP)
   - adfc_timestamp: 1차 크랙 자동감지 시각(투입 후 초)
   - 팬 %('fan set (%)'/'fan set')를 0–10 스케일로 변환해 교반 슬롯에 표시 */
function parseIkawaRows(rows, hdr, cols, filename) {
  const idx = n => cols.indexOf(n);
  const btIdx  = idx('exaust temp') !== -1 ? idx('exaust temp') : idx('temp above');
  const etIdx  = idx('inlet temp')  !== -1 ? idx('inlet temp')  : idx('temp below');
  const fanIdx = idx('fan set (%)') !== -1 ? idx('fan set (%)') : idx('fan set');
  const spIdx  = idx('temp set') !== -1 ? idx('temp set') : idx('setpoint');  // 목표(setpoint) 온도
  const stateIdx = idx('state');
  const adfcIdx  = cols.findIndex(c => c.includes('adfc'));

  const timeIdx = idx('time');

  // 행 파싱: state로 투입/배출 '행 인덱스'를 잡는다 (예열 구간 제외용)
  let chargeRow = null, dropRow = null, adfc = null;
  const raw = [];
  for (let i = hdr + 1; i < rows.length; i++) {
    const vals = rows[i].map(v => String(v).trim().replace(/^"|"$/g, ''));
    const st = stateIdx !== -1 ? (vals[stateIdx] || '').toLowerCase() : '';
    const rec = {
      row: raw.length,
      time: timeIdx !== -1 ? parseFloat(vals[timeIdx]) : NaN,
      bt:  btIdx  !== -1 ? parseFloat(vals[btIdx])  : NaN,
      et:  etIdx  !== -1 ? parseFloat(vals[etIdx])  : NaN,
      fan: fanIdx !== -1 ? parseFloat(vals[fanIdx]) : NaN,
      sp:  spIdx  !== -1 ? parseFloat(vals[spIdx])  : NaN,
    };
    raw.push(rec);
    if (chargeRow == null && st.includes('doser open')) chargeRow = rec.row;
    if (dropRow == null && st.includes('cooling')) dropRow = rec.row;
    if (adfcIdx !== -1 && vals[adfcIdx] && parseFloat(vals[adfcIdx]) > 0) adfc = parseFloat(vals[adfcIdx]);
  }
  if (chargeRow == null) chargeRow = 0;
  if (dropRow == null) dropRow = raw.length - 1;
  if (dropRow <= chargeRow) throw new Error('IKAWA CSV에서 투입~배출 구간을 찾지 못했습니다.');

  // 시간축: time 컬럼이 유효하면 그대로 사용(신형은 샘플링 간격이 1초가 아님),
  // 없거나 증가하지 않으면 1행=1초 규칙(구형)으로 폴백
  const timeValid = timeIdx !== -1
    && !isNaN(raw[chargeRow].time) && !isNaN(raw[dropRow].time)
    && raw[dropRow].time > raw[chargeRow].time + 1;
  const t0 = timeValid ? raw[chargeRow].time : chargeRow;
  const tOf = r => timeValid ? r.time - t0 : r.row - chargeRow;
  const dropT = tOf(raw[dropRow]);

  const btPts = [], etPts = [], fanRaw = [], targetPts = [];
  raw.forEach(r => {
    if (r.row < chargeRow || r.row > dropRow) return;   // 예열·냉각 구간 제외
    const t = tOf(r);
    if (isNaN(t) || t < 0 || t > dropT) return;
    if (!isNaN(r.bt) && r.bt > 0) btPts.push({ t, bt: r.bt });
    if (!isNaN(r.et) && r.et > 0) etPts.push({ t, bt: r.et });
    if (!isNaN(r.fan)) fanRaw.push({ t, v: +(r.fan / 10).toFixed(1) }); // 팬% → 0–10
    if (!isNaN(r.sp) && r.sp > 0) targetPts.push({ t, bt: r.sp });      // 목표(setpoint) 곡선
  });
  if (btPts.length < 2) throw new Error('IKAWA CSV에서 배기 온도 데이터를 찾지 못했습니다.');

  const evTimes = { charge: 0, drop: dropT };
  if (adfc != null && adfc > 0 && adfc < dropT) evTimes.fcs = adfc;

  // 팬 변화 지점만 step 포인트로 압축
  const agitSorted = [];
  fanRaw.forEach(p => {
    if (!agitSorted.length || agitSorted[agitSorted.length - 1].v !== p.v) agitSorted.push(p);
  });

  return {
    btPts, etPts, evTimes, dropT, agitSorted: agitSorted.length ? agitSorted : null,
    targetPts: targetPts.length >= 2 ? targetPts : null,
    title: filename.replace(/\.[^.]+$/, ''), ambient_temp: null, ambient_humidity: null,
    machine: 'IKAWA', fluidBed: true,
  };
}

/* 파싱 결과(btPts/etPts/evTimes/dropT)로 wizardData 객체 생성.
   extra.agitSorted: 교반 step 포인트([{t,v}]) — AI 또는 데이터파일 출처
   extra.chargeTemp/dropTemp: 명시 온도(없으면 BT 곡선에서 보간) */
function buildWizardFromParse(parse, extra) {
  extra = extra || {};
  const { btPts, etPts, evTimes, dropT } = parse;

  const series = resample(btPts, 5, dropT);
  const times = series.map(s => s.t);
  const bts   = series.map(s => s.bt);
  const ror   = computeRoR(times, bts, 30);

  const ets   = etPts.length >= 2 ? resample(etPts, 5, dropT).map(s => s.bt) : [];
  const etRor = etPts.length >= 2 ? computeRoR(times, ets, 30) : [];
  const etDropTemp = etPts.length >= 2 ? +interp(etPts, dropT).toFixed(1) : null;

  // 목표(setpoint) 곡선: CSV의 setpoint 컬럼 우선, 없으면 사진에서 읽은 프로파일(extra)
  const targetSrc = (parse.targetPts && parse.targetPts.length >= 2) ? parse.targetPts
    : (extra.targetPts && extra.targetPts.length >= 2 ? extra.targetPts : null);
  const targets = targetSrc ? resample(targetSrc, 5, dropT).map(s => s.bt) : [];

  // 교반: 데이터 파일의 교반 컬럼(초 단위 정확값)을 최우선, 없을 때만 AI(사진) 보강값 사용
  const agitSrc = (parse.agitSorted && parse.agitSorted.length) ? parse.agitSorted
    : (extra.agitSorted && extra.agitSorted.length ? extra.agitSorted : null);
  const agits = agitSrc ? resampleStep(agitSrc, 5, dropT) : [];

  const chargeWeight = numOrNull('fChargeWeight');
  const dropWeight   = numOrNull('fDropWeight');
  const weightLoss   = (chargeWeight && dropWeight && chargeWeight > 0)
    ? +(((chargeWeight - dropWeight) / chargeWeight) * 100).toFixed(1) : null;

  // 투입온도: 사용자가 기본정보에서 직접 입력한 값을 최우선 사용(필수 입력).
  // 없을 때만 보정: 투입 시점엔 원두(BT)가 차갑고 환경(ET/드럼)이 뜨거우므로 높은 값 사용.
  const userCharge = numOrNull('fChargeTemp');
  let chargeTemp;
  if (userCharge != null) {
    chargeTemp = userCharge;
  } else if (extra.chargeTemp != null) {
    chargeTemp = extra.chargeTemp;
  } else {
    const btCharge = interp(btPts, 0);
    const etCharge = etPts.length >= 2 ? interp(etPts, 0) : null;
    chargeTemp = +(etCharge != null ? Math.max(btCharge, etCharge) : btCharge).toFixed(1);
  }
  const dropTemp   = extra.dropTemp   != null ? extra.dropTemp   : +interp(btPts, dropT).toFixed(1);
  const dtr = evTimes.fcs != null ? +(((dropT - evTimes.fcs) / dropT) * 100).toFixed(1) : null;
  const current = analyzeCurrentPoint(dropTemp, dtr, !!parse.fluidBed);

  return fillTurningPoint({
    bean_name:        $('fBeanName').value.trim() || parse.title || '',
    seller:           $('fSeller').value.trim(),
    roaster:          $('fRoaster').value.trim() || null,
    roast_date:       $('fRoastDate').value,
    ambient_temp:     numOrNull('fAmbientTemp') != null ? numOrNull('fAmbientTemp') : (parse.ambient_temp != null ? parse.ambient_temp : null),
    ambient_humidity: numOrNull('fAmbientHumidity') != null ? numOrNull('fAmbientHumidity') : (parse.ambient_humidity != null ? parse.ambient_humidity : null),
    memo:             $('fMemo').value.trim(),
    charge_temp: chargeTemp, drop_temp: dropTemp, total_time: dropT, dtr,
    current_roast_point: current ? current.key : null,
    time_series: times, bt_series: bts, et_series: ets, agitation_series: agits, ror, et_ror: etRor,
    et_drop_temp: etDropTemp, charge_weight: chargeWeight, drop_weight: dropWeight, weight_loss: weightLoss,
    events: evTimes,
    fluid_bed: !!parse.fluidBed, machine: parse.machine || null,
    target_series: targets,
  });
}

/* wizardData → STEP 3 화면 렌더 (지표·차트·타겟·피드백) */
function showWizardResult() {
  renderMetrics($('metricsRow'), wizardData);
  chartInstance = buildChart('roastChart',
    wizardData.time_series, wizardData.bt_series, wizardData.et_series || [],
    wizardData.agitation_series || [], wizardData.ror || [], wizardData.et_ror || [],
    wizardData.events, chartInstance, wizardData.target_series || []);
  $('chartTitle').textContent = wizardData.bean_name;
  selectedTarget = null;
  const renderTargets = () => renderTargetButtons($('targetBtns'), wizardData, key => {
    selectedTarget = key; renderTargets();
    renderFeedback($('feedbackPanel'), wizardData, key);
  }, selectedTarget);
  renderTargets();
  renderFeedback($('feedbackPanel'), wizardData, null);
  $('fcsInputRow').style.display = wizardData.events.fcs == null ? '' : 'none';
  showStep(3);
}

/* ════════ 누적 학습 기록 ════════
   분석할 때마다(저장 여부와 무관) roast-learn 함수로 비공개 스토리지에 기록한다.
   매주 roast-learning.yml 이 이 기록으로 기준값 재계산·판독 정확도 재측정·규칙 갱신을 한다.
   데이터 파일을 함께 올린 판독은 그 곡선이 정답이라 자동으로 검증 사례가 된다.
   실패해도 사용자 흐름은 막지 않는다. */
const LEARN_APP_VERSION = '2026-10-27';

function resampleForLog(pts, endT) {
  if (!pts || pts.length < 2 || !(endT > 0)) return null;
  return resample(pts, 5, endT).map(p => [p.t, p.bt]);
}

function logReading(kind, info) {
  try {
    const consent = !!($('learnConsent') && $('learnConsent').checked);
    const d = wizardData || {};
    const dp = digi.dataParsed;
    const reading = {
      app_version: LEARN_APP_VERSION,
      input_kind: kind,                                   // photo | photo+datafile | datafile
      screen_type: info.screenType || null,
      machine: info.machine || null,
      roaster_input: $('fRoaster').value.trim() || null,
      charge_weight: d.charge_weight ?? null,
      curve_source: info.curveSource || null,
      pixel: info.pix ? { ok: !!info.pix.ok, reason: info.pix.reason || null, max_res: info.pix.maxRes ?? null,
                          anchors: info.pix.anchorsUsed ?? null, time_ref: info.pix.timeRef || null } : null,
      ai_raw: info.result || null,
      result: { total_time: d.total_time, dtr: d.dtr, charge_temp: d.charge_temp, drop_temp: d.drop_temp,
                events: d.events, time_series: d.time_series, bt_series: d.bt_series, et_series: d.et_series,
                agitation_series: d.agitation_series, fluid_bed: !!d.fluid_bed },
      // 정답: 데이터 파일에서 읽은 곡선 (사진과 함께 올린 경우 그 사진의 판독 정답이 된다)
      truth: dp ? { source: dp.machine || 'datafile', bt: resampleForLog(dp.btPts, dp.dropT), et: resampleForLog(dp.etPts, dp.dropT),
                    agitation: dp.agitSorted ? dp.agitSorted.map(p => [p.t, p.v]) : null, events: dp.evTimes, drop_t: dp.dropT } : null,
    };
    // 사진은 동의했을 때만, 최대 2장·합계 약 6MB 이내로 보낸다
    let images = [];
    if (consent && kind !== 'datafile') {
      let total = 0;
      for (const im of digi.images.slice(0, 2)) {
        if (total + im.base64.length > 8_000_000) break;
        images.push({ base64: im.base64, media_type: im.mediaType }); total += im.base64.length;
      }
    }
    sb.functions.invoke('roast-learn', { body: { action: 'log', consent, reading, images } })
      .then(({ error }) => { if (error) console.warn('학습 기록 실패:', error.message || error); })
      .catch(e => console.warn('학습 기록 실패:', e));
  } catch (e) { console.warn('학습 기록 준비 실패:', e); }
}

/* 데이터 파일 단독 업로드 → 바로 결과 */
function applyParsedData(parse) {
  wizardData = buildWizardFromParse(parse);
  setCurveSource(wizardData, 'datafile');
  if (!$('fBeanName').value.trim() && parse.title) $('fBeanName').value = parse.title;
  fileDrop.style.display = 'none';
  $('aiPanel').style.display = 'none';
  digitizer.style.display = 'none';
  showWizardResult();
  logReading('datafile', { machine: parse.machine || null, screenType: null, curveSource: 'datafile' });
}

/* ════════ AI 자동 분석 ════════ */
function setAiStatus(state, msg) {
  const el = $('aiStatus');
  if (state === 'idle') {
    const hasImg = digi.images.length > 0;
    const hasData = !!digi.dataParsed;
    let msg;
    if (hasImg && hasData)
      msg = '데이터 파일의 정확한 <strong>온도·시간</strong> 위에, 사진에서 읽은 <strong>교반·이벤트</strong>를 보강해 통합합니다.';
    else if (hasImg)
      msg = 'AI가 BT·ET 곡선·교반·이벤트 마커를 자동으로 읽어 그래프를 생성합니다. 정확도를 높이려면 <strong>파일 추가</strong>로 엑셀·CSV도 함께 올려보세요.';
    else if (hasData)
      msg = '데이터 파일이 준비됐습니다. <strong>파일 추가</strong>로 사진을 올리면 교반·이벤트까지 통합할 수 있습니다.';
    else
      msg = '파일을 업로드하세요.';
    el.innerHTML = `<span class="rp-ai-msg">${msg}</span>`;
  } else if (state === 'loading') {
    el.innerHTML = '<span class="rp-ai-spinner"></span><span class="rp-ai-msg">AI가 프로파일을 분석 중입니다… (10~20초)</span>';
  } else if (state === 'error') {
    el.innerHTML = `<span class="rp-ai-err">${esc(msg || '분석 실패')}</span><span class="rp-ai-msg"> — 아래 수동 디지타이징을 이용하세요.</span>`;
  } else if (state === 'ok') {
    el.innerHTML = `<span class="rp-ai-ok">${esc(msg || '분석 완료')}</span>`;
  }
}

/* ── AI 자동 학습용 판독 흔적 보존 ──────────────────────────────
 * analyze-roast 가 읽어낸 원본은 마법사에서 사용자가 고치면 사라진다.
 * 하지만 "AI가 뭐라 읽었나" vs "사용자가 뭘 고쳤나" 의 차이가 곧 학습 신호다.
 * 여기서 wizardData 에 붙여두면 saveProfile() 이 DB에 함께 저장하고,
 * scripts/roast_feedback.py 가 기기별 오차 패턴을 뽑아 판독 규칙으로 되먹인다. */
/* 곡선이 어디서 왔는지: datafile(원본 수치) · pixel(사진에서 픽셀로 추출, 검증된 화면) · ai(AI가 눈으로 읽음).
   저장할 때는 ai_raw._site 에 함께 남겨, 저장된 프로파일을 다시 열어도 판정 신뢰도를 알 수 있게 한다. */
function setCurveSource(d, src) {
  d.curve_source = src;
  if (d.ai_raw) d.ai_raw = Object.assign({}, d.ai_raw, { _site: Object.assign({}, d.ai_raw._site, { curve_source: src }) });
}
function curveSourceOf(d) {
  return d.curve_source || (d.ai_raw && d.ai_raw._site && d.ai_raw._site.curve_source) || null;
}

function attachAiTrace(result, inputKind) {
  if (!wizardData || !result) return;
  wizardData.ai_raw = result;
  wizardData.ai_confidence = result.confidence || null;
  wizardData.ai_input_kind = inputKind;
  // 프롬프트가 notes 에 'machine: XXX' 형태로 판독 기기를 적도록 되어 있다.
  const m = /machine\s*:\s*([^.,;\n]+)/i.exec(result.notes || '');
  wizardData.ai_machine = m ? m[1].trim() : null;
}

/* ════════ 하이브리드 판독 보조 ════════ */

/* AI 판독 결과와 사용자가 입력한 로스팅기로 화면 종류·기기를 정한다.
   screenType은 roast-pixel.js 템플릿 키(boost_web / ikawa_app) 또는 그 밖의 값. */
function detectMachineFromScan(result, roasterText) {
  const st = String(result.screen_type || '').toLowerCase();
  const text = `${roasterText || ''} ${result.notes || ''}`;
  if (st === 'ikawa_app' || /ikawa|이카와/i.test(text))
    return { screenType: st || 'ikawa_app', name: 'IKAWA', fluidBed: true };
  if (st === 'boost_web' || st === 'roastware_device' || /boost|stronghold|s7x|스트롱/i.test(text))
    return { screenType: st || 'boost_web', name: 'S7X', fluidBed: false };
  return { screenType: st || 'other', name: null, fluidBed: detectFluidBed(roasterText) === true };
}

/* 업로드한 사진에서 곡선을 픽셀로 직접 뽑는다(roast-pixel.js). 첫 성공 결과를 돌려준다. */
async function pixelExtractFromImages(screenType, result, dropT, anchorsBt, anchorsEt) {
  if (typeof RoastPixel === 'undefined') return null;
  const colors = result.series_colors || {};
  if (!RoastPixel.TEMPLATES[screenType] && !RoastPixel.hexToRgb(colors.bt))
    return { ok: false, reason: '곡선 색 정보 없음' };
  let last = { ok: false, reason: '이미지 없음' };
  for (const im of digi.images) {
    try {
      const imgData = await imageDataFromUrl(im.dataUrl, 2600);
      const r = RoastPixel.extract(imgData, { screenType, colors, dropT, anchorsBt, anchorsEt });
      if (r.ok) return r;
      last = r;
    } catch (e) { last = { ok: false, reason: '이미지 처리 실패' }; }
  }
  return last;
}

function imageDataFromUrl(dataUrl, maxSide) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
      const w = Math.round(img.naturalWidth * k), h = Math.round(img.naturalHeight * k);
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      const cx = c.getContext('2d', { willReadFrequently: true });
      cx.drawImage(img, 0, 0, w, h);
      resolve(cx.getImageData(0, 0, w, h));
    };
    img.onerror = reject;
    img.src = dataUrl;
  });
}

/* AI 판독 결과에서 곡선과 텍스트 앵커(화면에 적힌 정확한 값)를 꺼낸다.
   labeled_points: 새 포맷 { time_sec, temp_celsius, curve } 또는 구 배열 포맷 모두 허용.
   scripts/roast_pixel_eval.js 가 판독 벤치마크에서 같은 함수를 쓴다. */
function aiAnchors(result) {
  const lp = result.labeled_points || [];
  const anchorsBt = lp.filter(p => p.curve === 'BT' || Array.isArray(p))   // BT 레이블만 BT 곡선에 반영
    .map(p => Array.isArray(p) ? { t: +p[0], T: +p[1] } : { t: +p.time_sec, T: +p.temp_celsius });
  const anchorsEt = lp.filter(p => !Array.isArray(p) && p.curve === 'ET')
    .map(p => ({ t: +p.time_sec, T: +p.temp_celsius }));
  const evDrop = result.events && typeof result.events.drop === 'number' ? +result.events.drop
    : (result.total_time_sec ? +result.total_time_sec : null);
  if (evDrop && result.drop_temp != null && !anchorsBt.some(a => Math.abs(a.t - evDrop) < 2))
    anchorsBt.push({ t: evDrop, T: +result.drop_temp });
  return {
    rawCurve: (result.bt_curve || []).map(([t, bt]) => ({ t: +t, bt: +bt })),
    rawEt: (result.et_curve || []).map(([t, bt]) => ({ t: +t, bt: +bt })),
    evDrop, anchorsBt, anchorsEt,
  };
}

/* AI가 눈으로 읽은 곡선을 텍스트 앵커(정확한 값)에 맞춘다. 앵커에서의 차이를 앵커 사이에
   직선으로 이어 곡선 전체를 함께 옮기므로, 앵커 한 점만 끼워 넣을 때 생기던 계단(→ 가짜 RoR
   크래시·플릭)이 생기지 않는다. 첫 앵커 앞·마지막 앵커 뒤는 그 앵커의 차이를 유지한다. */
function anchorBlend(pts, anchors) {
  const curve = (pts || []).filter(p => isFinite(p.t) && isFinite(p.bt)).sort((a, b) => a.t - b.t);
  const anc = (anchors || []).filter(a => isFinite(a.t) && isFinite(a.T)).sort((a, b) => a.t - b.t);
  if (curve.length < 2) return anc.map(a => ({ t: a.t, bt: a.T }));
  if (!anc.length) return curve;
  const offs = anc.map(a => ({ t: a.t, d: a.T - interp(curve, a.t) }));
  const offAt = t => {
    if (t <= offs[0].t) return offs[0].d;
    if (t >= offs[offs.length - 1].t) return offs[offs.length - 1].d;
    for (let i = 0; i < offs.length - 1; i++)
      if (t >= offs[i].t && t <= offs[i + 1].t)
        return offs[i].d + (offs[i + 1].d - offs[i].d) * (t - offs[i].t) / (offs[i + 1].t - offs[i].t || 1);
    return 0;
  };
  const out = curve.map(p => ({ t: p.t, bt: +(p.bt + offAt(p.t)).toFixed(1) }));
  for (const a of anc) if (!out.some(p => Math.abs(p.t - a.t) < 0.5)) out.push({ t: a.t, bt: a.T });
  return out.sort((a, b) => a.t - b.t);
}

async function autoScan() {
  if (!digi.images.length) { alert('이미지를 먼저 업로드해 주세요.'); return; }
  $('btnAutoScan').disabled = true;
  setAiStatus('loading');
  digitizer.style.display = 'none';

  try {
    const { data, error } = await sb.functions.invoke('analyze-roast', {
      body: {
        images: digi.images.map(img => ({ base64: img.base64, media_type: img.mediaType })),
      }
    });

    if (error) {
      // edge function not deployed → FunctionsHttpError or FunctionsRelayError
      const msg = error.message || String(error);
      if (msg.includes('Failed to fetch') || msg.includes('relay') || msg.includes('404') || msg.includes('not found')) {
        throw new Error('Edge Function이 아직 배포되지 않았습니다. Supabase 대시보드에서 배포해 주세요.');
      }
      throw new Error(msg);
    }
    if (data?.error) throw new Error(data.error);

    const result = data;

    // AI 결과 → wizardData 구성
    const { rawCurve, rawEt, evDrop, anchorsBt, anchorsEt } = aiAnchors(result);
    const rawAgit  = (result.agitation  || []).map(([t, v])  => ({ t: +t, v: +v  }));

    // 화면 종류·기기 판별 (AI 판독 + 사용자가 입력한 로스팅기)
    const machine = detectMachineFromScan(result, $('fRoaster').value);

    // 곡선: ① 픽셀 직접 추출(정확) → 실패하면 ② AI 판독 곡선을 앵커에 맞춰 부드럽게 보정
    const pix =(evDrop && !digi.dataParsed) ? await pixelExtractFromImages(machine.screenType, result, evDrop, anchorsBt, anchorsEt) : null;

    let curve, etCurve, curveSource;
    if (pix && pix.ok) {
      curve = pix.btPts;
      etCurve = pix.etPts.length >= 2 ? pix.etPts : anchorBlend(rawEt, anchorsEt);
      if (pix.agitSorted && pix.agitSorted.length) rawAgit.splice(0, rawAgit.length, ...pix.agitSorted);
      curveSource = `픽셀 추출(앵커 ${pix.anchorsUsed}개, 오차 ${pix.maxRes.toFixed(1)}°C)`;
    } else {
      curve = anchorBlend(rawCurve, anchorsBt);
      etCurve = anchorBlend(rawEt, anchorsEt);
      curveSource = 'AI 판독' + (pix && pix.reason ? `(픽셀 추출 불가: ${pix.reason})` : '');
    }

    const hasData = !!digi.dataParsed;
    if (curve.length < 2 && !hasData) throw new Error('BT 곡선 데이터를 추출하지 못했습니다. 이미지를 더 선명하게 캡처해 보세요.');

    const evRaw = result.events || {};
    const dropT = typeof evRaw.drop === 'number' ? +evRaw.drop
      : result.total_time_sec ? +result.total_time_sec
      : (curve.length ? curve[curve.length - 1].t : 0);
    if (dropT <= 0 && !hasData) throw new Error('배출 시간을 읽지 못했습니다.');

    const evTimes = {};
    ['charge','tp','dry','fcs','fce','drop'].forEach(k => {
      if (evRaw[k] != null) evTimes[k] = +evRaw[k];
    });
    evTimes.charge = 0;
    // 픽셀 곡선이 있으면 터닝포인트는 곡선 최저점(투입 후 150초 안)에서 잡는다.
    // S7X는 Boost가 내부 온도로 터닝포인트를 정의하고 타임라인 텍스트 값이 정확해 그대로 둔다.
    if (pix && pix.ok && machine.name !== 'S7X') {
      const early = curve.filter(p => p.t > 0 && p.t <= 150);
      if (early.length) evTimes.tp = early.reduce((m, p) => p.bt < m.bt ? p : m).t;
    }

    // 교반: AI step 포인트
    const agitSorted = rawAgit.sort((a, b) => a.t - b.t);

    // 목표 프로파일(로스팅 전 계획, Edit Points 화면 등)
    const targetPts = ((result.target_profile && result.target_profile.temp_points) || [])
      .map(p => ({ t: +p[0], bt: +p[1] }))
      .filter(p => !isNaN(p.t) && !isNaN(p.bt) && p.bt > 0)
      .sort((a, b) => a.t - b.t);

    if (hasData) {
      // ── 통합: 데이터 파일(온도·시간) 권위 + 사진(교반·누락 이벤트) 보강 ──
      const dp = digi.dataParsed;
      const mergedEvents = Object.assign({}, dp.evTimes);
      // 데이터에 없는 이벤트만 AI 값으로 채움 (범위 검증)
      ['tp','dry','fcs','fce'].forEach(k => {
        if (mergedEvents[k] == null && evTimes[k] != null && evTimes[k] > 0 && evTimes[k] < dp.dropT)
          mergedEvents[k] = evTimes[k];
      });
      const mergedParse = Object.assign({}, dp, { evTimes: mergedEvents });
      // 교반: 데이터파일 교반 컬럼(정확)을 최우선, 없을 때만 사진값 (buildWizardFromParse가 처리)
      // 목표 곡선: CSV setpoint 우선, 없으면 사진의 프로파일 포인트
      const extra = {};
      if (agitSorted.length) extra.agitSorted = agitSorted;
      if (targetPts.length >= 2) extra.targetPts = targetPts;
      wizardData = buildWizardFromParse(mergedParse, extra);

      // AI 자동 학습용: 사용자가 마법사에서 고치기 **전**의 AI 원본 판독을 보존한다.
      // 이 값과 최종 저장값의 차이가 유일한 학습 신호다 (scripts/roast_feedback.py 가 분석).
      attachAiTrace(result, 'photo+datafile');
      setCurveSource(wizardData, 'datafile');

      const conf = result.confidence || 'medium';
      const confTxt = conf === 'high' ? '높음' : conf === 'medium' ? '보통' : '낮음';
      const agitFromData = dp.agitSorted && dp.agitSorted.length;
      const agitNote = (wizardData.agitation_series && wizardData.agitation_series.length)
        ? (agitFromData ? '교반=데이터파일' : '교반=사진') : '교반 없음';
      setAiStatus('ok', `통합 완료 · 온도/시간=데이터파일, ${agitNote}, 이벤트=보강(${confTxt})`);
    } else {
      // ── 사진 단독 ──
      const chargeTemp = result.charge_temp != null ? +result.charge_temp : +interp(curve, 0).toFixed(1);
      const dropTemp   = result.drop_temp   != null ? +result.drop_temp   : +interp(curve, dropT).toFixed(1);
      wizardData = buildWizardFromParse(
        { btPts: curve, etPts: etCurve, evTimes, dropT, title: '', ambient_temp: null, ambient_humidity: null,
          fluidBed: machine.fluidBed, machine: machine.name },
        { agitSorted, chargeTemp, dropTemp, targetPts: targetPts.length >= 2 ? targetPts : undefined }
      );

      attachAiTrace(result, 'photo');
      setCurveSource(wizardData, pix && pix.ok ? 'pixel' : 'ai');

      const conf = result.confidence || 'medium';
      const confTxt = conf === 'high' ? '높음' : conf === 'medium' ? '보통' : '낮음';
      const notes = result.notes ? ` · ${result.notes}` : '';
      setAiStatus('ok', `분석 완료 · 곡선=${curveSource}${machine.name ? ' · 기기=' + machine.name : ''} (신뢰도: ${confTxt})`);
    }

    showWizardResult();
    logReading(digi.dataParsed ? 'photo+datafile' : 'photo',
      { result, pix, machine: machine.name, screenType: machine.screenType, curveSource });

  } catch (err) {
    console.error('AI scan error:', err);
    setAiStatus('error', err.message);
    digitizer.style.display = '';
  } finally {
    $('btnAutoScan').disabled = false;
  }
}

/* ════════ 1차 크랙 수동 입력 ════════ */
function applyManualFcs() {
  if (!wizardData) return;
  const raw = $('fcsManualInput').value.trim();
  const sec = parseTimeStr(raw);
  if (!sec || sec <= 0 || sec >= wizardData.total_time) {
    $('fcsManualInput').style.borderColor = 'var(--red)'; return;
  }
  $('fcsManualInput').style.borderColor = '';
  wizardData.events.fcs = sec;
  wizardData.dtr = +(((wizardData.total_time - sec) / wizardData.total_time) * 100).toFixed(1);
  const pt = analyzeCurrentPoint(wizardData.drop_temp, wizardData.dtr, wizardData.fluid_bed);
  if (pt) wizardData.current_roast_point = pt.key;
  $('fcsInputRow').style.display = 'none';
  renderMetrics($('metricsRow'), wizardData);
  chartInstance = buildChart('roastChart',
    wizardData.time_series, wizardData.bt_series, wizardData.et_series||[],
    wizardData.agitation_series||[], wizardData.ror||[], wizardData.et_ror||[],
    wizardData.events, chartInstance);
  const renderTargets = () => renderTargetButtons($('targetBtns'), wizardData, (key) => {
    selectedTarget = key; renderTargets();
    renderFeedback($('feedbackPanel'), wizardData, key);
  }, selectedTarget);
  renderTargets();
  renderFeedback($('feedbackPanel'), wizardData, selectedTarget);
}

function armMode(mode, btn) {
  digi.mode = (digi.mode===mode) ? null : mode;
  document.querySelectorAll('.rp-cal-btn,.rp-event-btn').forEach(b => b.classList.remove('armed'));
  if (digi.mode && btn) btn.classList.add('armed');
  $('digiHelp').innerHTML = digi.mode
    ? `<strong>${modeLabel(digi.mode)}</strong> 모드: 그래프 위 해당 지점을 클릭하세요.`
    : '먼저 <strong>축 보정</strong>을 한 뒤, 곡선 위 <strong>이벤트 포인트</strong>를 찍어주세요.';
}

function modeLabel(m) {
  return { 'cal-x1':'시간축 점1','cal-x2':'시간축 점2','cal-y1':'온도축 점1','cal-y2':'온도축 점2',
    'ev-charge':'투입','ev-tp':'터닝포인트','ev-dry':'건조종료','ev-fcs':'1차크랙 시작',
    'ev-fce':'1차크랙 종료','ev-drop':'배출','curve':'곡선점 추가' }[m] || m;
}

function onCanvasClick(e) {
  if (!digi.img || !digi.mode) return;
  const rect = canvas.getBoundingClientRect();
  const px = (e.clientX - rect.left) * (canvas.width / rect.width);
  const py = (e.clientY - rect.top) * (canvas.height / rect.height);
  const m = digi.mode;
  if (m.startsWith('cal-')) digi.cal[m.slice(4)] = {px,py};
  else if (m==='curve') digi.curve.push({px,py});
  else if (m.startsWith('ev-')) digi.events[m.slice(3)] = {px,py};
  redraw(); updateMarks(); updateGenerateBtn();
}

function clearDigi() {
  digi.cal={x1:null,x2:null,y1:null,y2:null}; digi.events={}; digi.curve=[]; digi.mode=null;
  document.querySelectorAll('.rp-cal-btn,.rp-event-btn').forEach(b=>b.classList.remove('armed'));
  if (digi.img) { redraw(); updateMarks(); updateGenerateBtn(); }
}

function redraw() {
  if (!digi.img) return;
  ctx.clearRect(0,0,canvas.width,canvas.height);
  ctx.drawImage(digi.img, 0,0, canvas.width, canvas.height);
  // 보정점 (청록 십자)
  const calColors = {x1:'#06b6d4',x2:'#06b6d4',y1:'#a855f7',y2:'#a855f7'};
  for (const k in digi.cal) if (digi.cal[k]) drawCross(digi.cal[k], calColors[k], k.toUpperCase());
  // 곡선점
  digi.curve.forEach(p => drawDot(p, '#0ea5e9', 3));
  // 이벤트
  const evC = {charge:'#6366f1',tp:'#8b5cf6',dry:'#f59e0b',fcs:'#ef4444',fce:'#f97316',drop:'#16a34a'};
  const evL = {charge:'CH',tp:'TP',dry:'DRY',fcs:'FC',fce:'FCe',drop:'DROP'};
  for (const k in digi.events) drawDot(digi.events[k], evC[k], 6, evL[k]);
}
function drawCross(p,color,label){ ctx.strokeStyle=color; ctx.lineWidth=1.5; ctx.beginPath();
  ctx.moveTo(p.px-8,p.py); ctx.lineTo(p.px+8,p.py); ctx.moveTo(p.px,p.py-8); ctx.lineTo(p.px,p.py+8); ctx.stroke();
  ctx.fillStyle=color; ctx.font='bold 11px sans-serif'; ctx.fillText(label,p.px+9,p.py-4); }
function drawDot(p,color,r,label){ ctx.fillStyle=color; ctx.beginPath(); ctx.arc(p.px,p.py,r,0,7); ctx.fill();
  ctx.strokeStyle='#fff'; ctx.lineWidth=1.5; ctx.stroke();
  if(label){ ctx.fillStyle=color; ctx.font='bold 11px sans-serif'; ctx.fillText(label,p.px+8,p.py-6); } }

function updateMarks() {
  const setDot=(id,on)=>{ const el=$(id); if(el){el.textContent=on?'●':'○'; el.classList.toggle('set',on);} };
  setDot('calX1Dot',!!digi.cal.x1); setDot('calX2Dot',!!digi.cal.x2);
  setDot('calY1Dot',!!digi.cal.y1); setDot('calY2Dot',!!digi.cal.y2);
  const mk=(id,on)=>{ const el=$(id); if(el) el.textContent = on?'✓':''; };
  mk('mk-charge',!!digi.events.charge); mk('mk-tp',!!digi.events.tp); mk('mk-dry',!!digi.events.dry);
  mk('mk-fcs',!!digi.events.fcs); mk('mk-fce',!!digi.events.fce); mk('mk-drop',!!digi.events.drop);
  $('mk-curve').textContent = digi.curve.length ? `${digi.curve.length}점` : '';
}

function calReady() {
  return digi.cal.x1 && digi.cal.x2 && digi.cal.y1 && digi.cal.y2 &&
    $('calX1Val').value && $('calX2Val').value && $('calY1Val').value && $('calY2Val').value;
}
function updateGenerateBtn() {
  // 최소: 보정 4점+값, 투입, 배출
  const ok = calReady() && digi.events.charge && digi.events.drop;
  $('btnGenerate').disabled = !ok;
}
['calX1Val','calX2Val','calY1Val','calY2Val'].forEach(id =>
  document.addEventListener('input', e => { if(e.target.id===id) updateGenerateBtn(); }));

/* ════════ 좌표 변환 & 그래프 생성 ════════ */
function pxToTime(px){ const {x1,x2}=digi.cal; const v1=parseTimeStr($('calX1Val').value), v2=parseTimeStr($('calX2Val').value);
  return v1 + (px - x1.px) * (v2 - v1) / (x2.px - x1.px); }
function pyToTemp(py){ const {y1,y2}=digi.cal; const v1=parseFloat($('calY1Val').value), v2=parseFloat($('calY2Val').value);
  return v1 + (py - y1.py) * (v2 - v1) / (y2.py - y1.py); }

function parseTimeStr(s){ s=String(s).trim(); if(s.includes(':')){ const [m,sec]=s.split(':').map(Number); return (m||0)*60+(sec||0);} return parseFloat(s)||0; }

function generateProfile() {
  if (!calReady() || !digi.events.charge || !digi.events.drop) return;

  // 1) 모든 점을 (시간,온도)로 변환
  const raw = [];
  for (const k in digi.events) raw.push({ t: pxToTime(digi.events[k].px), bt: pyToTemp(digi.events[k].py), ev:k });
  digi.curve.forEach(p => raw.push({ t: pxToTime(p.px), bt: pyToTemp(p.py) }));

  // 2) 투입 기준 0초로 정렬
  const chargeT = pxToTime(digi.events.charge.px);
  raw.forEach(p => p.t -= chargeT);
  raw.sort((a,b) => a.t - b.t);

  // 이벤트 시간(초) 추출
  const evTimes = {};
  for (const k in digi.events) evTimes[k] = +(pxToTime(digi.events[k].px) - chargeT).toFixed(1);
  evTimes.charge = 0;

  const dropT = evTimes.drop;
  if (dropT <= 0) { alert('배출 시간이 투입보다 빠릅니다. 보정값을 확인하세요.'); return; }

  // 3) 곡선 점들만으로 BT 시계열 구성 (시간순, 중복 제거)
  const curvePts = raw.filter(p => p.t >= -1 && p.t <= dropT + 1);
  const dedup = [];
  curvePts.forEach(p => { if (!dedup.length || Math.abs(p.t - dedup[dedup.length-1].t) > 0.5) dedup.push(p); });
  if (dedup.length < 2) { alert('점이 부족합니다. 곡선점을 더 추가해 주세요.'); return; }

  // 4) 5초 간격 리샘플 + ROR
  const series = resample(dedup, 5, dropT);
  const times = series.map(s=>s.t), bts = series.map(s=>s.bt);
  const ror = computeRoR(times, bts, 30);

  // 5) 지표
  const userCharge = numOrNull('fChargeTemp');
  const chargeTemp = userCharge != null ? userCharge : +interp(dedup, 0).toFixed(1);
  const dropTemp = +interp(dedup, dropT).toFixed(1);
  const dtr = (evTimes.fcs!=null) ? +(((dropT - evTimes.fcs) / dropT) * 100).toFixed(1) : null;
  // 사진 클릭 경로는 그동안 사용자가 입력한 로스팅기를 읽지 않아서, 기기를 알 수 없었고
  // 열풍식에도 원두온도 기준 판정을 그대로 적용했다. 여기서 읽어 기기를 확정한다.
  const roasterText = $('fRoaster').value.trim();
  const fluidBed = detectFluidBed(roasterText);
  const current = analyzeCurrentPoint(dropTemp, dtr, fluidBed === true);

  const chargeWeight = numOrNull('fChargeWeight');
  const dropWeight = numOrNull('fDropWeight');
  const weightLoss = (chargeWeight && dropWeight && chargeWeight > 0)
    ? +(((chargeWeight - dropWeight) / chargeWeight) * 100).toFixed(1) : null;

  wizardData = {
    bean_name: $('fBeanName').value.trim(),
    seller: $('fSeller').value.trim(),
    roast_date: $('fRoastDate').value,
    ambient_temp: numOrNull('fAmbientTemp'),
    ambient_humidity: numOrNull('fAmbientHumidity'),
    memo: $('fMemo').value.trim(),
    roaster: roasterText || null,
    machine: roasterText || null,
    fluid_bed: fluidBed === true,
    charge_temp: chargeTemp, drop_temp: dropTemp, total_time: dropT, dtr,
    current_roast_point: current ? current.key : null,
    time_series: times, bt_series: bts, ror, et_ror: [], et_drop_temp: null,
    charge_weight: chargeWeight, drop_weight: dropWeight, weight_loss: weightLoss,
    events: evTimes,
  };
  fillTurningPoint(wizardData);   // evTimes 와 같은 객체라 아래 차트에도 표시된다

  // 6) STEP 3 렌더
  renderMetrics($('metricsRow'), wizardData);
  chartInstance = buildChart('roastChart', times, bts, [], [], ror, [], evTimes, chartInstance);
  $('chartTitle').textContent = wizardData.bean_name;
  selectedTarget = null;
  const renderTargets = () => renderTargetButtons($('targetBtns'), wizardData, (key) => {
    selectedTarget = key;
    renderTargets();
    renderFeedback($('feedbackPanel'), wizardData, key);
  }, selectedTarget);
  renderTargets();
  renderFeedback($('feedbackPanel'), wizardData, null);
  // fcs 없으면 수동 입력 행 표시
  $('fcsInputRow').style.display = wizardData.events.fcs == null ? '' : 'none';
  showStep(3);
}

function numOrNull(id){ const v=parseFloat($(id).value); return isNaN(v)?null:v; }

/* 리샘플: dedup [{t,bt}] (정렬됨) → step초 간격 0~endT */
function resample(pts, step, endT) {
  const out=[];
  for (let t=0; t<=endT+0.001; t+=step) out.push({ t:+t.toFixed(1), bt:+interp(pts,t).toFixed(1) });
  return out;
}
function interp(pts, t) {
  if (t<=pts[0].t) return pts[0].bt;
  if (t>=pts[pts.length-1].t) return pts[pts.length-1].bt;
  for (let i=0;i<pts.length-1;i++){ const a=pts[i],b=pts[i+1];
    if (t>=a.t && t<=b.t) return b.t===a.t ? a.bt : a.bt+(b.bt-a.bt)*(t-a.t)/(b.t-a.t); }
  return pts[pts.length-1].bt;
}
/* step 함수 리샘플: [{t,v}] → 5초 간격 값 배열 (계단 유지) */
function resampleStep(pts, step, endT) {
  const out = [];
  for (let t = 0; t <= endT + 0.001; t += step) {
    let val = pts[0].v;
    for (let i = 0; i < pts.length; i++) {
      if (pts[i].t <= t) val = pts[i].v; else break;
    }
    out.push(+val.toFixed(1));
  }
  return out;
}

function computeRoR(times, bts, span=30) {
  return times.map((t,i)=>{ if(i===0) return null;
    let k=i; while(k>0 && t-times[k] < span) k--;
    const dt=t-times[k]; if(dt<=0) return null;
    return +(((bts[i]-bts[k])/dt)*60).toFixed(2); });
}

/* ════════ 로스팅 포인트 분석 ════════ */
/* ── 열원 방식 판별 ────────────────────────────────────────────────
   사용자가 입력한 로스팅기 이름(자유 텍스트)에서 **열풍식(fluid-bed)** 여부를 가른다.
   열풍식은 원두 프로브가 없어 배출온도의 의미 자체가 달라서, 피드백 기준을 바꿔야 한다.

   ⚠️ 확인된 기기만 넣는다. 근거는 vault/raw/roast-profiles/machines/*.md 이고,
   현재 8대 중 열풍식으로 확인된 것은 IKAWA 뿐이다.
   (Loring 도 열풍이지만 드럼 안에 원두 프로브가 있어 배출 BT 가 존재한다 — 다른 범주다.)
   모르는 기기는 null(모름)을 돌려준다. 추측해서 false 로 단정하지 않는다. */
const FLUID_BED_PATTERNS = [/ikawa/i, /이카와/];

function detectFluidBed(roasterText) {
  const s = (roasterText || '').trim();
  if (!s) return null;                                   // 미입력 → 모름
  if (FLUID_BED_PATTERNS.some(re => re.test(s))) return true;
  return null;                                           // 목록에 없음 → 모름
}

/* 현재 로스팅 포인트 판정.

   ⚠️ fluidBed(열풍식)에서는 배출온도로 판정하지 않는다.
   ROAST_POINTS 의 dropMin/dropMax 는 **원두온도(BT) 기준** SCA 색도 값인데,
   IKAWA 같은 열풍식은 원두 프로브가 아예 없어서 우리가 'drop_temp' 로 들고 있는
   값이 실제로는 **배기(exhaust) 공기 온도**다. 이 둘을 같은 자로 재면 원리적으로
   맞을 수 없다 — 그런데도 기존 코드는 범위를 벗어나면 '가장 가까운 포인트'를
   돌려줘서, 열풍식 사용자에게 늘 그럴듯한(그러나 근거 없는) 판정을 내보냈다.

   DTR 은 시간 비율이라 열원 방식과 무관하므로 열풍식에서도 그대로 쓴다.
   DTR 도 없으면 null 을 돌려준다 — 틀린 판정보다 '판정 없음'이 낫다. */
function analyzeCurrentPoint(dropTemp, dtr, fluidBed) {
  if (!fluidBed && dropTemp!=null) {
    for (const p of ROAST_POINTS) if (dropTemp>=p.dropMin && dropTemp<=p.dropMax) return p;
    let best=null, bd=1e9;
    for (const p of ROAST_POINTS){ const mid=(p.dropMin+p.dropMax)/2, d=Math.abs(dropTemp-mid); if(d<bd){bd=d;best=p;} }
    return best;
  }
  if (dtr!=null) for (const p of ROAST_POINTS) if (dtr>=p.dtrMin && dtr<=p.dtrMax) return p;
  return null;
}

/* ════════ 지표 렌더 ════════ */
function renderMetrics(el, d) {
  const tp = turningPoint(d);
  const tpCmp = tp && tpVersusBaseline(tp, d);
  const cards = [
    { label:'총 시간', value: fmtTime(d.total_time), unit:'',
      cls: d.fluid_bed
        ? (d.total_time<150?'warn':d.total_time>720?'warn':'good')
        : (d.total_time<420?'warn':d.total_time>1200?'warn':'good') },
    { label:'DTR', value: d.dtr!=null? d.dtr.toFixed(1):'—', unit:'%',
      cls: d.dtr==null?'':d.dtr<dtrRange(pickBaseline(d))[0]?'bad':d.dtr>dtrRange(pickBaseline(d))[1]?'warn':'good' },
    { label:'투입온도', value: d.charge_temp ?? '—', unit:'°C', cls:'' },
    ...(tp ? [{ label: tpLabel(tp), value: fmtTime(tp.t), unit: `${tp.temp.toFixed(1)}°C`,
                cls: tpCmp ? (tpCmp.inRange ? 'good' : 'warn') : '' }] : []),
    { label: d.fluid_bed ? '배출(배기)' : '배출(BT)', value: d.drop_temp ?? '—', unit:'°C', cls:'' },
    ...(d.et_drop_temp != null ? [{ label:'배출(ET)', value: d.et_drop_temp, unit:'°C', cls:'' }] : []),
    ...(d.weight_loss != null ? [{ label:'무게 손실률', value: d.weight_loss.toFixed(1), unit:'%',
      cls: d.weight_loss < 12 ? 'warn' : d.weight_loss > 20 ? 'warn' : 'good' }] : []),
    dropSensorOffset(d)
      ? { label:'로스팅 포인트', value: '—', unit:'배출 센서 차이로 판정 안 함', cls:'' }
      : { label:'로스팅 포인트', value: d.current_roast_point || '—', unit:'', cls:'accent' },
  ];
  if (d.events && d.events.fcs!=null)
    cards.splice(2,0,{ label:'발달시간', value: fmtTime(d.total_time - d.events.fcs), unit:'', cls:'' });
  el.innerHTML = cards.map(c => `
    <div class="rp-metric ${c.cls}">
      <div class="rp-metric-label">${c.label}</div>
      <div class="rp-metric-value">${c.value}</div>
      <div class="rp-metric-unit">${c.unit}</div>
    </div>`).join('');
}

/* ════════ 차트 ════════ */
function buildChart(canvasId, times, bts, ets, agits, btRor, etRor, events, prev, targets) {
  if (prev) prev.destroy();
  const labels = times.map(t => fmtTime(t));

  const annotations = {};
  const evMap = [['charge','투입','#6366f1'],['tp','TP','#8b5cf6'],['dry','건조','#f59e0b'],
    ['fcs','1차크랙','#ef4444'],['fce','FC종료','#f97316'],['drop','배출','#16a34a']];
  evMap.forEach(([k,label,color]) => {
    if (events[k]==null) return;
    const idx = times.reduce((best,t,i)=> Math.abs(t-events[k])<Math.abs(times[best]-events[k])?i:best, 0);
    annotations['ev_'+k] = { type:'line', xMin:idx, xMax:idx, borderColor:color, borderWidth:1.5,
      borderDash:[4,3], label:{ display:true, content:label, position:'start', font:{size:10}, color, backgroundColor:'rgba(255,255,255,.85)' } };
  });

  const datasets = [];

  // 목표(setpoint) 곡선 — 회색 점선, 있을 때만
  if (targets && targets.length > 0)
    datasets.push({ label:'목표 (°C)', data:targets, borderColor:'#9ca3af',
      borderWidth:1.6, pointRadius:0, tension:.2, yAxisID:'yT', borderDash:[7,4], order:0 });

  // BT
  datasets.push({ label:'BT (°C)', data:bts, borderColor:'#e07b2a', backgroundColor:'rgba(224,123,42,.07)',
    borderWidth:2.5, pointRadius:0, tension:.35, yAxisID:'yT', order:1 });

  // ET (파란 점선, 있을 때만)
  if (ets && ets.length > 0)
    datasets.push({ label:'ET (°C)', data:ets, borderColor:'#60a5fa', backgroundColor:'rgba(96,165,250,.05)',
      borderWidth:1.8, pointRadius:0, tension:.35, yAxisID:'yT', borderDash:[5,3], order:2 });

  // BT ROR (초록 실선, 오른쪽 ROR 축)
  datasets.push({ label:'BT ROR (°C/min)', data:btRor, borderColor:'#22c55e', borderWidth:1.5,
    pointRadius:0, tension:.35, yAxisID:'yR', order:3 });
  // ET ROR (있을 때만, 연초록 점선)
  if (etRor && etRor.length > 0)
    datasets.push({ label:'ET ROR (°C/min)', data:etRor, borderColor:'#86efac', borderWidth:1.3,
      pointRadius:0, tension:.35, yAxisID:'yR', borderDash:[3,2], order:4, opacity:0.75 });

  // 교반 (보라 계단 라인, 있을 때만)
  if (agits && agits.length > 0)
    datasets.push({ label:'교반', data:agits, borderColor:'#a855f7', backgroundColor:'rgba(168,85,247,.08)',
      borderWidth:1.5, pointRadius:0, stepped:'before', yAxisID:'yG', fill:false, order:4 });

  const scales = {
    x:  { ticks:{ maxTicksLimit:12, font:{size:11} }, grid:{color:'rgba(0,0,0,.05)'} },
    yT: { type:'linear', position:'left',
          title:{display:true, text:'온도 (°C)', font:{size:11}},
          grid:{color:'rgba(0,0,0,.05)'} },
    yR: { type:'linear', position:'right',
          title:{display:true, text:'ROR (°C/min)', font:{size:11}},
          grid:{drawOnChartArea:false}, min:0, suggestedMax:30 },
  };

  if (agits && agits.length > 0) {
    scales.yG = { type:'linear', position:'right',
      title:{display:true, text:'교반', font:{size:11}, color:'#a855f7'},
      grid:{drawOnChartArea:false}, min:0, max:10,
      ticks:{ stepSize:1, color:'#a855f7', font:{size:10} },
      // ROR 축과 겹치지 않게 offset
      offset: true };
  }

  return new Chart($(canvasId), {
    type:'line',
    data:{ labels, datasets },
    options:{ responsive:true, maintainAspectRatio:false, interaction:{mode:'index',intersect:false},
      plugins:{ legend:{display:false}, annotation:{annotations},
        tooltip:{ callbacks:{ label:c=>`${c.dataset.label}: ${c.parsed.y?.toFixed(1) ?? '—'}` } } },
      scales }
  });
}

/* ════════ 타겟 포인트 버튼 ════════ */
function renderTargetButtons(el, d, onPick, selected) {
  el.innerHTML = '';
  const sensorOff = dropSensorOffset(d);
  ROAST_POINTS.forEach(p => {
    const btn = document.createElement('button');
    btn.className = 'rp-target-btn'
      + (!sensorOff && p.key===d.current_roast_point ? ' current' : '')
      + (p.key===selected ? ' active' : '');
    btn.innerHTML = `<span class="rp-target-ko">${p.key}</span>`
      + `<span class="rp-target-sub">${esc(p.en)} · Agtron ${p.agtron}</span>`;
    btn.title = `${p.en} · Agtron ${p.agtron} · 배출 ${p.dropMin}~${p.dropMax}°C · DTR ${p.dtrMin}~${p.dtrMax}%`;
    btn.addEventListener('click', () => onPick(p.key));
    el.appendChild(btn);
  });
  const note = document.createElement('span');
  note.style.cssText = 'font-size:11.5px;color:var(--text3);align-self:center;margin-left:4px';
  note.textContent = sensorOff ? '(이 기계는 배출 온도 센서 차이로 현재 포인트를 판정하지 않습니다)'
    : d.current_roast_point ? `(테두리 = 현재: ${d.current_roast_point})` : '';
  el.appendChild(note);
}

/* ════════ 피드백 엔진 ════════ */
function renderFeedback(el, d, targetKey) {
  let html = '';

  // 블록 1: 포인트 변경 가이드
  html += `<div class="rp-fb-block"><div class="rp-fb-block-title">로스팅 포인트 변경 가이드</div>`;
  if (!targetKey) {
    html += `<div class="rp-fb-empty">위에서 원하는 다음 로스팅 포인트를 선택하면 맞춤 가이드를 보여드립니다.</div>`;
  } else {
    html += `<div class="rp-fb-list">${pointChangeGuide(d, targetKey).map(fbItem).join('')}</div>`;
  }
  html += `</div>`;

  // 블록 2: 종합 분석
  html += `<div class="rp-fb-block"><div class="rp-fb-block-title">전체 종합 분석</div>`;
  html += `<div class="rp-fb-list">${comprehensiveAnalysis(d).map(item =>
    item._fcsInput ? renderFcsInlineItem(item) : fbItem(item)
  ).join('')}</div></div>`;

  // 블록 2-2: 내 Cropster 기록 기준 (본인이 올린 자료가 있고 로스팅기가 맞을 때만)
  const own = ownerAnalysis(d);
  if (own.length) html += `<div class="rp-fb-block"><div class="rp-fb-block-title">내 Cropster 기록 기준</div>` +
    `<div class="rp-fb-list">${own.map(fbItem).join('')}</div></div>`;

  // 블록 3: 같은 생두 이전 배치 비교 / 블록 4: 학습한 예측 (기준을 넘은 모델이 있을 때만)
  const same = sameBeanAnalysis(d);
  if (same.length) html += `<div class="rp-fb-block"><div class="rp-fb-block-title">같은 생두 이전 배치와 비교</div>` +
    `<div class="rp-fb-list">${same.map(fbItem).join('')}</div></div>`;
  const pred = brainPredictions(d);
  if (pred.length) html += `<div class="rp-fb-block"><div class="rp-fb-block-title">로스팅 AI 맛 예측</div>` +
    `<div class="rp-fb-list">${pred.map(fbItem).join('')}</div></div>`;

  el.innerHTML = html;

  // DTR 인라인 입력 이벤트 연결 (DTR 미계산일 때만 존재)
  const inlineApply = el.querySelector('#btnFcsInlineApply');
  if (inlineApply) {
    inlineApply.addEventListener('click', () => {
      const inp = el.querySelector('#fcsInlineInput');
      const sec = parseTimeStr(inp.value.trim());
      if (!sec || sec <= 0 || sec >= d.total_time) { inp.style.borderColor='var(--red)'; return; }
      inp.style.borderColor = '';
      if (d.id && d !== wizardData) { persistFcs(d, sec); return; }   // 저장된 프로파일은 DB 에도 반영
      d.events = d.events || {};
      d.events.fcs = sec;
      d.dtr = +(((d.total_time - sec) / d.total_time) * 100).toFixed(1);
      const pt = analyzeCurrentPoint(d.drop_temp, d.dtr, d.fluid_bed);
      if (pt) d.current_roast_point = pt.key;
      // step3 상단 fcsInputRow도 숨기기
      const row = $('fcsInputRow'); if (row) row.style.display = 'none';
      // 지표 카드 재렌더
      const metricsEl = $('metricsRow') || $('detailMetrics');
      if (metricsEl) renderMetrics(metricsEl, d);
      // 차트 이벤트 선 재그리기 (wizardData와 같은 객체라면 자동 반영)
      if (d === wizardData) {
        chartInstance = buildChart('roastChart',
          d.time_series, d.bt_series, d.et_series||[], d.agitation_series||[],
          d.ror||[], d.et_ror||[], d.events, chartInstance);
      }
      // 피드백 전체 재렌더
      renderFeedback(el, d, targetKey);
    });
  }
}
function fbItem(i){ return `<div class="rp-fb-item ${i.type}">${i.icon ? `<span class="rp-fb-icon">${i.icon}</span>` : ''}
  <div class="rp-fb-text"><strong>${i.title}</strong>${i.text}</div></div>`; }

function renderFcsInlineItem(i) {
  return `<div class="rp-fb-item ${i.type}">
    ${i.icon ? `<span class="rp-fb-icon">${i.icon}</span>` : ''}
    <div class="rp-fb-text">
      <strong>${i.title}</strong>
      <span>${i.text}</span>
      <div class="rp-fcs-inline">
        <input type="text" id="fcsInlineInput" class="rp-fcs-input" placeholder="예: 4:30">
        <button id="btnFcsInlineApply" class="rp-btn-fcs">DTR 계산</button>
      </div>
    </div>
  </div>`;
}

/* 포인트 변경 가이드 */
function pointChangeGuide(d, targetKey) {
  const target = ROAST_POINTS.find(p=>p.key===targetKey);
  const cur = ROAST_POINTS.find(p=>p.key===d.current_roast_point);
  const items = [];
  if (!target) return items;
  const tMidDrop = Math.round((target.dropMin+target.dropMax)/2);
  const tMidDtr = ((target.dtrMin+target.dtrMax)/2).toFixed(0);

  // 배출 온도가 다르게 읽히는 기계: 배출 목표는 주지 않고, 센서와 무관한 DTR·Agtron 으로 안내
  const sensorOff = dropSensorOffset(d);
  if (sensorOff) {
    items.push({ type:'info', icon:'', title:`'${target.key}' 목표 — 배출 온도 목표는 드리지 않습니다`,
      text:`이 기계는 내 기록상 배출 온도가 일반 드럼보다 약 ${Math.abs(sensorOff)}°C ${sensorOff < 0 ? '낮게' : '높게'} 읽혀, 일반 배출 온도 목표(${target.dropMin}~${target.dropMax}°C)를 그대로 쓰면 크게 빗나갑니다. 아래 DTR과 원두색(Agtron)으로 맞추세요. ${target.desc}` });
    const dtrDelta = d.dtr!=null ? Math.round(tMidDtr - d.dtr) : null;
    if (dtrDelta)
      items.push({ type:'warn', icon:'', title:`DTR 약 ${dtrDelta > 0 ? '+' : ''}${dtrDelta}%p (목표 ${target.dtrMin}~${target.dtrMax}%)`,
        text: dtrDelta > 0 ? '발달 시간을 늘리세요. ROR이 급반등(flick)하지 않도록 가스를 과하게 올리지 마세요.'
                           : '발달 시간을 줄이세요. DTR이 너무 짧아지면 풋내·신맛(언더디벨롭) 위험이 있습니다.' });
    items.push({ type:'info', icon:'', title:`목표 Agtron ${target.agtron}`,
      text:`색도계로 ${target.agtron} 범위를 확인하는 것이 이 기계에서는 가장 확실한 기준입니다.` });
    return items;
  }

  if (cur && cur.order===target.order) {
    items.push({ type:'good', icon:'', title:`현재와 동일한 '${target.key}' 유지`,
      text:`이미 ${target.key} 범위입니다. 배출온도 ${target.dropMin}~${target.dropMax}°C, DTR ${target.dtrMin}~${target.dtrMax}%를 유지하면 일관되게 재현됩니다. ${target.desc}` });
    return items;
  }

  const darker = !cur || target.order > cur.order;
  const dropDelta = d.drop_temp!=null ? Math.round(tMidDrop - d.drop_temp) : null;
  const dtrDelta  = d.dtr!=null ? Math.round(tMidDtr - d.dtr) : null;

  // 핵심 변경 방향
  if (darker) {
    items.push({ type:'info', icon:'', title:`더 다크하게 — '${target.key}'로`,
      text:`${cur?cur.key+'에서 ':''}${target.key}로 가려면 더 많은 열 에너지와 발달이 필요합니다. ${target.desc}` });
    if (dropDelta!=null && dropDelta>0)
      items.push({ type:'warn', icon:'', title:`배출온도 약 +${dropDelta}°C`,
        text:`현재 ${d.drop_temp}°C → 목표 ${tMidDrop}°C 부근. 1차 크랙 이후 열을 유지하며 배출 시점을 늦추세요.` });
    if (dtrDelta!=null && dtrDelta>0)
      items.push({ type:'warn', icon:'', title:`DTR 약 +${dtrDelta}%p (목표 ${target.dtrMin}~${target.dtrMax}%)`,
        text:`발달 시간을 늘려야 합니다. 단, ROR이 급반등(flick)하지 않도록 가스를 과하게 올리지 말고 완만히 유지하세요.` });
  } else {
    items.push({ type:'info', icon:'', title:`더 라이트하게 — '${target.key}'로`,
      text:`${cur?cur.key+'에서 ':''}${target.key}로 가려면 발달을 줄이고 더 일찍 배출해야 합니다. ${target.desc}` });
    if (dropDelta!=null && dropDelta<0)
      items.push({ type:'warn', icon:'', title:`배출온도 약 ${dropDelta}°C`,
        text:`현재 ${d.drop_temp}°C → 목표 ${tMidDrop}°C 부근. 1차 크랙 후 더 이른 시점에 배출하세요.` });
    if (dtrDelta!=null && dtrDelta<0)
      items.push({ type:'warn', icon:'', title:`DTR 약 ${dtrDelta}%p (목표 ${target.dtrMin}~${target.dtrMax}%)`,
        text:`발달 시간을 줄이세요. 단, DTR이 15% 미만으로 떨어지면 풋내·신맛(언더디벨롭) 위험이 있으니 주의하세요.` });
  }
  items.push({ type:'info', icon:'', title:`목표 Agtron ${target.agtron}`,
    text:`색도계가 있다면 ${target.agtron} 범위를 목표로 하세요. 같은 색이라도 가스 타이밍에 따라 마이야르/캐러멜화 균형이 달라지므로 컵핑으로 검증하세요.` });
  return items;
}

/* 종합 분석 */
/* ── 로스터리 실측 기준선 ──
   각 지표는 [P5, 중앙값, P95]. 앱과 같은 정의(5초 리샘플, RoR 30초 창)로 산출했다.
   - drum / drumSmall / drumLarge: Firescope 기록 곡선(2020-06~2026-10, 1초 BT/ET)
     중 투입량 400~700g / ≤300g / ≥800g. 건조 = 150°C 도달까지, 발달 = 200°C 도달~배출.
   - s7x: Stronghold Boost 상세 곡선 342건. 총 시간·배출·DTR은 Boost 기록 11,874건.
     원두 표면(IR)은 투입 시 낮게 시작해 꺾이지 않으므로 터닝포인트는 내부 온도로 잰다.
   - ikawa: 열풍식 표본이 없어 일반 권장 범위를 쓰고 곡선 비교는 하지 않는다.
   검증: 학습에 쓰지 않은 기록에서 'P5~P95를 2개 이상 벗어나면 경고' 규칙의
   정상 로스팅 경고율이 drum 19% · drumSmall 19% · drumLarge 17% · s7x 16%.
   아래 값은 기본값이다. 주간 학습(scripts/roast_baselines.py)이 누적 기록으로 다시 계산한
   data/roast-baselines.json 을 불러오면 그 값으로 덮어쓴다 (loadLearnedBaselines). */
const ROAST_BASELINES = {
  drum:      { label:'드럼 로스터(500g급)', n:35446, tpOn:'bt',
               total:[7.2,9.0,11.8], tpT:[59,78,130], tpBt:[103.7,125.5,149.6], dry:[23.1,34.5,45.2],
               mai:[38.8,47.1,56.2], ror200:[6.2,9.6,13.0], drop:[205.0,212.1,223.7], dtr:[8.8,17.6,30.8] },
  drumSmall: { label:'드럼 소배치(300g 이하)', n:4630, tpOn:'bt',
               total:[6.7,8.9,11.5], tpT:[41,63,125], tpBt:[76.7,131.2,159.1], dry:[16.1,28.5,48.8],
               mai:[40.2,58.3,73.5], ror200:[3.4,7.2,13.2], drop:[200.5,205.6,219.5], dtr:[1.2,11.0,28.3] },
  drumLarge: { label:'드럼 대배치(800g 이상)', n:10842, tpOn:'bt',
               total:[7.5,9.5,12.9], tpT:[56,80,145], tpBt:[75.5,99.7,135.5], dry:[31.0,41.8,56.1],
               mai:[30.2,38.8,49.1], ror200:[7.0,11.4,15.2], drop:[207.1,215.0,230.5], dtr:[8.3,17.3,32.3] },
  s7x:       { label:'Stronghold S7X', n:11874, tpOn:'et',
               total:[6.7,7.9,10.0], tpT:[50,60,70], tpBt:[101.1,114.7,125.9], dry:[28.2,34.0,42.4],
               mai:[32.5,41.1,52.5], ror200:[6.8,10.8,17.4], drop:[201.6,214.3,233.1], dtr:[5.7,10.9,19.0] },
  ikawa:     { label:'IKAWA 열풍식', n:0, total:[3,5.5,10], dtr:[12,18,25] },
};
// 발달이 이보다 짧으면 기기와 무관하게 언더디벨롭 위험으로 본다 (소배치 P5가 1.2%라 하한이 필요)
const DTR_ABS_MIN = 5;

/* 로스팅 판단 두뇌 (scripts/roast_brain.py 가 매주 갱신). 없으면 관련 피드백만 빠진다. */
let roastBrain = null;
(async function loadRoastBrain() {
  try {
    const v = new Date().toISOString().slice(0, 10);
    const res = await fetch(`data/roast-brain.json?v=${v}`, { cache: 'no-cache' });
    if (res.ok) roastBrain = await res.json();
  } catch (e) { console.warn('판단 두뇌 파일을 못 읽음', e); }
})();

/* 누적 학습 기준선 불러오기. 파일이 없거나 값이 이상하면 위 기본값을 그대로 쓴다. */
const BASELINE_METRICS = ['total', 'tpT', 'tpBt', 'dry', 'mai', 'ror200', 'drop', 'dtr'];
(async function loadLearnedBaselines() {
  try {
    const v = new Date().toISOString().slice(0, 10);
    const res = await fetch(`data/roast-baselines.json?v=${v}`, { cache: 'no-cache' });
    if (!res.ok) return;
    const j = await res.json();
    for (const [key, g] of Object.entries(j.groups || {})) {
      const base = ROAST_BASELINES[key];
      if (!base || !(g.n >= 30)) continue;
      for (const m of BASELINE_METRICS) {
        const r = g[m];
        if (Array.isArray(r) && r.length === 3 && r.every(Number.isFinite) && r[0] <= r[1] && r[1] <= r[2]) base[m] = r;
      }
      base.n = g.n;
    }
  } catch (e) { console.warn('기준선 파일을 못 읽어 기본값 사용', e); }
})();

/* 내 Cropster 자료에 있는 로스팅기면 그 기계·시기의 내 기록 범위를 기준으로 쓴다 (본인 계정에서만).
   기센 W6 은 최근 시기(new)를 우선한다 — 기계·시기를 섞어 비교하지 않는다. */
const OWNER_MACHINE_RULES = [
  { re: /(giesen|기센)[^]*w\s?-?6|w\s?-?6[^]*(giesen|기센)/i, keys: ['giesen_w6_new', 'giesen_w6', 'giesen_w6_old'] },
  { re: /(probat|프로밧|프로바트)[^]*ug|ug\s?-?22/i, keys: ['probat_ug22', 'probat_ug'] },
];

function ownerBaseline(d) {
  if (!ownerBrain || !ownerBrain.machines) return null;
  const txt = `${d.roaster || ''} ${d.machine || ''}`;
  for (const rule of OWNER_MACHINE_RULES) {
    if (!rule.re.test(txt)) continue;
    const key = rule.keys.find(k => ownerBrain.machines[k]);
    if (!key) continue;
    const m = ownerBrain.machines[key];
    const range = v => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite) && v[0] <= v[1] && v[1] <= v[2] ? v : undefined;
    const base = { key: `own:${key}`, machineKey: key, own: true, label: `내 ${m.label}`, n: m.n, tpOn: 'bt' };
    for (const k of BASELINE_METRICS) base[k] = range(m[k]);
    if (!base.dtr) base.dtr = ROAST_BASELINES.drumLarge.dtr;   // DTR 판정에 범위가 필요하다
    return base;
  }
  return null;
}

/* 내 기록상 배출 온도가 일반 드럼과 10°C 이상 다르게 읽히는 기계(예: 센서 위치가 다른 대형 드럼)면 그 차이(°C).
   이런 기계는 배출 온도로 정하는 로스팅 포인트·배출 목표를 쓰면 안 된다 — 이 차이만큼 틀린 조언이 된다. */
function dropSensorOffset(d) {
  const base = ownerBaseline(d);
  if (!base || !base.drop) return 0;
  const off = base.drop[1] - ROAST_BASELINES.drum.drop[1];
  return Math.abs(off) >= 10 ? +off.toFixed(1) : 0;
}

function pickBaseline(d) {
  if (d.fluid_bed) return Object.assign({ key:'ikawa' }, ROAST_BASELINES.ikawa);
  const own = ownerBaseline(d);
  if (own) return own;
  const roaster = `${d.roaster || ''} ${d.machine || ''}`;
  if (/s7x|stronghold|스트롱/i.test(roaster)) return Object.assign({ key:'s7x' }, ROAST_BASELINES.s7x);
  const w = d.charge_weight;
  if (w && w <= 300) return Object.assign({ key:'drumSmall' }, ROAST_BASELINES.drumSmall);
  if (w && w >= 800) return Object.assign({ key:'drumLarge' }, ROAST_BASELINES.drumLarge);
  return Object.assign({ key:'drum' }, ROAST_BASELINES.drum);
}

/* 실제 곡선에서 터닝포인트·150/200°C 도달·RoR@200을 직접 계산 (기준선과 같은 정의) */
function curveShape(d, base) {
  const t = d.time_series || [], bt = d.bt_series || [], ror = d.ror || [];
  if (bt.length < 10) return null;
  const tpSrc = base && base.tpOn === 'et' && (d.et_series || []).length === bt.length ? d.et_series : bt;
  let tp = 0;
  for (let i = 0; i < tpSrc.length && t[i] <= 150; i++) if (tpSrc[i] < tpSrc[tp]) tp = i;
  const from = tpSrc === bt ? tp : 0;
  const reach = th => { for (let i = from; i < bt.length; i++) if (bt[i] >= th) return i; return -1; };
  const i150 = reach(150), i200 = reach(200);
  const dur = d.total_time || t[t.length - 1];
  return {
    tpT: t[tp], tpBt: tpSrc[tp],
    dry: i150 > 0 ? t[i150] / dur * 100 : null,
    mai: i150 > 0 && i200 > 0 ? (t[i200] - t[i150]) / dur * 100 : null,
    ror200: i200 > 0 && ror[i200] != null ? ror[i200] : null,
  };
}

/* 터닝포인트: 투입 후 150초 안에서 온도가 가장 낮은 지점 (기준선 curveShape 와 같은 정의).
   S7X 는 원두 표면(IR)이 투입 직후 꺾이지 않아 내부 온도로 잰다.
   데이터 파일·앱 화면에 표시된 TP 가 있으면 그 시각을 쓰고, 없으면 그래프에서 찾는다.
   그래프가 투입 뒤부터 시작해 꺾임이 안 보이면(투입 시점보다 1°C 이상 낮아지지 않으면) 없음. */
function turningPoint(d) {
  const t = d.time_series || [], bt = d.bt_series || [];
  if (bt.length < 5) return null;
  const base = pickBaseline(d);
  const onEt = base.tpOn === 'et' && (d.et_series || []).length === bt.length;
  const src = onEt ? d.et_series : bt;
  const end = d.total_time || t[t.length - 1];
  const marked = d.events && d.events.tp != null ? +d.events.tp : null;
  if (marked > 0 && marked < end) {
    const temp = interp(t.map((x, i) => ({ t: x, bt: src[i] })), marked);
    return { t: marked, temp: +temp.toFixed(1), onEt, base, from: 'marker' };
  }
  const s = curveShape(d, base);
  if (s && s.tpT > 0 && src[0] - s.tpBt >= 1) return { t: s.tpT, temp: +(+s.tpBt).toFixed(1), onEt, base, from: 'curve' };
  return null;
}

/* 예전에 저장된 프로파일은 처음 열 때 그래프에서 찾은 터닝포인트를 프로파일에 한 번 저장한다 */
async function persistTurningPoint(p) {
  const { error } = await sb.from('roasting_profiles').update({ events: p.events }).eq('id', p.id);
  if (error) console.warn('터닝포인트 저장 실패:', error.message);
}

/* 이벤트에 터닝포인트가 없으면 그래프에서 찾아 채운다 (차트 표시·저장용) */
function fillTurningPoint(d) {
  if (!d.events) d.events = {};
  if (d.events.tp == null) {
    const tp = turningPoint(d);
    if (tp) d.events.tp = tp.t;
  }
  return d;
}

function tpLabel(tp) { return tp.onEt ? '터닝포인트(내부)' : '터닝포인트'; }

/* 기기·배치별 실측 범위(P5~P95)와 비교: { inRange, late, early, low, high } — 기준이 없으면 null */
function tpVersusBaseline(tp, d) {
  const b = tp.base;
  if (!b.n || !b.tpT || !b.tpBt || d.fluid_bed) return null;
  const r = { late: tp.t > b.tpT[2], early: tp.t < b.tpT[0], low: tp.temp < b.tpBt[0], high: tp.temp > b.tpBt[2] };
  r.inRange = !r.late && !r.early && !r.low && !r.high;
  return r;
}

function dtrRange(base) {
  return [Math.max(base.dtr[0], DTR_ABS_MIN), base.dtr[2]];
}

function baselineComparison(d, base) {
  const out = [];
  if (!base.n || d.fluid_bed) return out;
  const s = curveShape(d, base) || {};
  const inRange = [], off = [];
  const chk = (name, v, rng, unit, fmt = 0) => {
    if (v == null || !rng) return;
    const [lo, , hi] = rng;
    const val = `${(+v).toFixed(fmt)}${unit}`;
    if (v < lo) off.push(`${name} ${val} (기준 ${lo}~${hi}${unit}보다 낮음)`);
    else if (v > hi) off.push(`${name} ${val} (기준 ${lo}~${hi}${unit}보다 높음)`);
    else inRange.push(`${name} ${val}`);
  };
  const tpLabel = base.tpOn === 'et' ? '터닝포인트(내부)' : '터닝포인트';
  chk('총 시간', d.total_time / 60, base.total, '분', 1);
  chk(`${tpLabel} 시각`, s.tpT, base.tpT, '초');
  chk(`${tpLabel} 온도`, s.tpBt, base.tpBt, '°C');
  chk('건조 비율', s.dry, base.dry, '%');
  chk('마이야르 비율', s.mai, base.mai, '%');
  if (curveSourceOf(d) !== 'ai') chk('RoR@200°C', s.ror200, base.ror200, '°C/분', 1);   // AI 눈 판독 곡선은 RoR 오차가 커서 제외
  chk('배출온도', d.drop_temp, base.drop, '°C', 1);
  if (!off.length && !inRange.length) return out;
  const src = `${base.label} 실측 기록 ${base.n.toLocaleString()}건의 P5~P95`;
  if (off.length >= 2)
    out.push({type:'warn', icon:'', title:`로스터리 기준 대비 벗어난 항목 ${off.length}개`,
      text:`${src} 범위와 비교했습니다. ${off.join(' · ')}. 의도한 변화가 아니라면 해당 구간의 화력·투입온도를 점검하세요.`});
  else if (off.length === 1)
    out.push({type:'info', icon:'', title:'로스터리 기준과 대체로 일치',
      text:`${src} 범위와 비교했을 때 한 항목만 범위 밖입니다: ${off[0]}. 정상 로스팅에서도 흔히 생기는 수준이니, 반복된다면 점검해 보세요.`});
  else
    out.push({type:'good', icon:'', title:'로스터리 기준선과 일치',
      text:`${src} 범위 안입니다: ${inRange.join(', ')}.`});
  if (base.key === 'drumLarge')
    out.push({type:'info', icon:'', title:'대배치 특성',
      text:'800g 이상 배치는 실측에서 터닝포인트가 약 100°C로 500g급보다 26°C 낮고, 건조가 42%로 깁니다. 투입온도를 높이거나 초반 화력을 보강하면 건조 구간을 줄일 수 있습니다.'});
  if (base.key === 'drumSmall')
    out.push({type:'info', icon:'', title:'소배치 특성',
      text:'300g 이하 배치는 실측에서 마이야르 비율이 58%로 길고, 200°C 이후 발달은 11% 안팎으로 짧으며, 배출이 206°C 부근으로 밝게 끝나는 경향입니다.'});
  if (base.key === 's7x')
    out.push({type:'info', icon:'', title:'S7X 제어 패턴(실측 342건)',
      text:'할로겐은 대부분(88%) 후반으로 갈수록 낮추며 절반가량은 0으로 끝냅니다. 교반은 후반에 올리는 경우(49%)와 끝까지 유지하는 경우(46%)가 비슷합니다. 배출 시 원두 표면(IR)은 내부 온도보다 약 40°C(31~51°C) 높게 나옵니다.'});
  return out;
}

function comprehensiveAnalysis(d) {
  const items = [];
  const { dtr, total_time, drop_temp, charge_temp, events, ambient_temp, ambient_humidity } = d;
  const bts = d.bt_series, times = d.time_series, ror = d.ror;
  const base = pickBaseline(d);
  const aiCurve = curveSourceOf(d) === 'ai';

  // 판독 신뢰도 — 검증되지 않은 화면을 AI가 눈으로 읽었으면 먼저 알린다 (피드백 방향이 틀릴 수 있으므로)
  if (aiCurve)
    items.push({type:'warn', icon:'', title:'판독 신뢰도 낮음 — AI가 사진에서 눈으로 읽은 곡선',
      text:'이 화면 종류는 아직 판독 정확도를 검증하지 못했습니다. 같은 방식을 검증된 화면(Boost)에서 재 보면 원두 온도 평균 6~7°C, RoR 약 5°C/분 오차가 났습니다. '
         + '배출·1차 크랙처럼 화면 글자로 읽은 값은 비교적 정확하지만, RoR·구간 비율 판정은 참고만 하세요. '
         + '로스팅 앱의 데이터 파일(엑셀·CSV·Artisan 파일)을 함께 올리면 정확하게 분석합니다.'});

  // DTR — 기기·배치별 실측 범위(P5~P95, 하한은 최소 5%)로 판정
  if (dtr!=null) {
    const [lo, hi] = dtrRange(base);
    const src = base.n ? `${base.label} 실측 기록` : `${base.label} 일반 권장`;
    if (dtr < lo) items.push({type:'bad',icon:'',title:`DTR ${dtr.toFixed(1)}% — 발달 부족`,
      text:`${src} 범위(${lo}~${hi}%)보다 짧습니다. 풋내·신맛(언더디벨롭) 위험이 있으니 1차 크랙 후 발달 시간을 늘리세요. (중앙값 ${base.dtr[1]}%)`});
    else if (dtr > hi) items.push({type:'warn',icon:'',title:`DTR ${dtr.toFixed(1)}% — 과발달 경향`,
      text:`${src} 범위(${lo}~${hi}%)보다 깁니다. 평탄하거나 쓴맛이 날 수 있으니 라이트~미디엄 목표라면 더 일찍 배출하세요.`});
    else items.push({type:'good',icon:'',title:`DTR ${dtr.toFixed(1)}% — ${base.label} 정상 범위`,
      text:`${src} 범위(${lo}~${hi}%, 중앙값 ${base.dtr[1]}%) 안입니다.${base.key==='s7x' ? ' S7X는 발달이 짧은 편이라 일반 권장(15~30%)보다 낮아도 정상입니다.' : ''}`});
  } else {
    items.push({type:'info', icon:'', title:'DTR 미계산', _fcsInput: true,
      text:'1차 크랙 시작 시간을 입력하면 DTR을 바로 계산합니다.'});
  }

  // 터닝포인트 — 그래프에서 찾은 최저점을 기기·배치별 실측 범위와 비교
  const tp = turningPoint(d);
  if (tp) {
    const cmp = tpVersusBaseline(tp, d);
    const title = `${tpLabel(tp)} ${fmtTime(tp.t)} · ${tp.temp.toFixed(1)}°C`;
    const how = tp.onEt ? ' 원두 표면(IR)은 투입 직후 꺾이지 않아 내부 온도로 잽니다.' : '';
    if (!cmp) {
      items.push({ type:'info', icon:'', title,
        text:`투입 후 온도가 가장 낮아진 지점입니다.${how} ${d.fluid_bed ? '열풍식은 실측 기준이 아직 없어 판정하지 않습니다. 같은 프로파일끼리 비교해 투입 조건이 일정한지 확인하세요.' : ''}` });
    } else {
      const b = tp.base;
      const rng = `${b.label} 실측 범위(시각 ${fmtTime(b.tpT[0])}~${fmtTime(b.tpT[2])}, 온도 ${b.tpBt[0]}~${b.tpBt[2]}°C)`;
      const offs = [cmp.late && '시각이 늦음', cmp.early && '시각이 이름', cmp.low && '온도가 낮음', cmp.high && '온도가 높음'].filter(Boolean);
      const tw = cmp.late ? ['늦고', '늦습니다'] : cmp.early ? ['이르고', '이릅니다'] : null;
      const vw = cmp.low ? '낮습니다' : cmp.high ? '높습니다' : null;
      const said = tw && vw ? `시각이 ${tw[0]} 온도가 ${vw}` : tw ? `시각이 ${tw[1]}` : `온도가 ${vw}`;
      const slow = cmp.late || cmp.low, fast = cmp.early || cmp.high;
      if (cmp.inRange)
        items.push({ type:'good', icon:'', title: `${title} — 정상 범위`,
          text:`${rng} 안입니다 (중앙값 ${fmtTime(b.tpT[1])} · ${b.tpBt[1]}°C).${how}` });
      else if (slow && !fast)
        items.push({ type:'warn', icon:'', title: `${title} — ${offs.join(', ')}`,
          text:`${rng}보다 ${said}. 투입온도가 낮거나 배치가 커서 콩이 초반 열을 늦게 받았을 수 있습니다. 건조 구간이 길어지기 쉬우니 투입온도나 초반 화력을 점검하세요.${how}` });
      else if (fast && !slow)
        items.push({ type:'warn', icon:'', title: `${title} — ${offs.join(', ')}`,
          text:`${rng}보다 ${said}. 투입온도가 높거나 배치가 작아 콩이 빠르게 열을 받았습니다. 초반 표면 그을림(티핑)과 과한 승온에 주의하세요.${how}` });
      else
        items.push({ type:'info', icon:'', title: `${title} — ${offs.join(', ')}`,
          text:`${rng}과 비교해 ${said}. 시각과 온도가 서로 반대 방향으로 벗어나 프로브 위치나 배치 크기가 기준과 다를 수 있습니다. 같은 로스터의 이전 배치와 비교해 보세요.${how}` });
    }
  }

  // 페이즈 비율
  if (events && events.fcs!=null && total_time) {
    if (events.dry!=null) {
      const dryPct = (events.dry/total_time*100);
      const maillardPct = ((events.fcs-events.dry)/total_time*100);
      if (dryPct>45) items.push({type:'warn',icon:'',title:`건조 단계 ${dryPct.toFixed(0)}% — 김`,
        text:'건조가 길면 마이야르 반응이 위축되어 베이킹·밋밋함(Too Slow 패턴)이 생길 수 있습니다.'});
      else if (dryPct<25) items.push({type:'warn',icon:'',title:`건조 단계 ${dryPct.toFixed(0)}% — 짧음`,
        text:'건조가 짧으면 급속 승온으로 마이야르 과활성(Too Fast)이 되어 바디가 얕아질 수 있습니다.'});
      if (maillardPct<20) items.push({type:'warn',icon:'',title:`마이야르 단계 ${maillardPct.toFixed(0)}% — 짧음`,
        text:'갈변·복잡한 향미 발달이 부족할 수 있습니다. 1차 크랙 전 구간에서 열을 더 유지하세요.'});
    }
  }

  // ROR 크래시/플릭 — 원두 온도 기준 판정이다. 열풍식은 BT 대신 배기 공기 온도이고, 프로파일이
  // 의도적으로 평탄 구간을 두는 경우가 많아 같은 기준으로 판정하면 오탐이 난다.
  if (ror && ror.length>=5 && aiCurve && !d.fluid_bed) {
    items.push({type:'info',icon:'',title:'RoR 크래시·플릭 판정 보류',
      text:'AI가 눈으로 읽은 곡선은 RoR 오차가 커서(약 5°C/분) 크래시·플릭을 잘못 판정할 수 있습니다. 데이터 파일을 함께 올리면 판정합니다.'});
  } else if (ror && ror.length>=5 && d.fluid_bed) {
    items.push({type:'info',icon:'',title:'RoR 크래시·플릭 판정 제외 (열풍식)',
      text:'열풍식의 RoR은 원두가 아닌 배기 공기 온도로 계산되고, 프로파일이 일부러 온도를 유지하는 구간이 있어 드럼 기준의 크래시·플릭 판정을 적용하지 않습니다. 같은 프로파일의 이전 로스팅과 곡선을 비교해 보세요.'});
  } else if (ror && ror.length>=5) {
    const valid = ror.map((r,i)=>({r,i})).filter(o=>o.r!=null);
    let crash=false, flick=false;
    for (let j=2;j<valid.length-1;j++){
      const prev=valid[j-1].r, curr=valid[j].r, next=valid[j+1].r;
      if (prev-curr>4 && next<curr) crash=true;
      if (curr>prev+2.5 && valid[j].i > ror.length*0.65) flick=true;
    }
    if (crash) items.push({type:'bad',icon:'',title:'ROR 크래시 감지',
      text:'ROR이 급락하는 구간이 있습니다. 베이킹 결함으로 이어질 수 있습니다. 해당 구간에서 가스를 미리 완만히 줄이세요.'});
    if (flick) items.push({type:'warn',icon:'',title:'ROR 플릭(급반등) 감지',
      text:'발달 후반 ROR이 다시 상승하는 패턴입니다. 1차 크랙 중·후 가스를 올리면 탄 향이 날 수 있으니 화력을 낮추세요.'});
    if (!crash && !flick) items.push({type:'good',icon:'',title:'ROR 곡선 양호',
      text:'크래시·플릭 패턴이 감지되지 않았습니다. ROR이 비교적 매끄럽게 감소하고 있습니다.'});
  }

  // 로스터리 실측 기준선 대비 곡선 형태 비교
  items.push(...baselineComparison(d, base));

  // 계획(목표 setpoint) vs 실측 이탈 분석
  if (d.target_series && d.target_series.length > 2 && bts && bts.length === d.target_series.length) {
    let sumDev = 0, maxDev = 0, maxIdx = 0, n = 0;
    for (let i = 0; i < bts.length; i++) {
      if (bts[i] == null || d.target_series[i] == null) continue;
      if (times[i] < 60) continue;  // 투입 직후 터닝포인트 하강(정상 현상)은 이탈에서 제외
      const dev = bts[i] - d.target_series[i];
      sumDev += Math.abs(dev); n++;
      if (Math.abs(dev) > Math.abs(maxDev)) { maxDev = dev; maxIdx = i; }
    }
    if (n > 0) {
      const meanDev = sumDev / n;
      const maxT = times[maxIdx];
      if (meanDev <= 2)
        items.push({type:'good', icon:'', title:`목표 프로파일 추종 우수 (평균 편차 ${meanDev.toFixed(1)}°C)`,
          text:`실측이 목표(setpoint) 곡선을 잘 따라갔습니다. 최대 편차 ${maxDev>0?'+':''}${maxDev.toFixed(1)}°C(${fmtTime(maxT)}). 재현성이 높은 로스팅입니다.`});
      else if (meanDev <= 5)
        items.push({type:'info', icon:'', title:`목표 대비 평균 편차 ${meanDev.toFixed(1)}°C`,
          text:`최대 편차 ${maxDev>0?'+':''}${maxDev.toFixed(1)}°C(${fmtTime(maxT)}). ${maxDev>0?'실측이 목표보다 높았던':'실측이 목표에 못 미친'} 구간이 있습니다. 투입량·예열 상태를 점검하세요.`});
      else
        items.push({type:'warn', icon:'', title:`목표 대비 이탈 큼 (평균 ${meanDev.toFixed(1)}°C)`,
          text:`최대 편차 ${maxDev>0?'+':''}${maxDev.toFixed(1)}°C(${fmtTime(maxT)}). 히터 출력 한계, 투입량 과다, 예열 부족 등이 원인일 수 있습니다. 같은 프로파일 재사용 시 결과가 달라질 수 있으니 원인을 확인하세요.`});
    }
  }

  // 총 시간 (열풍식은 3~10분이 정상 범위 → 드럼 기준 경고 미적용)
  if (d.fluid_bed) {
    items.push({type:'info', icon:'', title:`열풍식(${d.machine || 'fluid-bed'}) 프로파일`,
      text:'드럼 없이 열풍 대류로 로스팅하는 방식입니다. BT는 배기(exhaust) 공기 온도의 대리값이며, 교반 축에는 팬 속도(%÷10)가 표시됩니다. 드럼 로스터의 온도·시간 기준과 직접 비교하지 마세요.'});
    // 로스팅 포인트는 SCA 색도(원두온도 기준)라 배기온도로 판정할 수 없다.
    // 예전엔 그래도 '가장 가까운 포인트'를 돌려줘 근거 없는 판정을 내보냈다.
    items.push({type:'info', icon:'', title:'로스팅 포인트 — 배출온도 기준 판정 제외',
      text:'로스팅 포인트 기준(배출 191~225°C)은 원두온도(BT) 기준 SCA 색도값인데, 열풍식은 원두 프로브가 없어 배출값이 배기 공기 온도입니다. 같은 자로 재면 맞을 수 없어 배출온도 판정은 적용하지 않습니다. 대신 시간 비율이라 열원과 무관한 DTR로 판정합니다'
        + (d.dtr==null ? '. 1차 크랙 시간을 입력하면 DTR 기준 판정이 나옵니다.' : '.')});
    if (total_time < 150) items.push({type:'warn',icon:'',title:`총 ${fmtTime(total_time)} — 열풍식 기준으로도 짧음`,
      text:'3분 미만 로스팅은 발달 부족 위험이 있습니다. 프로파일 시간을 늘려보세요.'});
    else if (total_time > 720) items.push({type:'warn',icon:'',title:`총 ${fmtTime(total_time)} — 열풍식 기준 김`,
      text:'열풍식에서 12분 초과는 드문 편입니다. 베이킹·평탄화에 유의하세요.'});
  } else {
    if (total_time<420) items.push({type:'bad',icon:'',title:`총 ${fmtTime(total_time)} — 매우 짧음`,
      text:'급속 로스팅으로 겉은 타고 속은 덜 익는 불균등 로스팅 위험이 있습니다.'});
    else if (total_time>1200) items.push({type:'warn',icon:'',title:`총 ${fmtTime(total_time)} — 김`,
      text:'장시간 저온 로스팅은 베이킹·평탄화 결함으로 이어질 수 있습니다.'});
  }

  // 환경(온습도) 반영
  if (ambient_humidity!=null) {
    if (ambient_humidity>=65) items.push({type:'info',icon:'',title:`실내 습도 ${ambient_humidity}% — 높음`,
      text:'습도가 높으면 생두가 수분을 머금어 건조 단계에 열이 더 필요합니다. 투입온도를 약간 높이거나 건조 구간 화력을 보강하세요.'});
    else if (ambient_humidity<35) items.push({type:'info',icon:'',title:`실내 습도 ${ambient_humidity}% — 낮음`,
      text:'건조한 환경에서는 수분 증발이 빨라 1차 크랙이 앞당겨질 수 있습니다. 후반 열 관리에 유의하세요.'});
  }
  if (ambient_temp!=null && ambient_temp<15)
    items.push({type:'info',icon:'',title:`실내 온도 ${ambient_temp}°C — 낮음`,
      text:'저온 환경은 로스터 예열·열손실에 영향을 줍니다. 충분히 예열하고 배치 간 온도 회복을 확인하세요.'});

  // 생두 기반(이름 키워드)
  const name = (d.bean_name||'');
  if (/내추럴|natural|무산소|anaerobic|허니|honey/i.test(name))
    items.push({type:'info',icon:'',title:'고당분 가공(내추럴/허니/무산소) 추정',
      text:'잔류 당분이 많아 타기 쉽습니다. 투입온도를 워시드보다 5~10°C 낮추고 초반 열을 절제하세요.'});
  else if (/게이샤|geisha|에스메랄다/i.test(name))
    items.push({type:'info',icon:'',title:'게이샤 계열 추정 — 섬세한 향미',
      text:'플로럴·산미 보존을 위해 라이트~미디엄, 과한 발달을 피하는 것이 일반적입니다.'});
  else if (/예가체프|yirga|시다모|코케|아리차|에티오피아|ethiopia|케냐|kenya/i.test(name))
    items.push({type:'info',icon:'',title:'아프리카 고지대 추정 — 고밀도',
      text: d.fluid_bed
        ? '단단한 고밀도 콩은 더 높은 열을 견딥니다. 열풍식에서는 초반 목표 온도를 충분히 높게 잡아 후반 모멘텀을 유지하세요.'
        : '단단한 고밀도 콩은 더 높은 열을 견딥니다. hot drum / low flame로 투입 후 후반 모멘텀을 유지하세요.'});

  // 무게 손실률 (드럼 기준 범위 — 열풍식 소배치는 기준 데이터가 없어 판정하지 않고 값만 안내)
  if (d.weight_loss != null && d.fluid_bed) {
    items.push({type:'info', icon:'', title:`무게 손실률 ${d.weight_loss.toFixed(1)}%`,
      text:'열풍식 소배치의 손실률 기준 데이터가 아직 없어 판정하지 않습니다. 같은 프로파일끼리 비교해 일관성을 확인하세요.'});
  } else if (d.weight_loss != null) {
    if (d.weight_loss < 12)
      items.push({type:'warn', icon:'', title:`무게 손실률 ${d.weight_loss.toFixed(1)}% — 낮음`,
        text:'손실률이 낮으면 수분 제거가 불충분하거나 배출이 너무 빠를 수 있습니다. 라이트 로스팅은 12~14%, 다크는 18~20% 범위가 일반적입니다.'});
    else if (d.weight_loss > 20)
      items.push({type:'warn', icon:'', title:`무게 손실률 ${d.weight_loss.toFixed(1)}% — 높음`,
        text:'손실률이 높으면 과배전이거나 총 시간이 길 수 있습니다. 다크 이상 로스팅이 아니라면 배출 시점을 앞당기는 것을 고려하세요.'});
    else
      items.push({type:'good', icon:'', title:`무게 손실률 ${d.weight_loss.toFixed(1)}% — 정상`,
        text:`일반적인 스페셜티 로스팅 손실 범위(12~20%)에 있습니다. 로스팅 포인트(${d.current_roast_point||'—'})에 맞는 적절한 수준입니다.`});
  }

  if (!items.length) items.push({type:'info',icon:'',title:'데이터를 더 입력해 보세요',
    text:'이벤트 포인트와 곡선점을 더 추가하면 상세한 분석이 가능합니다.'});
  return items;
}

/* ════════ 상세 뷰 ════════ */
function showDetail(p) {
  activeId = p.id; renderList();
  $('detailName').textContent = p.bean_name;
  $('detailMeta').textContent = [p.seller, p.roaster, p.roast_date,
    p.ambient_temp!=null?`${p.ambient_temp}°C`:null,
    p.ambient_humidity!=null?`습도 ${p.ambient_humidity}%`:null].filter(Boolean).join(' · ');
  const hadTp = p.events && p.events.tp != null;
  fillTurningPoint(p);
  if (!hadTp && p.events.tp != null) persistTurningPoint(p);
  renderMetrics($('detailMetrics'), p);
  detailChartInstance = buildChart('detailChart', p.time_series||[], p.bt_series||[], p.et_series||[], p.agitation_series||[], p.ror||computeRoR(p.time_series||[], p.bt_series||[]), p.et_ror||[], p.events||{}, detailChartInstance);

  detailTarget = p.target_roast_point || null;
  const render = () => renderTargetButtons($('detailTargetBtns'), p, (key)=>{ detailTarget=key; render(); renderFeedback($('detailFeedback'), p, key); }, detailTarget);
  render();
  fillCupCard(p);
  renderFeedback($('detailFeedback'), p, detailTarget);
  showView('detail');
}

/* ════════ 커핑 결과 ════════ */
const CUP_FLAGS = { under: '언더·풋맛', over: '오버·탄맛', baked: '베이크드·플랫', astringent: '떫은맛', sour: '튀는 산미' };

function markCupOverall() {
  document.querySelectorAll('#cupOverall button').forEach(b => b.classList.toggle('on', +b.dataset.v === cupOverall));
}

function fillCupCard(p) {
  const c = cuppings[p.id] || {};
  document.querySelectorAll('#cupFlags input').forEach(i => { i.checked = !!c[i.dataset.flag]; });
  cupOverall = c.overall ?? null;
  markCupOverall();
  $('cupAgtron').value = c.agtron ?? '';
  $('cupFcs').value = p.events && p.events.fcs != null ? fmtTime(p.events.fcs) : '';
  $('cupSaved').textContent = c.saved_at ? `저장됨 · ${c.saved_at.slice(0, 10)}` : '';
  $('cupMsg').textContent = ''; $('cupMsg').className = 'rp-cup-msg';
}

function cupMessage(text, isErr) {
  $('cupMsg').textContent = text;
  $('cupMsg').className = 'rp-cup-msg' + (isErr ? ' err' : '');
}

/* 저장된 프로파일의 1차 크랙을 DB에 반영하고 DTR·로스팅 포인트를 다시 계산한다 */
async function persistFcs(p, sec) {
  const events = Object.assign({}, p.events || {}, { fcs: sec });
  const dtr = +(((p.total_time - sec) / p.total_time) * 100).toFixed(1);
  const pt = analyzeCurrentPoint(p.drop_temp, dtr, p.fluid_bed);
  const upd = { events, dtr, current_roast_point: pt ? pt.key : p.current_roast_point };
  const { error } = await sb.from('roasting_profiles').update(upd).eq('id', p.id);
  if (error) { cupMessage('1차 크랙 저장 실패: ' + error.message, true); return false; }
  Object.assign(p, upd);
  renderMetrics($('detailMetrics'), p);
  detailChartInstance = buildChart('detailChart', p.time_series||[], p.bt_series||[], p.et_series||[], p.agitation_series||[],
    p.ror||computeRoR(p.time_series||[], p.bt_series||[]), p.et_ror||[], p.events||{}, detailChartInstance);
  renderFeedback($('detailFeedback'), p, detailTarget);
  return true;
}

async function saveCupping() {
  const p = allProfiles.find(x => x.id === activeId);
  if (!p) return;
  const cup = { overall: cupOverall };
  document.querySelectorAll('#cupFlags input').forEach(i => { cup[i.dataset.flag] = i.checked; });
  const ag = $('cupAgtron').value.trim();
  cup.agtron = ag ? +ag : null;
  const hasRating = cup.overall != null || Object.keys(CUP_FLAGS).some(f => cup[f]);

  // 1차 크랙: 바뀌었으면 프로파일에 먼저 저장 (커핑 결과에 바뀐 DTR 이 함께 남도록)
  const fcsRaw = $('cupFcs').value.trim();
  let fcsSaved = false;
  if (fcsRaw) {
    const sec = parseTimeStr(fcsRaw);
    if (!sec || sec <= 0 || sec >= p.total_time) { cupMessage('1차 크랙은 배출 시간보다 이른 mm:ss 로 입력하세요 (예: 8:30).', true); return; }
    if (!p.events || p.events.fcs !== sec) {
      if (!(await persistFcs(p, sec))) return;
      fcsSaved = true;
    }
  }
  if (!hasRating) {
    cupMessage(fcsSaved ? '1차 크랙을 저장했습니다. 커핑 후 맛 평가도 남겨 주세요.' : '맛 평가를 하나 이상 선택하세요.', !fcsSaved);
    return;
  }
  $('btnCupSave').disabled = true;
  try {
    const { data, error } = await sb.functions.invoke('roast-learn', { body: { action: 'cupping_save', profile_id: p.id, cupping: cup } });
    if (error || data?.error) throw new Error(data?.error || error.message || String(error));
    cuppings[p.id] = Object.assign({}, data.cupping, { saved_at: new Date().toISOString() });
    fillCupCard(p);
    renderFeedback($('detailFeedback'), p, detailTarget);
    cupMessage('저장했습니다. 같은 생두 다음 배치 피드백과 다음 주 AI 학습에 반영됩니다.');
  } catch (e) {
    cupMessage('저장 실패: ' + e.message, true);
  } finally {
    $('btnCupSave').disabled = false;
  }
}

/* ════════ 내 Cropster 자료 (본인 전용) ════════ */
async function loadOwnerBrain() {
  try {
    const { data, error } = await sb.functions.invoke('roast-learn', { body: { action: 'owner_brain' } });
    if (error) throw error;
    ownerBrain = data && data.brain && data.brain.machines ? data.brain : null;
  } catch (e) { console.warn('내 Cropster 자료를 불러오지 못했습니다:', e); ownerBrain = null; }
  renderOwnStatus();
  refreshOpenAnalysis();
}

function renderOwnStatus(msg, isErr) {
  const el = $('ownStatus');
  $('ownDelete').style.display = ownerBrain ? '' : 'none';
  if (msg) { el.textContent = msg; el.className = 'rp-own-status' + (isErr ? ' err' : ''); return; }
  el.className = 'rp-own-status';
  if (!ownerBrain) { el.textContent = 'brain.json(+ 프로파일 파일)을 올리면 내 로스팅기 기록 기준으로 피드백합니다.'; return; }
  const ms = Object.values(ownerBrain.machines).map(m => `${m.label} ${m.n}건`).join(' · ');
  el.textContent = `${ms} — 로스팅기 이름에 기센 W6·프로밧 UG-22 를 적으면 이 기준으로 판정합니다.` +
    (ownerBrain.updated ? ` (자료 ${ownerBrain.updated})` : '');
}

/* 지금 보고 있는 분석 화면을 새 기준으로 다시 그린다 */
function refreshOpenAnalysis() {
  const p = allProfiles.find(x => x.id === activeId);
  if (p && detailView.style.display !== 'none') {
    renderMetrics($('detailMetrics'), p);
    renderFeedback($('detailFeedback'), p, detailTarget);
  } else if (wizardData && wizardView.style.display !== 'none' && $('metricsRow')) {
    renderMetrics($('metricsRow'), wizardData);
    renderFeedback($('feedbackPanel'), wizardData, selectedTarget);
  }
}

async function uploadOwnerFiles(fileList) {
  const files = [...(fileList || [])].slice(0, 4);
  if (!files.length) return;
  if (!files.some(f => /brain\.json$/i.test(f.name))) { renderOwnStatus('brain.json 이 필요합니다.', true); return; }
  renderOwnStatus('올리는 중…');
  try {
    const payload = await Promise.all(files.map(f => new Promise((res, rej) => {
      const r = new FileReader();
      r.onload = () => res({ name: f.name, base64: String(r.result).split(',')[1] || '' });
      r.onerror = () => rej(new Error(`${f.name} 읽기 실패`));
      r.readAsDataURL(f);
    })));
    const { data, error } = await sb.functions.invoke('roast-learn', { body: { action: 'owner_upload', files: payload } });
    if (error || data?.error) throw new Error(data?.error || error.message || String(error));
    await loadOwnerBrain();
  } catch (e) { renderOwnStatus('올리기 실패: ' + e.message, true); }
}

async function deleteOwnerData() {
  if (!confirm('올린 Cropster 자료를 모두 지울까요? 지운 뒤에는 일반 기준으로 피드백합니다.')) return;
  try {
    const { data, error } = await sb.functions.invoke('roast-learn', { body: { action: 'owner_delete' } });
    if (error || data?.error) throw new Error(data?.error || error.message || String(error));
    ownerBrain = null;
    renderOwnStatus();
    refreshOpenAnalysis();
  } catch (e) { renderOwnStatus('삭제 실패: ' + e.message, true); }
}

function ownerAnalysis(d) {
  const base = pickBaseline(d);
  if (!base.own) return [];
  const name = base.label.replace(/^내 /, '');
  const items = [{ type: 'info', icon: '', title: `판정 기준: ${name} 내 기록 ${base.n}건`,
    text: '이 프로파일의 DTR·터닝포인트·배출 등은 같은 기계·같은 시기의 내 Cropster 기록 범위(P5~P95)로 판정합니다. 이 자료는 내 계정에서만 쓰입니다.' }];
  const gen = ROAST_BASELINES.drum.drop[1];
  if (base.drop && Math.abs(base.drop[1] - gen) >= 10)
    items.push({ type: 'info', icon: '', title: `이 기계는 배출 온도가 ${base.drop[1] < gen ? '낮게' : '높게'} 읽힙니다`,
      text: `내 기록의 배출 중앙값은 ${base.drop[1]}°C로 일반 드럼(${gen}°C)과 다릅니다. 센서 위치 차이로 보이니, 배출 온도로 정하는 로스팅 포인트(라이트·미디엄 등)는 참고만 하세요.` });
  const proc = typeof RoastBrain !== 'undefined' ? RoastBrain.guessProcess(d.bean_name) : '알수없음';
  const q = ownerBrain.qc_process && ownerBrain.qc_process[`${base.machineKey}|${proc}`];
  if (q && q.top && q.low) {
    const cur = { dtr: d.dtr, drop: d.drop_temp, total: d.total_time ? d.total_time / 60 : null };
    const lab = { dtr: ['DTR', '%'], drop: ['배출', '°C'], total: ['총 시간', '분'] };
    let nearTop = 0, nearLow = 0;
    const rows = [];
    for (const k of ['dtr', 'drop', 'total']) {
      const v = cur[k], a = q.top[k], b = q.low[k];
      if (v == null || a == null || b == null) continue;
      if (Math.abs(v - a) < Math.abs(v - b)) nearTop++; else if (Math.abs(v - b) < Math.abs(v - a)) nearLow++;
      rows.push(`${lab[k][0]} ${(+v).toFixed(1)}${lab[k][1]} (상위 ${a} · 하위 ${b})`);
    }
    if (rows.length) {
      const verdict = nearTop > nearLow ? '상위 절반에 더 가까움' : nearLow > nearTop ? '하위 절반에 더 가까움' : '중간';
      items.push({ type: nearTop > nearLow ? 'good' : nearLow > nearTop ? 'warn' : 'info', icon: '',
        title: `${proc} QC 기록과 비교 — ${verdict}`,
        text: `내 ${name} ${proc} 배치 ${q.n}개를 QC 점수로 나누면 상위 절반(중앙 ${q.top.qc}점)과 하위 절반(${q.low.qc}점)의 공정이 다릅니다. ` +
              `이번 배치: ${rows.join(' · ')}. 표본이 적어 방향만 참고하세요.` });
    }
  } else if (proc !== '알수없음') {
    items.push({ type: 'info', icon: '', title: `${proc} QC 기록 부족`,
      text: `내 ${name} 기록에 QC 점수가 있는 ${proc} 배치가 충분하지 않아 QC 비교는 하지 않았습니다.` });
  }
  return items;
}

/* ════════ 같은 생두 이전 배치와 비교 (로스팅 판단 두뇌) ════════ */
function signed(v, nd = 1) { const r = +v.toFixed(nd); return (r > 0 ? '+' : '') + r; }

// 규칙 지표 → 프로파일에서 바로 얻는 값 (단위·표시)
const RULE_DELTA = {
  drop_bt:   { unit: '°C', nd: 1, get: (d, ref) => d.drop_temp != null && ref.drop != null ? d.drop_temp - ref.drop : null },
  dtr:       { unit: '%p', nd: 1, get: (d, ref) => d.dtr != null && ref.dtr != null ? d.dtr - ref.dtr : null },
  total_min: { unit: '초', nd: 0, scale: 60, get: (d, ref) => d.total_time && ref.time ? (d.total_time - ref.time) / 60 : null },
};

const RULE_UNITS = { ror200: { unit: '°C/분', nd: 2 }, dry_pct: { unit: '%p', nd: 1 } };
function isFluidBed(d) { return !!d.fluid_bed || detectFluidBed(d.roaster) === true; }

function ruleSummary(rule) {
  return Object.entries(rule.metrics).map(([k, m]) => {
    const u = RULE_DELTA[k] || RULE_UNITS[k] || { unit: '', nd: 1 };
    return `${m.name} 평균 ${signed(m.mean * (u.scale || 1), u.nd)}${u.unit}(${m.pairs}쌍 중 ${Math.round(m.share * 100)}%)`;
  }).join(', ');
}

function sameBeanAnalysis(d) {
  if (typeof RoastBrain === 'undefined') return [];
  const prior = RoastBrain.sameBeanHistory(d, allProfiles);
  if (!prior.length) return [];
  const items = [];
  const recent = prior.slice(0, 10);
  const ref = { drop: RoastBrain.median(recent.map(p => p.drop_temp)), dtr: RoastBrain.median(recent.map(p => p.dtr)),
                time: RoastBrain.median(recent.map(p => p.total_time)) };
  const delta = {};
  for (const [k, r] of Object.entries(RULE_DELTA)) delta[k] = r.get(d, ref);
  const parts = Object.entries(RULE_DELTA).filter(([k]) => delta[k] != null)
    .map(([k, r]) => `${{ drop_bt: '배출', dtr: 'DTR', total_min: '총 시간' }[k]} ${signed(delta[k] * (r.scale || 1), r.nd)}${r.unit}`);
  const tpNow = turningPoint(d);
  const tpPrev = recent.map(turningPoint).filter(Boolean);
  if (tpNow && tpPrev.length) {
    const mt = RoastBrain.median(tpPrev.map(x => x.t)), mT = RoastBrain.median(tpPrev.map(x => x.temp));
    parts.push(`터닝포인트 ${signed(tpNow.t - mt, 0)}초 · ${signed(tpNow.temp - mT)}°C`);
  }
  items.push({ type: 'info', icon: '', title: `같은 생두 이전 ${recent.length}배치와 비교`,
    text: parts.length ? `이전 배치 중앙값 대비 ${parts.join(' · ')}.` : '비교할 수치가 아직 없습니다.' });

  // 학습한 규칙: 같은 생두를 같은 날 볶아 결과가 갈린 배치 쌍에서 확인된 차이 (드럼 로스터 기록)
  const rules = (roastBrain && roastBrain.rules) || {};
  if (!isFluidBed(d)) {
    for (const rule of Object.values(rules)) {
      const hits = Object.entries(rule.metrics).filter(([k, m]) => delta[k] != null && delta[k] * Math.sign(m.mean) >= Math.abs(m.mean) * 0.7);
      if (!hits.length) continue;
      items.push({ type: 'warn', icon: '', title: `'${rule.label}' 쪽으로 움직였을 수 있습니다`,
        text: `로스팅 기록 학습 결과, 같은 생두를 같은 날 볶아 '${rule.label}' 평가를 받은 배치는 다른 배치보다 ${ruleSummary(rule)}. ` +
              `이번 배치도 이전보다 ${hits.map(([k]) => parts.find(s => s.startsWith({ drop_bt: '배출', dtr: 'DTR', total_min: '총 시간' }[k]))).join(' · ')}입니다. 커핑으로 확인해 보세요.` });
    }
  }

  // 커핑 결과가 있는 가장 최근 배치와 직접 비교
  const rated = prior.find(p => cuppings[p.id]);
  if (!rated) {
    items.push({ type: 'info', icon: '', title: '이전 배치에 커핑 결과를 남겨 보세요',
      text: '커핑 결과가 있으면 "지난번 언더 → 이번엔 배출 +1.5°C" 처럼 배치끼리 비교해 조언합니다. 로스팅 AI도 그 평가로 매주 다시 학습합니다.' });
    return items;
  }
  const c = cuppings[rated.id];
  const when = rated.roast_date || (rated.created_at || '').slice(0, 10);
  const dd = d.drop_temp != null && rated.drop_temp != null ? d.drop_temp - rated.drop_temp : null;
  const dt = d.dtr != null && rated.dtr != null ? d.dtr - rated.dtr : null;
  const dtime = d.total_time && rated.total_time ? d.total_time - rated.total_time : null;
  const diffTxt = [dd != null ? `배출 ${signed(dd)}°C` : null, dt != null ? `DTR ${signed(dt)}%p` : null,
                   dtime != null ? `총 시간 ${signed(dtime, 0)}초` : null].filter(Boolean).join(' · ');
  const flags = Object.keys(CUP_FLAGS).filter(f => c[f]);
  const label = `${when} 배치(${[...flags.map(f => CUP_FLAGS[f]), c.overall ? `전체 ${c.overall}/5` : null].filter(Boolean).join(', ')})`;
  const more = (dd != null && dd > 0.3) || (dt != null && dt > 0.5);
  const less = (dd != null && dd < -0.3) || (dt != null && dt < -0.5);
  if (c.under) items.push(more
    ? { type: 'good', icon: '', title: '지난 배치 언더 → 이번엔 발달을 늘렸습니다', text: `${label} 대비 ${diffTxt}. 언더를 줄이는 방향입니다.` }
    : { type: 'warn', icon: '', title: '지난 배치가 언더였는데 발달이 늘지 않았습니다', text: `${label} 대비 ${diffTxt}. 배출 온도나 발달 시간을 조금 늘려 보세요.` });
  if (c.over) items.push(less
    ? { type: 'good', icon: '', title: '지난 배치 오버 → 이번엔 발달을 줄였습니다', text: `${label} 대비 ${diffTxt}. 오버를 줄이는 방향입니다.` }
    : { type: 'warn', icon: '', title: '지난 배치가 오버였는데 발달이 줄지 않았습니다', text: `${label} 대비 ${diffTxt}. 조금 더 일찍 배출해 보세요.` });
  if (c.baked) items.push(dtime != null && dtime < -10
    ? { type: 'good', icon: '', title: '지난 배치 베이크드 → 이번엔 총 시간을 줄였습니다', text: `${label} 대비 ${diffTxt}.` }
    : { type: 'warn', icon: '', title: '지난 배치가 베이크드였는데 총 시간이 줄지 않았습니다', text: `${label} 대비 ${diffTxt}. 초반 열량을 높여 로스팅을 늘어지지 않게 해 보세요.` });
  if (!c.under && !c.over && !c.baked) {
    if (c.overall >= 4) items.push({ type: 'info', icon: '', title: '좋은 평가를 받은 배치와 비교', text: `${label} 대비 ${diffTxt}. 그 맛을 재현하려면 차이를 작게 유지하세요.` });
    else items.push({ type: 'info', icon: '', title: '최근 커핑 결과가 있는 배치와 비교', text: `${label} 대비 ${diffTxt}.` });
  }
  return items;
}

/* 학습한 예측 모델 — 정확도 기준을 넘은 항목만 data/roast-brain.json 에 들어 있다 (지금은 없을 수 있음) */
function brainPredictions(d) {
  const models = roastBrain && roastBrain.models;
  if (!models || !Object.keys(models).length || typeof RoastBrain === 'undefined' || isFluidBed(d)) return [];
  const xs = RoastBrain.featureVector(roastBrain, d, RoastBrain.sameBeanHistory(d, allProfiles));
  if (!xs) return [];
  return Object.values(models).map(m => {
    const prob = RoastBrain.predict(m, xs);
    return { type: prob >= m.rate * 1.5 ? 'warn' : 'info', icon: '',
      title: `${m.label} 가능성 ${Math.round(prob * 100)}%`,
      text: `학습한 로스팅 평균은 ${Math.round(m.rate * 100)}%입니다. 학습에 쓰지 않은 기록으로 잰 정확도 AUC ${m.auc}.` };
  });
}

/* ════════ 유틸 ════════ */
function fmtTime(sec){ if(sec==null) return '—'; sec=Math.round(sec); return `${Math.floor(sec/60)}:${String(sec%60).padStart(2,'0')}`; }
function esc(s){ return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }
