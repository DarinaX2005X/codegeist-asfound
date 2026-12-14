// One door to Jira, JSM and Confluence REST. jira.ts, jsm.ts and confluence.ts (02.1) build on `AtlassianClient`;
// services never import @forge/api directly, so the judge path can swap in the recording fake.
// Proven on the demo site (PLAN, probes 1, 2, 6, 7): asApp creates projects, service desks, spaces, issues, requests, pages.

export type Product = 'jira' | 'confluence';
export type Actor = 'user' | 'app';

export interface AtlassianRequest {
  product: Product;
  as: Actor;
  method: 'GET' | 'POST' | 'PUT' | 'DELETE';
  path: string;              // already encoded, e.g. built with `path` below
  body?: unknown;
}

export interface AtlassianResponse<T = unknown> {
  status: number;
  json: T | null;
  text?: string;
  retryAfterSeconds?: number;
}

export interface AtlassianClient {
  request<T = unknown>(req: AtlassianRequest): Promise<AtlassianResponse<T>>;
}

/** Template tag that encodes interpolated values, like @forge/api's `route`. */
export function path(strings: TemplateStringsArray, ...values: (string | number)[]): string {
  return strings.reduce((acc, s, i) => acc + s + (i < values.length ? encodeURIComponent(String(values[i])) : ''), '');
}

/** Forge implementation. `@forge/api` is loaded lazily so tests never need the Forge runtime. */
export function forgeClient(): AtlassianClient {
  return {
    async request<T>(req: AtlassianRequest): Promise<AtlassianResponse<T>> {
      const forge = await import('@forge/api');
      const api = forge.default;
      const client = req.as === 'user' ? api.asUser() : api.asApp();
      // The path is built by our own code from constants and encoded values; assumeTrustedRoute keeps it as is.
      const r = forge.assumeTrustedRoute(req.path);
      const init = {
        method: req.method,
        headers: { Accept: 'application/json', ...(req.body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
        body: req.body !== undefined ? JSON.stringify(req.body) : undefined,
      };
      const res = req.product === 'confluence' ? await client.requestConfluence(r, init) : await client.requestJira(r, init);
      const text = await res.text();
      let json: T | null = null;
      try { json = text ? (JSON.parse(text) as T) : null; } catch { /* non-JSON body: kept in text */ }
      const ra = Number(res.headers.get('retry-after'));
      return { status: res.status, json, text: json === null ? text.slice(0, 500) : undefined, retryAfterSeconds: Number.isFinite(ra) && ra > 0 ? ra : undefined };
    },
  };
}

export interface RecordedCall extends AtlassianRequest {
  response: AtlassianResponse;
}

/**
 * Recording fake for tests and the judge path. Handlers answer by method + path prefix; unmatched calls get 404.
 * It keeps every call so a test can assert "three owner issues, one request, one page, nothing twice".
 */
export function recordingClient(handlers: { match: (req: AtlassianRequest) => boolean; respond: (req: AtlassianRequest, calls: RecordedCall[]) => AtlassianResponse }[] = []) {
  const calls: RecordedCall[] = [];
  const client: AtlassianClient = {
    async request<T>(req: AtlassianRequest) {
      const h = handlers.find((x) => x.match(req));
      const response = h ? h.respond(req, calls) : { status: 404, json: { message: `No fake for ${req.method} ${req.path}` } };
      calls.push({ ...req, response });
      return response as AtlassianResponse<T>;
    },
  };
  return { client, calls };
}

let current: AtlassianClient | null = null;
export function getAtlassian(): AtlassianClient {
  if (!current) current = forgeClient();
  return current;
}
export function setAtlassian(client: AtlassianClient) {
  current = client;
}
