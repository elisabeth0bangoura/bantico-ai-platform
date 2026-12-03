#!/usr/bin/env python3
"""Preserve input rows and append verification fields; standard library only."""
import argparse, csv, json, os, time, urllib.request, urllib.error
from pathlib import Path

def main():
    p=argparse.ArgumentParser()
    p.add_argument('input'); p.add_argument('output'); p.add_argument('--email-column',default='email')
    p.add_argument('--url',default='http://127.0.0.1:8080'); p.add_argument('--delay',type=float,default=3)
    a=p.parse_args(); key=os.environ.get('VERIFIER_API_KEY')
    if not key: p.error('Set VERIFIER_API_KEY')
    if Path(a.input).resolve()==Path(a.output).resolve(): p.error('Input and output must be different')
    if a.delay<1: p.error('Minimum delay is one second')
    extra=['verification_status','verification_reason','verification_eligible','verification_checked_at']
    cache={}
    with open(a.input,encoding='utf-8-sig',newline='') as src, open(a.output,'x',encoding='utf-8',newline='') as dst:
        reader=csv.DictReader(src)
        if a.email_column not in (reader.fieldnames or []): p.error(f'Missing column {a.email_column}')
        if set(extra)&set(reader.fieldnames): p.error('Input already contains verification columns')
        writer=csv.DictWriter(dst,fieldnames=reader.fieldnames+extra); writer.writeheader()
        for i,row in enumerate(reader,1):
            email=(row.get(a.email_column) or '').strip()
            if not email: res={'status':'missing','reason':'empty email','eligible':False}
            elif email in cache: res=cache[email]
            else:
                req=urllib.request.Request(a.url.rstrip('/')+'/verify',data=json.dumps({'email':email}).encode(),headers={'Content-Type':'application/json','Authorization':'Bearer '+key},method='POST')
                try:
                    with urllib.request.urlopen(req,timeout=180) as response: res=json.load(response)
                except urllib.error.HTTPError as e:
                    if e.code==401: raise SystemExit('Unauthorized: check the API key')
                    res={'status':'unknown','reason':f'HTTP {e.code}; review or retry','eligible':False}
                except (OSError,ValueError) as e: res={'status':'unknown','reason':'Service unreachable or timed out','eligible':False}
                cache[email]=res; time.sleep(a.delay)
            row.update(dict(zip(extra,[res.get('status','unknown'),res.get('reason',''),str(bool(res.get('eligible',False))).lower(),res.get('checked_at','')])))
            writer.writerow(row);dst.flush();print(f'{i}: {res.get("status","unknown")}',flush=True)
if __name__=='__main__': main()
