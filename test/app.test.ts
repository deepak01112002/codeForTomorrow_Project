import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp, type Dependencies, type Message } from '../src/app.js';

const chatId='e32f64b6-b7a7-4e95-bde7-1e9856a35383';
let users:Set<string>, records:Message[], pair:boolean;
function setup() {
  const d:Dependencies={
    async authenticate(token){if(!['alice','bob','eve'].includes(token)) throw Error(); return token;},
    async register(id){users.add(id);},
    async createChat(a,b){if(!users.has(a)||!users.has(b)) return null; pair=true; return chatId;},
    async member(id,uid){return pair && id===chatId && ['alice','bob'].includes(uid);},
    async chats(uid){return pair && ['alice','bob'].includes(uid)?[{chatId,memberIds:['alice','bob']}]:[];},
    async send(_chat,senderId,text){const m={id:String(records.length+1),senderId,text,timestamp:new Date().toISOString(),readBy:{}}; records.push(m); return m;},
    async messages(_chat,limit){return records.slice(-limit);},
    async read(_chat,id,uid){const m=records.find(x=>x.id===id); if(!m)return false; m.readBy[uid] ??= 'read'; return true;},
    async lastSeen(_chat,id){return records.some(x=>x.id===id)?'ok':'missing';}
  }; return createApp(d);
}
beforeEach(()=>{users=new Set(); records=[]; pair=false;});
describe('chat API',()=>{
  it('registers users and completes all six flows',async()=>{
    const app=setup(), auth=(user:string)=>({Authorization:`Bearer ${user}`});
    await request(app).get('/user/bob/chats').set(auth('bob')).expect(200);
    const chat=await request(app).post('/chat/create').set(auth('alice')).send({userAId:'alice',userBId:'bob'}).expect(200);
    expect(chat.body.chatId).toBe(chatId);
    await request(app).post('/chat/create').set(auth('bob')).send({userAId:'bob',userBId:'alice'}).expect(200,{chatId});
    const sent=await request(app).post(`/chat/${chatId}/message/send`).set(auth('alice')).send({senderId:'alice',text:'hello'}).expect(201);
    const list=await request(app).get(`/chat/${chatId}/messages?limit=50`).set(auth('bob')).expect(200); expect(list.body.messages[0].text).toBe('hello');
    await request(app).post(`/chat/${chatId}/message/${sent.body.id}/read`).set(auth('bob')).send({userId:'bob'}).expect(200);
    await request(app).post(`/chat/${chatId}/lastseen`).set(auth('bob')).send({userId:'bob',messageId:sent.body.id}).expect(200);
    const chats=await request(app).get('/user/alice/chats').set(auth('alice')).expect(200); expect(chats.body.chats).toHaveLength(1);
  });
  it('rejects unauthenticated, impersonated, invalid and nonmember requests',async()=>{
    const app=setup();
    await request(app).get('/user/alice/chats').expect(401);
    await request(app).get('/user/bob/chats').set('Authorization','Bearer alice').expect(403);
    await request(app).post('/chat/create').set('Authorization','Bearer alice').send({userAId:'alice',userBId:'alice'}).expect(400);
    await request(app).post('/chat/create').set('Authorization','Bearer alice').send({userAId:'alice',userBId:'bob'}).expect(404);
    pair=true;
    await request(app).get(`/chat/${chatId}/messages`).set('Authorization','Bearer eve').expect(404);
    await request(app).get(`/chat/${chatId}/messages?limit=0`).set('Authorization','Bearer alice').expect(400);
    await request(app).post(`/chat/${chatId}/message/send`).set('Authorization','Bearer alice').send({senderId:'bob',text:'hi'}).expect(403);
  });
});
