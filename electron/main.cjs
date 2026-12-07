const {app,BrowserWindow,dialog}=require('electron');
const {resolve}=require('node:path');
const {existsSync}=require('node:fs');
const env=resolve(__dirname,'../.env');if(existsSync(env))process.loadEnvFile(env);
let backend, target, mainWindow;
async function start() {
  const input=process.argv.find(a=>a.startsWith('--url='))?.slice(6)||process.env.TASKFLOW_WEB_URL;
  if(input){const url=new URL(input);if(url.protocol!=='https:'||url.username||url.password||url.pathname!=='/'||url.search||url.hash)throw Error('Usa una URL HTTPS de la aplicación sin rutas.');target=url.origin;}
  else {const {createApp}=require('../server/app.cjs');backend=await createApp({production:false,origin:'',dir:resolve(__dirname,'../data'),mongoUri:''});await new Promise((ok,no)=>{backend.server.once('error',no);backend.server.listen(0,'127.0.0.1',ok);});target=`http://127.0.0.1:${backend.server.address().port}`;}
  createWindow();
}
function createWindow(){mainWindow=new BrowserWindow({width:1200,height:820,minWidth:760,minHeight:560,autoHideMenuBar:true,title:'TaskFlow | Escritorio',backgroundColor:'#f4f6fb',webPreferences:{nodeIntegration:false,contextIsolation:true,sandbox:true,webSecurity:true}});mainWindow.webContents.setWindowOpenHandler(()=>({action:'deny'}));mainWindow.webContents.on('will-navigate',(e,url)=>{if(new URL(url).origin!==target)e.preventDefault();});mainWindow.webContents.on('will-redirect',(e,url)=>{if(new URL(url).origin!==target)e.preventDefault();});mainWindow.webContents.session.setPermissionRequestHandler((_w,_p,cb)=>cb(false));mainWindow.loadURL(target).catch(()=>dialog.showErrorBox('TaskFlow','No se pudo abrir la aplicación. Revisa la conexión o la URL.'));}
app.whenReady().then(start).catch(e=>{dialog.showErrorBox('Error de inicio',e.message);app.quit();});
app.on('activate',()=>{if(target&&BrowserWindow.getAllWindows().length===0)createWindow();});
app.on('window-all-closed',()=>{if(process.platform!=='darwin')app.quit();});
app.on('before-quit',()=>{if(backend){backend.server.close();backend.store.close().catch(()=>{});}});
