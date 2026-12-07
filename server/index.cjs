const { existsSync }=require('node:fs');
const { resolve }=require('node:path');
const env=resolve(__dirname,'../.env'); if(existsSync(env))process.loadEnvFile(env);
const {createApp}=require('./app.cjs');
(async()=>{ const app=await createApp();const port=Number(process.env.PORT||3000);app.server.listen(port,process.env.NODE_ENV==='production'?'0.0.0.0':'127.0.0.1',()=>console.log(`TaskFlow: http://127.0.0.1:${port}`));app.server.on('error',e=>{console.error('No se pudo iniciar:',e.code);process.exit(1);});for(const signal of ['SIGINT','SIGTERM'])process.once(signal,async()=>{await app.close();process.exit(0);});})().catch(e=>{console.error('No se pudo iniciar TaskFlow:',e.message);process.exit(1);});
