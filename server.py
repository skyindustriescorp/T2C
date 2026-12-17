"""Meu Percurso • servidor de uma instituição e uma turma por instância."""
import os, sqlite3, secrets, time, getpass, sys, json, datetime, pathlib, threading
from functools import wraps
from flask import Flask, request, session, jsonify, abort, redirect, send_from_directory, g
from werkzeug.security import generate_password_hash, check_password_hash
from authlib.integrations.flask_client import OAuth
import requests

root=pathlib.Path(__file__).resolve().parent
web=root/'web'
folder=pathlib.Path(os.getenv('CAMPUS_DATA',str(root/'private')))
folder.mkdir(mode=0o700,parents=True,exist_ok=True)
key=folder/'secret'
if not key.exists():
    with open(key,'xb') as f: f.write(secrets.token_bytes(48))
app=Flask(__name__,static_folder=None)
origin=os.environ.get('PUBLIC_URL','http://127.0.0.1:8080').rstrip('/')
app.config.update(SECRET_KEY=key.read_bytes(),SESSION_COOKIE_SECURE=origin.startswith('https://'),
 SESSION_COOKIE_HTTPONLY=True,SESSION_COOKIE_SAMESITE='Lax',PERMANENT_SESSION_LIFETIME=28800,MAX_CONTENT_LENGTH=2000000)
oidc=bool(os.environ.get('OIDC_METADATA'))
password=os.getenv('LOCAL_LOGIN','1')=='1'
if oidc:
    oauth=OAuth(app)
    institution=oauth.register('campus',client_id=os.environ['OIDC_ID'],client_secret=os.environ['OIDC_SECRET'],
        server_metadata_url=os.environ['OIDC_METADATA'],client_kwargs={'scope':'openid email profile'})

def db():
    if 'db' not in g:
        g.db=sqlite3.connect(folder/'campus.sqlite',timeout=10)
        g.db.row_factory=sqlite3.Row
    return g.db

@app.teardown_appcontext
def close(error):
    if 'db' in g: g.db.close()

with app.app_context():
    db().executescript("""
    CREATE TABLE IF NOT EXISTS people(id INTEGER PRIMARY KEY, name TEXT UNIQUE NOT NULL, hash TEXT, admin INTEGER DEFAULT 0, snapshot TEXT, revision INTEGER DEFAULT 0);
    CREATE TABLE IF NOT EXISTS curricula(id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT UNIQUE, program TEXT);
    CREATE TABLE IF NOT EXISTS events(id INTEGER PRIMARY KEY AUTOINCREMENT,day TEXT,kind TEXT,label TEXT);
    CREATE TABLE IF NOT EXISTS offerings(id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT,term TEXT,day INTEGER,start TEXT,end TEXT,label TEXT);
    CREATE TABLE IF NOT EXISTS plans(id INTEGER PRIMARY KEY AUTOINCREMENT,owner INTEGER,stamp TEXT,plan TEXT,comment TEXT DEFAULT '');
    """)
    if 'program' not in [row[1] for row in db().execute('pragma table_info(offerings)')]:
        db().execute("ALTER TABLE offerings ADD COLUMN program TEXT NOT NULL DEFAULT 'ep'")
    db().commit()

def sign_in(uid):
    session.clear()
    session.permanent=True
    session['uid']=uid

@app.get('/login')
def login():
    if not oidc:abort(404)
    return institution.authorize_redirect(origin+'/callback')

@app.get('/callback')
def callback():
    if not oidc:abort(404)
    token=institution.authorize_access_token()
    claims=token['userinfo']
    email=claims.get('email','').lower()
    if claims.get('email_verified') is not True or not email.endswith('@'+os.environ['OIDC_DOMAIN'].lower()):abort(403)
    name='oidc:'+claims['iss']+'|'+claims['sub']
    admin=int(email in os.getenv('OIDC_ADMINS','').lower().split(','))
    db().execute('INSERT INTO people(name,admin) VALUES(?,?) ON CONFLICT(name) DO UPDATE SET admin=excluded.admin',(name,admin))
    db().commit()
    sign_in(db().execute('SELECT id FROM people WHERE name=?',(name,)).fetchone()[0])
    session['display']=email
    return redirect('/')

@app.get('/')
def index():
    return (web/'index.html').read_text(encoding='utf-8').replace('<head>','<head><meta name="campus-server" content="1">')

@app.get('/<path:filename>')
def asset(filename):
    return send_from_directory(web,filename)

@app.after_request
def headers(resp):
    resp.headers.update({'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Cache-Control':'no-store' if request.path.startswith('/api/') else 'no-cache',
        'Content-Security-Policy':"default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; worker-src 'self' blob:; frame-ancestors 'none'; object-src 'none'; base-uri 'none'"})
    return resp

