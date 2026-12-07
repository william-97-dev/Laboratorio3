const http = require('node:http');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { randomUUID, randomBytes, scrypt, timingSafeEqual, createHash } = require('node:crypto');
const { promisify } = require('node:util');
const { openStore } = require('./store.cjs');
const derive = promisify(scrypt);
const COOKIE='taskflow_session';
const TTL=7*24*60*60*1000;
const hashToken = t => createHash('sha256').update(t).digest('hex');
const publicUser = ({id,username,email}) => ({id,username,email});
const publicTask = ({owner,...t}) => t;
const categories=['Estudio','Trabajo','Personal','Otros'];
const priorities=['Baja','Media','Alta'];
const statuses=['Pendiente','En progreso','Completada'];
class HttpError extends Error { constructor(status,message){super(message);this.status=status;} }
const fail=(status,message)=>{throw new HttpError(status,message);};
const string=(v)=>typeof v==='string'?v.trim():'';
async function hashPassword(password) { const salt=randomBytes(16).toString('hex'); return `${salt}:${(await derive(password,salt,64)).toString('hex')}`; }
async function verifyPassword(password,hash) { const [salt,key]=hash.split(':'); return timingSafeEqual(Buffer.from(key,'hex'),await derive(password,salt,64)); }
function credentials(data,register) {
  const email=string(data.email).toLowerCase(), username=string(data.username).toLowerCase(), password=data.password;
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.length>254) fail(400,'Escribe un correo válido.');
  if(typeof password!=='string'||password.length<1||password.length>128) fail(400,'Contraseña inválida.');
  if(register && !/^[a-z0-9_-]{3,30}$/.test(username)) fail(400,'El usuario debe tener de 3 a 30 caracteres: letras, números, guion o guion bajo.');
  if(register && password.length<12) fail(400,'Usa una contraseña de al menos 12 caracteres.');
  return {email,username,password};
}
function taskInput(d) {
  const title=string(d.title),description=string(d.description),dueDate=string(d.dueDate);
  if(!title||title.length>100||description.length>500) fail(400,'El título es obligatorio (máximo 100 caracteres) y la descripción admite 500.');
  if(!categories.includes(d.category)||!priorities.includes(d.priority)||!statuses.includes(d.status)) fail(400,'Revisa categoría, prioridad y estado.');
  if(dueDate && (!/^\d{4}-\d{2}-\d{2}$/.test(dueDate)||!Number.isFinite(Date.parse(dueDate))||new Date(dueDate).toISOString().slice(0,10)!==dueDate)) fail(400,'Fecha inválida.');
  return {title,description,category:d.category,priority:d.priority,status:d.status,dueDate};
}
async function body(req) {
  if(!String(req.headers['content-type']).startsWith('application/json')) fail(415,'Se requiere JSON.');
  let size=0, chunks=[]; for await(const chunk of req) { size+=chunk.length; if(size>16384) fail(413,'Solicitud demasiado grande.'); chunks.push(chunk); }
  try { const d=JSON.parse(Buffer.concat(chunks)); if(!d||typeof d!=='object'||Array.isArray(d)) throw Error(); return d; } catch { fail(400,'Datos inválidos.'); }
}
function cookieToken(req) { const match=String(req.headers.cookie||'').match(/(?:^|;\s*)taskflow_session=([a-f0-9]{64})(?:;|$)/); return match?.[1]; }
function headers(res) {
  res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
  res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('X-Frame-Options','DENY');res.setHeader('Cache-Control','no-store');
}
function send(res,status,data) { res.statusCode=status; if(data===undefined) return res.end(); res.setHeader('Content-Type','application/json; charset=utf-8');res.end(JSON.stringify(data)); }
async function createApp(options={}) {
  const production=options.production??process.env.NODE_ENV==='production';
  const origin=options.origin??(process.env.PUBLIC_ORIGIN||process.env.RENDER_EXTERNAL_URL);
  if(production && (!origin || new URL(origin).origin!==origin || !origin.startsWith('https://'))) throw Error('Configura PUBLIC_ORIGIN como origen HTTPS sin barra final.');
  const store=await openStore({dir:options.dir||process.env.DATA_DIR||resolve(__dirname,'../data'),mongoUri:options.mongoUri??process.env.MONGODB_URI,mongoDatabase:process.env.MONGODB_DATABASE||'taskflow',production});
  const assets={ '/':['index.html','text/html'], '/app.js':['app.js','text/javascript'], '/styles.css':['styles.css','text/css'] };
  const rates=new Map();
  function limit(req) { const now=Date.now(); for(const [key,value] of rates) if(value.until<=now)rates.delete(key); const key=production?String(req.headers['x-forwarded-for']||req.socket.remoteAddress).split(',').at(-1).trim():req.socket.remoteAddress; const r=rates.get(key)||{count:0,until:now+15*60*1000}; if(++r.count>30)fail(429,'Demasiados intentos. Intenta nuevamente en unos minutos.');rates.set(key,r); }
  function setCookie(res,token,maxAge) { res.setHeader('Set-Cookie',`${COOKIE}=${token}; Path=/api; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${production?'; Secure':''}`); }
  async function revoke(req) { const token=cookieToken(req); if(token)await store.deleteSession(hashToken(token)); }
  async function login(req,res,user) { await revoke(req); const token=randomBytes(32).toString('hex'); await store.createSession({id:hashToken(token),owner:user.id,expires:Date.now()+TTL});setCookie(res,token,TTL/1000); }
  async function authenticate(req) { const token=cookieToken(req),session=token&&await store.session(hashToken(token)),user=session&&await store.userById(session.owner); if(!user)fail(401,'Inicia sesión para continuar.'); return user; }
  const server=http.createServer(async(req,res)=>{
    headers(res);
    try {
      const path=new URL(req.url,'http://localhost').pathname, method=req.method;
      if(!production&&!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.host||''))fail(403,'Host local no permitido.');
      if(method==='GET' && assets[path]) { const [file,type]=assets[path];res.setHeader('Content-Type',`${type}; charset=utf-8`);return res.end(readFileSync(resolve(__dirname,'../public',file))); }
      if(path==='/api/health'&&method==='GET')return send(res,200,{app:'taskflow',ok:true});
      if(!path.startsWith('/api/'))return send(res,404,{message:'Página no encontrada.'});
      if(!['GET','HEAD'].includes(method)) { const expected=origin||`http://${req.headers.host}`; if(req.headers.origin!==expected||req.headers['x-taskflow']!=='1')fail(403,'Origen de solicitud no permitido.'); }
      if(path==='/api/auth/register'&&method==='POST') { limit(req);const {email,username,password}=credentials(await body(req),true);const user={id:randomUUID(),email,username,passwordHash:await hashPassword(password)};if(!await store.createUser(user))fail(409,'El correo o usuario ya está registrado.');await login(req,res,user);return send(res,201,{user:publicUser(user)}); }
      if(path==='/api/auth/login'&&method==='POST') { limit(req);const {email,password}=credentials(await body(req),false);const user=await store.userByEmail(email);const valid=await verifyPassword(password,user?.passwordHash||`${'0'.repeat(32)}:${'0'.repeat(128)}`);if(!user||!valid)fail(401,'Correo o contraseña incorrectos.');await login(req,res,user);return send(res,200,{user:publicUser(user)}); }
      if(path==='/api/auth/logout'&&method==='POST') { await revoke(req);setCookie(res,'',0);return send(res,204); }
      const user=await authenticate(req);
      if(path==='/api/auth/me'&&method==='GET')return send(res,200,{user:publicUser(user)});
      if(path==='/api/tasks'&&method==='GET')return send(res,200,{tasks:(await store.list(user.id)).map(publicTask)});
      if(path==='/api/tasks'&&method==='POST') { const now=new Date().toISOString(),t=await store.create({id:randomUUID(),owner:user.id,...taskInput(await body(req)),createdAt:now,updatedAt:now});return send(res,201,{task:publicTask(t)}); }
      const match=path.match(/^\/api\/tasks\/([a-f0-9-]{36})$/);
      if(match) { const id=match[1]; if(method==='GET') {const t=await store.get(user.id,id);if(!t)fail(404,'Tarea no encontrada.');return send(res,200,{task:publicTask(t)});} if(method==='PUT') {const t=await store.update(user.id,id,{...taskInput(await body(req)),updatedAt:new Date().toISOString()});if(!t)fail(404,'Tarea no encontrada.');return send(res,200,{task:publicTask(t)});} if(method==='DELETE'){if(!await store.remove(user.id,id))fail(404,'Tarea no encontrada.');return send(res,204);} }
      return send(res,404,{message:'Ruta no encontrada.'});
    } catch(e) { if(!e.status)console.error('Error interno:',e.name);if(!res.headersSent)send(res,e.status||500,{message:e.status?e.message:'Ocurrió un error en el servidor.'});else res.end(); }
  });
  return {server,store,async close(){await new Promise(r=>server.close(r));await store.close();}};
}
module.exports={createApp};
