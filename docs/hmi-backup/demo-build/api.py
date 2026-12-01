import json,urllib.request
B='http://192.168.0.150'
def call(m,p,body=None,tok=None):
    r=urllib.request.Request(B+p,method=m,data=None if body is None else json.dumps(body).encode(),headers={'Content-Type':'application/json',**({'Authorization':'Bearer '+tok} if tok else {})})
    try:
        with urllib.request.urlopen(r,timeout=20) as f: return f.status, json.loads(f.read() or b'{}')
    except urllib.error.HTTPError as e: return e.code, e.read().decode()[:400]
tok=call('POST','/api/login',{'username':'admin','password':'1234'})[1]['token']