@app.before_request
def load():
    if request.path.startswith('/api/'):
        if request.headers.get('X-Percurso')!='1' or (request.method=='POST' and (not request.is_json or request.headers.get('Origin')!=origin)):abort(403)
        g.person=db().execute('SELECT * FROM people WHERE id=?',(session.get('uid'),)).fetchone()
        if request.path not in ['/api/login','/api/session'] and not g.person:abort(401)
        if request.method=='POST' and not isinstance(request.json,dict):abort(400)

@app.errorhandler(400)
@app.errorhandler(401)
@app.errorhandler(403)
@app.errorhandler(409)
@app.errorhandler(413)
@app.errorhandler(429)
def failure(e):
    return jsonify(error={401:'Confira usuário e senha ou entre novamente.',403:'Acesso restrito. Verifique o endereço do servidor.',409:'A conta mudou em outra janela.',413:'Dados muito grandes.',429:'Limite temporário atingido. Tente mais tarde.'}.get(e.code,'Dados inválidos.')),e.code

@app.get('/api/session')
def info():
    p=g.person
    u=None
    reviews=[]
    if p:
        u=dict(id=p['id'],name=session.get('display',p['name']),admin=bool(p['admin']),revision=p['revision'],snapshot=json.loads(p['snapshot'] or 'null'))
        reviews=[dict(r) for r in db().execute("""SELECT plans.id,stamp,plan,comment,owner=? AS mine,
          CASE WHEN people.hash IS NULL THEN 'Aluno '||owner ELSE people.name END AS name
          FROM plans JOIN people ON owner=people.id WHERE owner=? OR ?=1 ORDER BY plans.id DESC""",(p['id'],p['id'],p['admin']))]
    return jsonify(curricula=[dict(id=r['id'],program=json.loads(r['program'])) for r in db().execute('SELECT * FROM curricula ORDER BY code')] if p else [],offers=[dict(r) for r in db().execute("SELECT * FROM offerings ORDER BY term,code,day,start")] if p else [],user=u,oidc=oidc,password=password,ai=bool(os.getenv('OPENAI_API_KEY') and os.getenv('OPENAI_MODEL')),
       events=[dict(r) for r in db().execute('SELECT * FROM events ORDER BY day')] if p else [],reviews=reviews)

limits={}
lock=threading.Lock()
def throttle(key,maximum,period):
    with lock:
        now=time.monotonic()
        hits=limits[key]=[t for t in limits.get(key,[]) if now-t<period]
        if len(hits)>=maximum:abort(429)
        hits.append(now)

def string(k,n):
    v=request.json.get(k)
    if not isinstance(v,str) or not v.strip() or len(v)>n:abort(400)
    return v

@app.post('/api/login')
def auth():
    if not password:abort(403)
    throttle(('login',request.remote_addr),12,60)
    p=db().execute('SELECT * FROM people WHERE name=?',(string('name',60),)).fetchone()
    if not p or not p['hash'] or not check_password_hash(p['hash'],string('password',256)):abort(401)
    sign_in(p['id'])
    return jsonify(ok=True)

@app.post('/api/logout')
def logout():
    session.clear()
    return jsonify(ok=True)

@app.post('/api/sync')
def sync():
    x=request.json
    snap=x.get('snapshot')
    if x.get('uid')!=g.person['id'] or not isinstance(snap,dict) or snap.get('version')!=2 or type(x.get('revision'))!=int:abort(400)
    cur=db().execute('UPDATE people SET snapshot=?,revision=revision+1 WHERE id=? AND revision=?',
       (json.dumps(snap,ensure_ascii=False),g.person['id'],x['revision']))
    if not cur.rowcount:abort(409)
    db().commit()
    return jsonify(revision=x['revision']+1)

