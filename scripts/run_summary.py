"""매일 갱신 결과를 몇 줄로 요약해 실행 화면(Summary)과 휴대폰 알림(ntfy)으로 보낸다.

scrape.yml 마지막 단계에서 돈다. 입력:
  run_all.log, healthcheck.log  — 앞 단계 출력(tee)
  OUT_* 환경변수                — 각 단계 결과(success/failure/skipped/'')
  NTFY_TOPIC (선택)             — 있으면 https://ntfy.sh 로 푸시. 없으면 요약만 남긴다.
알림 실패는 갱신 결과에 영향을 주지 않는다(항상 종료코드 0).
"""
import json, os, re, sys
from datetime import datetime, timedelta, timezone

import requests

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
NAVER = ('루베르로스터리', '아마티보')   # 클라우드에서 원래 수집이 안 되는 곳 → 건너뜀이 정상


def read(name):
    """로그 파일을 읽는다. 윈도우 PowerShell 5.1 의 Tee-Object 는 UTF-16 으로 쓰므로 BOM 을 보고 고른다."""
    try:
        raw = open(os.path.join(ROOT, name), 'rb').read()
    except OSError:
        return ''
    if raw[:2] in (b'\xff\xfe', b'\xfe\xff'):
        return raw.decode('utf-16', errors='replace')
    return raw.decode('utf-8-sig', errors='replace')


def summarize():
    log = read('run_all.log')
    health = read('healthcheck.log')
    out = {k[4:].lower(): os.environ.get(k, '') for k in os.environ if k.startswith('OUT_')}

    collected = dict(re.findall(r'^\[([^\]]+)\] 총 (\d+)개', log, re.M))
    skipped = sorted(set(re.findall(r'⏭️\s+([^:]+):', log)))
    kept = sorted(set(re.findall(r'⚠️\s+([^:]+): 0개 수집됨', log)))
    failed = sorted(set(re.findall(r'❌ (\S+) 실패', log)))
    real_fail = [s for s in failed if s not in NAVER]
    kept = [k for k in kept if k.strip() not in real_fail]   # 실패 줄과 중복 표시하지 않음
    total = None
    m = re.search(r'(\d[\d,]*)개 상품 → database\.sql', log)
    if m:
        total = m.group(1)
    else:
        try:
            total = f"{len(json.load(open(os.path.join(ROOT, 'data', 'products.json')))['products']):,}"
        except Exception:
            total = '?'
    health_fail = re.findall(r'^\s+- (.+)$', health.split('❌ 실패:')[1], re.M) if '❌ 실패:' in health else []

    if out.get('validate') == 'failure' or out.get('commit') == 'failure' or not log:
        mark = '❌ 실패'
    elif real_fail or kept or health_fail or out.get('selfcheck') == 'failure' or out.get('anomaly') == 'failure':
        mark = '⚠️ 일부 문제'
    else:
        mark = '✅ 정상'

    kst = datetime.now(timezone(timedelta(hours=9)))
    title = f"{mark} 생두 갱신 {kst:%m/%d %H:%M} · 상품 {total}개"
    lines = [f"수집 성공 {len(collected)}곳"]
    skip = [s.strip() for s in skipped] + [s for s in failed if s in NAVER]
    if skip:
        lines.append('정상 건너뜀: ' + ', '.join(sorted(set(skip))))
    if real_fail:
        lines.append('실패(기존 데이터 보존): ' + ', '.join(real_fail))
    if kept:
        lines.append('0개 수집(기존 데이터 보존): ' + ', '.join(s.strip() for s in kept))
    if out.get('commit') == 'success':
        lines.append('사이트 반영: 완료')
    elif out.get('commit') in ('', 'skipped') and out.get('validate') == 'success':
        lines.append('사이트 반영: 변경 없음')
    elif out.get('validate') == 'failure':
        lines.append('데이터 검증 실패 — 반영 안 함')
    if out.get('selfcheck') == 'failure':
        lines.append('사이트 자가 점검: 조치 필요 항목 있음')
    for h in health_fail[:2]:
        lines.append('라이브 점검: ' + h[:80])
    return title, lines


def main():
    try:
        title, lines = summarize()
    except Exception as e:
        title, lines = '⚠️ 생두 갱신 요약 실패', [f'{type(e).__name__}: {e}']
    url = os.environ.get('RUN_URL', '')
    body = '\n'.join(lines)
    print(title)
    print(body)
    sp = os.environ.get('GITHUB_STEP_SUMMARY')
    if sp:
        with open(sp, 'a', encoding='utf-8') as f:
            f.write(f"## {title}\n\n" + ''.join(f'- {l}\n' for l in lines) + '\n')
    topic = os.environ.get('NTFY_TOPIC', '').strip()
    if not topic:
        print('ℹ️ NTFY_TOPIC 미설정 — 휴대폰 알림은 보내지 않음')
        return
    try:
        r = requests.post('https://ntfy.sh/', timeout=20, json={
            'topic': topic, 'title': title, 'message': body,
            'click': url, 'tags': ['coffee'],
            'priority': 4 if not title.startswith('✅') else 3,
        })
        print(f'📱 알림 전송: HTTP {r.status_code}')
    except Exception as e:
        print(f'⚠️ 알림 전송 실패: {e}')


if __name__ == '__main__':
    main()
    sys.exit(0)
