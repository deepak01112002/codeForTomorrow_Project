import 'dotenv/config';
import pg from 'pg';
import { applicationDefault, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { createApp } from './app.js';
import { createStorage } from './storage.js';

const databaseUrl=process.env.DATABASE_URL, projectId=process.env.FIREBASE_PROJECT_ID;
if(!databaseUrl || !projectId) throw new Error('DATABASE_URL and FIREBASE_PROJECT_ID are required');
const port=Number(process.env.PORT ?? 3000);
if(!Number.isInteger(port) || port<1 || port>65535) throw new Error('Invalid PORT');
const firebase=initializeApp({projectId,credential:applicationDefault()});
const pool=new pg.Pool({connectionString:databaseUrl});
await pool.query('SELECT 1');
const server=createApp(createStorage(pool,getAuth(firebase),getFirestore(firebase))).listen(port,()=>console.log(`Listening on ${port}`));
for (const signal of ['SIGINT','SIGTERM'] as const) process.on(signal,()=>{ server.close(()=>{ void pool.end().then(()=>process.exit(0)); }); });