@app.post('/api/<action>')
def edit(action):
    uid=g.person['id']
    ident=request.json.get('id')
    if action in ('publish','unpublish','reply','offer','withdraw','catalog','retire') and not g.person['admin']:abort(403)
    if action in ('unpublish','reply','revoke','withdraw','retire') and type(ident)!=int:abort(400)
    if action=='retire':
        db().execute('DELETE FROM curricula WHERE id=?',(ident,))
    elif action=='catalog':
        # Publicar somente a estrutura curricular. O perfil pessoal fica de fora.
        snap=json.loads(g.person['snapshot'] or '{}')
        matrix=snap.get('program',{})
        if not matrix.get('complete') or matrix.get('preset') or not matrix.get('rows') or not matrix.get('title'):abort(400)
        allowed={k:matrix[k] for k in ('school','title','version','complete')}
        allowed['rows']=[{k:r[k] for k in ('code','name','period','hours','deps')} for r in matrix['rows']]
        allowed['requirements']=[{k:r[k] for k in ('name','required')} for r in matrix['requirements']]
        key=json.dumps([matrix[k].strip().lower() for k in ('school','title','version')])
        db().execute('INSERT INTO curricula(code,program) VALUES(?,?) ON CONFLICT(code) DO UPDATE SET program=excluded.program',(key,json.dumps(allowed,ensure_ascii=False)))
    elif action=='publish':
        day=string('day',10)
        try: datetime.date.fromisoformat(day)
        except ValueError:abort(400)
        db().execute('INSERT INTO events(day,kind,label) VALUES (?,?,?)',(day,'Coordenação · '+string('kind',25),string('label',150)))
    elif action=='unpublish': db().execute('DELETE FROM events WHERE id=?',(ident,))
    elif action=='offer':
        import re
        x=request.json
        program=string('program',600)
        if program=='ep':
            d=json.loads((web/'data.json').read_text(encoding='utf-8'))
        else:
            import unicodedata
            profile=json.loads(g.person['snapshot'] or '{}').get('program',{})
            def norm(v):return ''.join(c for c in unicodedata.normalize('NFD',v.strip().lower()) if not unicodedata.combining(c))
            if program!='|'.join(norm(profile.get(k,'')) for k in ('school','title','version')):abort(400)
            d={'courses':profile.get('rows',[]),'extraCatalog':[]}
        if x.get('code') not in {a['code'] for a in d['courses']+d['extraCatalog']} or not re.fullmatch(r'20[0-9]{2}\.[12]',string('term',6)):abort(400)
        if type(x.get('day'))!=int or not 0<=x['day']<7 or not all(re.fullmatch(r'(?:[01][0-9]|2[0-3]):[0-5][0-9]',string(k,5)) for k in ['start','end']) or x['start']>=x['end']:abort(400)
        db().execute('INSERT INTO offerings(code,term,day,start,end,label,program) VALUES(?,?,?,?,?,?,?)',(x['code'],x['term'],x['day'],x['start'],x['end'],string('label',60),program))
    elif action=='withdraw':db().execute('DELETE FROM offerings WHERE id=?',(ident,))
    elif action=='share':
        throttle(('share',uid),10,60)
        db().execute('INSERT INTO plans(owner,stamp,plan) VALUES (?,?,?)',(uid,datetime.date.today().strftime('%d/%m/%Y'),string('plan',18000)))
    elif action=='reply': db().execute('UPDATE plans SET comment=? WHERE id=?',(string('comment',1200),ident))
    elif action=='revoke': db().execute('DELETE FROM plans WHERE id=? AND owner=?',(ident,uid))
    elif action=='ai':
        if not os.getenv('OPENAI_API_KEY') or not os.getenv('OPENAI_MODEL'):abort(403)
        throttle(('ai',uid),20,3600)
        try:
            result=requests.post('https://api.openai.com/v1/responses',headers={'Authorization':'Bearer '+os.environ['OPENAI_API_KEY']},
              json={'model':os.environ['OPENAI_MODEL'],'store':False,'max_output_tokens':600,
              'instructions':'Oriente o aluno em português com concisão. Use somente os dados acadêmicos apresentados. Não invente regras, prazos, notas ou atos oficiais. Não execute ações.',
              'input':string('question',450)+'\nDados da consulta: '+string('context',9000)},timeout=30)
            result.raise_for_status()
            answer='\n'.join(part['text'] for item in result.json()['output'] for part in item.get('content',[]) if part.get('type')=='output_text')
            if answer:return jsonify(answer=answer)
        except (requests.RequestException,ValueError,KeyError):pass
        return jsonify(error='IA indisponível. A orientação local continua disponível.'),503
    else:abort(404)
    db().commit()
    return jsonify(ok=True)

if __name__=='__main__':
    if len(sys.argv)>1:
        if len(sys.argv)!=4 or sys.argv[1]!='criar' or sys.argv[2] not in ('aluno','admin'):sys.exit('Use criar aluno USUARIO ou criar admin USUARIO')
        name=sys.argv[3]
        if not name.strip() or len(name)>60 or ':' in name:sys.exit('Nome inválido')
        pw=getpass.getpass('Senha de 12 a 256 caracteres: ')
        if not 12<=len(pw)<=256 or pw!=getpass.getpass('Repita: '):sys.exit('Confira a senha.')
        with app.app_context():
            db().execute('INSERT INTO people(name,hash,admin) VALUES(?,?,?)',(name,generate_password_hash(pw),int(sys.argv[2]=='admin')))
            db().commit()
    else:
        from waitress import serve
        print(origin,flush=True)
        serve(app,host='127.0.0.1',port=int(os.getenv('PORT','8080')))
