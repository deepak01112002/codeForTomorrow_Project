import express, { type NextFunction, type Request, type Response } from 'express';
import { z, ZodError } from 'zod';

export type Message = { id: string; senderId: string; text: string; timestamp: string; readBy: Record<string, string> };
export interface Dependencies {
  authenticate(token: string): Promise<string>;
  register(uid: string): Promise<void>;
  createChat(a: string, b: string): Promise<string | null>;
  member(chatId: string, uid: string): Promise<boolean>;
  chats(uid: string): Promise<Array<{chatId: string; memberIds: string[]}>>;
  send(chatId: string, senderId: string, text: string): Promise<Message>;
  messages(chatId: string, limit: number): Promise<Message[]>;
  read(chatId: string, messageId: string, uid: string): Promise<boolean>;
  lastSeen(chatId: string, messageId: string, uid: string): Promise<'ok' | 'missing' | 'older'>;
}
class HttpError extends Error { constructor(public status: number, message: string) { super(message); } }
const id = z.string().min(1).max(128).regex(/^[^/]+$/);
const uuid = z.string().uuid();
const messageIdSchema = id.refine(value => value !== '.' && value !== '..', 'Invalid message ID');
const asyncRoute = (fn: (req: Request, res: Response) => Promise<void>) => (req: Request, res: Response, next: NextFunction) => { void fn(req, res).catch(next); };

export function createApp(deps: Dependencies) {
  const app = express();
  app.use(express.json({ limit: '16kb' }));
  app.get('/health', (_req, res) => { res.json({ status: 'ok' }); });
  app.use((req, res, next) => { void (async () => {
    const header = req.header('authorization');
    if (!header?.startsWith('Bearer ') || !header.slice(7).trim()) throw new HttpError(401, 'Bearer token required');
    let uid: string;
    try { uid = await deps.authenticate(header.slice(7)); } catch { throw new HttpError(401, 'Invalid token'); }
    await deps.register(uid);
    res.locals.uid = uid; next();
  })().catch(next); });
  return installRoutes(app, deps);
}

function installRoutes(app: express.Express, deps: Dependencies) {
  const uid = (res: Response): string => res.locals.uid as string;
  const acting = (value: string, res: Response) => { if (value !== uid(res)) throw new HttpError(403, 'User does not match authenticated identity'); };
  const authorize = async (chatId: string, res: Response) => { if (!await deps.member(chatId, uid(res))) throw new HttpError(404, 'Chat not found'); };
  app.post('/chat/create', asyncRoute(async (req, res) => {
    const body = z.object({userAId:id,userBId:id}).strict().parse(req.body);
    if (body.userAId === body.userBId) throw new HttpError(400, 'Users must be different');
    if (uid(res) !== body.userAId && uid(res) !== body.userBId) throw new HttpError(403, 'Caller must be a chat member');
    const chatId = await deps.createChat(body.userAId, body.userBId);
    if (!chatId) throw new HttpError(404, 'User not found');
    res.json({chatId});
  }));
  app.post('/chat/:chatId/message/send', asyncRoute(async (req, res) => {
    const chatId = uuid.parse(req.params.chatId); const body = z.object({senderId:id,text:z.string().trim().min(1).max(4000)}).strict().parse(req.body);
    acting(body.senderId,res); await authorize(chatId,res); res.status(201).json(await deps.send(chatId,body.senderId,body.text));
  }));
  app.get('/chat/:chatId/messages', asyncRoute(async (req, res) => {
    const chatId = uuid.parse(req.params.chatId); const limit = z.coerce.number().int().min(1).max(100).default(50).parse(req.query.limit);
    await authorize(chatId,res); res.json({messages:await deps.messages(chatId,limit)});
  }));
  app.post('/chat/:chatId/message/:messageId/read', asyncRoute(async (req, res) => {
    const chatId=uuid.parse(req.params.chatId), messageId=messageIdSchema.parse(req.params.messageId); const body=z.object({userId:id}).strict().parse(req.body);
    acting(body.userId,res); await authorize(chatId,res); if (!await deps.read(chatId,messageId,body.userId)) throw new HttpError(404,'Message not found'); res.json({success:true});
  }));
  app.post('/chat/:chatId/lastseen', asyncRoute(async (req, res) => {
    const chatId=uuid.parse(req.params.chatId); const body=z.object({userId:id,messageId:messageIdSchema}).strict().parse(req.body);
    acting(body.userId,res); await authorize(chatId,res); const result=await deps.lastSeen(chatId,body.messageId,body.userId);
    if(result==='missing') throw new HttpError(404,'Message not found'); if(result==='older') throw new HttpError(409,'Last seen cannot move backwards'); res.json({success:true});
  }));
  app.get('/user/:userId/chats', asyncRoute(async (req,res) => { const userId=id.parse(req.params.userId); acting(userId,res); res.json({chats:await deps.chats(userId)}); }));
  app.use((_req,res) => { res.status(404).json({error:'Not found'}); });
  app.use((err: unknown,_req:Request,res:Response,_next:NextFunction) => {
    if(err instanceof ZodError) { res.status(400).json({error:'Invalid request',details:err.issues}); return; }
    if(err instanceof HttpError) { res.status(err.status).json({error:err.message}); return; }
    if (err instanceof SyntaxError && 'body' in err) { res.status(400).json({error:'Invalid JSON'}); return; }
    console.error(err); res.status(500).json({error:'Internal server error'});
  });
  return app;
}
