import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Request, RequestHandler, Response } from 'express';
import type { AppConfig } from '../config/env.js';
import { HttpError } from '../utils/errors.js';

export class Authentication {
  private readonly sessions = new Map<string, number>();
  private readonly secretHash: Buffer;

  constructor(private readonly config: AppConfig) {
    this.secretHash = createHash('sha256').update(config.apiKey).digest();
  }

  validKey(value: unknown): boolean {
    return typeof value === 'string' && timingSafeEqual(this.secretHash, createHash('sha256').update(value).digest());
  }

  private sessionId(request: Request): string | undefined {
    const raw = request.headers.cookie?.split(';').map((value) => value.trim()).find((value) => value.startsWith('lan_session='));
    const id = raw?.slice('lan_session='.length);
    if (!id || !/^[a-f0-9]{64}$/.test(id)) return;
    return id;
  }

  authenticated(request: Request): boolean {
    const id = this.sessionId(request);
    if (!id) return false;
    const expires = this.sessions.get(id);
    if (!expires) return false;
    if (expires <= Date.now()) { this.sessions.delete(id); return false; }
    return true;
  }

  validateOrigin(request: Request): void {
    const origin = request.get('origin');
    const expected = this.config.publicOrigin ?? `${request.protocol}://${request.get('host')}`;
    if (origin !== expected) throw new HttpError(403, 'CSRF_REJECTED', 'Request origin is not allowed');
  }

  login(request: Request, response: Response): void {
    this.validateOrigin(request);
    if (!this.validKey(request.body?.apiKey)) throw new HttpError(401, 'UNAUTHORIZED', 'Invalid access key');
    for (const [id, expires] of this.sessions) if (expires <= Date.now()) this.sessions.delete(id);
    if (this.sessions.size >= 10_000) throw new HttpError(503, 'SESSION_CAPACITY', 'Session capacity reached');
    const previous = this.sessionId(request);
    if (previous) this.sessions.delete(previous);
    const id = randomBytes(32).toString('hex');
    this.sessions.set(id, Date.now() + this.config.sessionTtlMs);
    response.cookie('lan_session', id, { httpOnly: true, sameSite: 'strict', secure: request.secure || Boolean(this.config.publicOrigin), path: this.config.apiPrefix, maxAge: this.config.sessionTtlMs });
    response.json({ authenticated: true });
  }

  logout(request: Request, response: Response): void {
    this.validateOrigin(request);
    const id = this.sessionId(request);
    if (id) this.sessions.delete(id);
    response.clearCookie('lan_session', { httpOnly: true, sameSite: 'strict', secure: request.secure || Boolean(this.config.publicOrigin), path: this.config.apiPrefix });
    response.json({ authenticated: false });
  }

  protect: RequestHandler = (request, _response, next): void => {
    try {
      if (this.validKey(request.get('x-api-key'))) { next(); return; }
      if (!this.authenticated(request)) throw new HttpError(401, 'UNAUTHORIZED', 'Authentication required');
      if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method)) this.validateOrigin(request);
      next();
    } catch (error) { next(error); }
  };
}
