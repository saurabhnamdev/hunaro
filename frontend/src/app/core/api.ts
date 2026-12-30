import { Injectable, signal } from '@angular/core';

export class ApiError extends Error {
  constructor(
    /** 0 means the server could not be reached. */
    readonly status: number,
    readonly code: string,
    message: string,
    readonly fields: Record<string, string> = {},
  ) {
    super(message);
  }
  get offline() {
    return this.status === 0;
  }
}

/** Talks to the server. The access token lives in memory only; the refresh token is an HttpOnly cookie. */
@Injectable({ providedIn: 'root' })
export class Api {
  private access = '';
  private refreshing: Promise<any> | null = null;
  /** The person this device belongs to. Set by Session. */
  userId: () => number | undefined = () => undefined;
  /** Set when the server ends the session: a code such as "session_ended" or "shop_inactive". */
  readonly ended = signal('');

  setAccess(token: string) {
    this.access = token;
    if (token) this.ended.set('');
  }

  get<T = any>(path: string, params?: Record<string, string | number | undefined>, timeout?: number): Promise<T> {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(params ?? {})) if (value !== undefined && value !== '') query.set(key, String(value));
    const text = query.toString();
    return this.call('GET', text ? `${path}?${text}` : path, undefined, timeout);
  }
  post<T = any>(path: string, body: unknown = {}, timeout?: number): Promise<T> {
    return this.call('POST', path, body, timeout);
  }
  patch<T = any>(path: string, body: unknown): Promise<T> {
    return this.call('PATCH', path, body);
  }
  delete<T = any>(path: string): Promise<T> {
    return this.call('DELETE', path);
  }

  async download(path: string, filename: string) {
    const response = await this.authorized('GET', path);
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }

  /** Get a new access token using the cookie. Parallel callers share one request. */
  refresh(): Promise<any> {
    this.refreshing ??= this.send('POST', 'auth/refresh', {}, false)
      .then((response) => response.json())
      .then((data) => {
        // Somebody else signed in from another tab: never send this person's work as theirs.
        const mine = this.userId();
        if (mine !== undefined && data.user.id !== mine) throw new ApiError(401, 'session_ended', 'Please sign in again.');
        this.setAccess(data.access);
        return data;
      })
      .finally(() => (this.refreshing = null));
    return this.refreshing;
  }

  /** Requests that must not trigger a session refresh. */
  async open<T = any>(method: string, path: string, body?: unknown): Promise<T> {
    return this.parse(await this.send(method, path, body, false));
  }

  private async call<T>(method: string, path: string, body?: unknown, timeout?: number): Promise<T> {
    return this.parse(await this.authorized(method, path, body, timeout));
  }

  private async parse(response: Response) {
    return response.status === 204 ? undefined : response.json();
  }

  private async authorized(method: string, path: string, body?: unknown, timeout?: number): Promise<Response> {
    try {
      if (!this.access) await this.refresh();
      try {
        return await this.send(method, path, body, true, timeout);
      } catch (error) {
        if (!(error instanceof ApiError) || error.status !== 401) throw error;
        await this.refresh();
        return await this.send(method, path, body, true, timeout);
      }
    } catch (error) {
      if (error instanceof ApiError && (error.status === 401 || ['shop_inactive', 'account_inactive'].includes(error.code))) {
        this.access = '';
        this.ended.set(error.status === 401 ? 'session_ended' : error.code);
      }
      throw error;
    }
  }

  private async send(method: string, path: string, body: unknown, withToken: boolean, timeout = 25_000): Promise<Response> {
    const headers: Record<string, string> = {};
    if (withToken) headers['Authorization'] = `Bearer ${this.access}`;
    const isForm = body instanceof FormData;
    if (body !== undefined && !isForm) headers['Content-Type'] = 'application/json';
    let response: Response;
    try {
      response = await fetch(`/api/${path}`, {
        method, headers, body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
        credentials: 'same-origin', signal: AbortSignal.timeout(isForm ? 60_000 : timeout),
      });
    } catch {
      throw new ApiError(0, 'offline', 'No internet. Please try again when you are connected.');
    }
    if (response.ok) return response;
    const data = await response.json().catch(() => null);
    // A gateway error page (no JSON) means the server is down, so treat it as unreachable.
    if (!data && response.status >= 502) throw new ApiError(0, 'offline', 'The server is not reachable. Please try again.');
    throw new ApiError(response.status, data?.code ?? 'error', data?.message ?? 'Something went wrong. Please try again.', data?.fields);
  }
}
