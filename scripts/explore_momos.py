#!/usr/bin/env python3
"""임시 드라이런(머지 안 함): 운영처럼 수집기마다 별도 프로세스로, 저장 없이."""
import os
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
subprocess.run([sys.executable, '-m', 'pip', 'install', '-q', 'playwright'], check=True)
subprocess.run([sys.executable, '-m', 'playwright', 'install', '--with-deps', 'chromium'],
               check=True, stdout=subprocess.DEVNULL)
code = ("import sys,time;sys.path.insert(0,'scrapers');t=time.time();import {m} as M;"
        "r=M.scrape({a});print('RESULT',len(r),'품절',sum(1 for i in r if i.get('is_soldout')),"
        "'초',round(time.time()-t))")
for _ in range(2):
    for m, a in [('scraper_mayforest', ''), ('scraper_kapkawa', 'dry=True')]:
        print(f'\n▶ {m}', flush=True)
        subprocess.run([sys.executable, '-c', code.format(m=m, a=a)], cwd=ROOT, timeout=600)
