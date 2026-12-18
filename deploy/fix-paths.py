#!/usr/bin/env python3
"""Rewrite Windows paths (D:\\auto\\autoapply-ai\\...) in the JSON data files to the server's folder.
   python3 deploy/fix-paths.py /home/v/autoapply-ai
The database gets the same rewrite in server-setup.sh."""
import glob, json, os, re, sys

root = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(__file__), '..'))
prefix = re.compile(r'^[A-Za-z]:[\\/]auto[\\/]autoapply-ai[\\/]', re.I)

def fix(v):
    if isinstance(v, str) and prefix.match(v):
        return root + '/' + prefix.sub('', v).replace('\\', '/')
    if isinstance(v, list):
        return [fix(x) for x in v]
    if isinstance(v, dict):
        return {k: fix(x) for k, x in v.items()}
    return v

files = glob.glob(os.path.join(root, 'backend', 'data', '*.json')) + [os.path.join(root, 'backend', 'settings.json')]
for f in files:
    if not os.path.exists(f):
        continue
    with open(f, encoding='utf-8-sig') as h:
        try:
            data = json.load(h)
        except Exception as e:
            print(f'skip {f}: {e}')
            continue
    new = fix(data)
    if new != data:
        with open(f, 'w', encoding='utf-8') as h:
            json.dump(new, h, indent=2, ensure_ascii=False)
        print(f'fixed paths in {os.path.basename(f)}')
