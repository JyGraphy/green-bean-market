#!/usr/bin/env python3
"""사용자가 사이트에서 올린 비공개 자료(private/<user_id>/)가 원본 파일과 같은지 확인한다.

공개 저장소의 Actions 기록에 남으므로 자료 내용·사용자 ID·수치는 출력하지 않고
'일치/불일치'와 파일 크기만 출력한다. 비교 기준은 원본 파일의 SHA-256 지문이다.

  로컬(원본 파일 쪽)  : python3 scripts/verify_private_upload.py --expect brain.json profiles.jsonl.gz
                        → 워크플로 입력에 넣을 지문 3개를 출력
  Actions(저장소 쪽)  : python3 scripts/verify_private_upload.py --brain SHA --profiles SHA --summary SHA
                        (SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY 필요)
"""
from __future__ import annotations

import argparse
import hashlib
import json
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))


def canon(v):
    """JS 가 다시 쓴 JSON(87.0 → 87)과도 같은 값이면 같은 지문이 나오게 숫자를 정규화."""
    if isinstance(v, dict):
        return {k: canon(v[k]) for k in sorted(v)}
    if isinstance(v, list):
        return [canon(x) for x in v]
    if isinstance(v, bool) or v is None or isinstance(v, str):
        return v
    if isinstance(v, (int, float)):
        return round(float(v), 6)
    return v


def summary_hash(brain: dict) -> str:
    """판정에 실제로 쓰이는 부분(machines + qc_process)의 지문."""
    body = json.dumps(canon({'machines': brain.get('machines'), 'qc_process': brain.get('qc_process')}),
                      ensure_ascii=False, sort_keys=True, separators=(',', ':'))
    return hashlib.sha256(body.encode('utf-8')).hexdigest()


def sha(b: bytes) -> str:
    return hashlib.sha256(b).hexdigest()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--expect', nargs=2, metavar=('BRAIN_JSON', 'PROFILES_GZ'))
    ap.add_argument('--brain')
    ap.add_argument('--profiles')
    ap.add_argument('--summary')
    a = ap.parse_args()

    if a.expect:
        bj, pg = (pathlib.Path(p).read_bytes() for p in a.expect)
        print(f'brain    {sha(bj)}')
        print(f'profiles {sha(pg)}')
        print(f'summary  {summary_hash(json.loads(bj))}')
        return

    from roast_learning_lib import Store
    store = Store()
    files = store.list('private')
    users = sorted({p.split('/')[1] for p in files if p.count('/') >= 2})
    print(f'비공개 사용자 폴더 {len(users)}개')
    found = {'brain': False, 'profiles': False, 'summary': False}
    for i, u in enumerate(users, 1):
        mine = [p for p in files if p.split('/')[1] == u]
        for p in mine:
            name = p.rsplit('/', 1)[-1]
            raw = store.get(p)
            if '/cropster/' in p and name == 'brain.json':
                ok = sha(raw) == a.brain
                found['brain'] |= ok
                print(f'  폴더 {i}: 올린 원본 brain.json ({len(raw):,} bytes) — 원본과 {"일치" if ok else "다름"}')
            elif '/cropster/' in p and name.endswith('.jsonl.gz'):
                ok = sha(raw) == a.profiles
                found['profiles'] |= ok
                print(f'  폴더 {i}: 프로파일 파일 ({len(raw):,} bytes) — 원본과 {"일치" if ok else "다름"}')
            elif p.endswith(f'private/{u}/brain.json') or p == f'private/{u}/brain.json':
                ok = summary_hash(json.loads(raw)) == a.summary
                found['summary'] |= ok
                print(f'  폴더 {i}: 사이트가 판정에 쓰는 요약 — 원본의 기계별 기준·QC 비교와 {"일치" if ok else "다름"}')
    print('결과:', ', '.join(f'{k} {"확인" if v else "못 찾음"}' for k, v in found.items()))
    if not all(found.values()):
        raise SystemExit(1)


if __name__ == '__main__':
    main()
