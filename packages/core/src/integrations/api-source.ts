import type { ApiSourceInput, Paging } from '../contracts/api-source.ts';
import { isObject, listsIn, parseExactJson, valueAt, type JsonValue } from '../documents/json.ts';
import { LIMITS } from '../documents/types.ts';
import { LocalizedError } from '../i18n/index.ts';
import type { FetchLike } from '../runtime/openclaw.ts';

type JsonObject = { [key: string]: JsonValue };

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]']);
const MAX_BYTES = 20 * 1024 * 1024;
const MAX_PAGES = 500;
const TOTAL_NAMES = ['total', 'totalCount', 'total_count', 'totalElements', 'total_elements', 'totalItems', 'total_items', 'totalRecords', 'recordsTotal', 'count'];
const NEXT_NAMES = ['next', 'nextUrl', 'next_url', 'nextPage', 'next_page', 'nextLink', '@odata.nextLink'];
const MORE_NAMES = ['hasMore', 'has_more', 'hasNext', 'hasNextPage', 'has_next', 'has_next_page'];

export interface ApiReading {
  records: JsonObject[];
  recordPath: string;
  lists: { path: string; records: number }[];
  total: number | null;
  complete: boolean;
  suggestedPaging: Paging | null;
}

/**
 * Checks an address before a key is ever sent to it. Encrypted connections
 * only, except on this computer; and no secrets in the address itself, where
 * they would end up in logs and in Deskfolk's settings.
 */
export function checkApiAddress(address: string): URL {
  let url: URL;
  try {
    url = new URL(address.trim());
  } catch {
    throw new LocalizedError('This is not a complete web address. It starts with https://.');
  }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && LOOPBACK.has(url.hostname))) {
    throw new LocalizedError('The address must start with https://, so that nobody on the network can read the key or the data.');
  }
  const secretLike = [...url.searchParams.keys()].some((name) => /key|token|secret|passw|auth|signature/i.test(name));
  if (url.username || url.password || secretLike) {
    throw new LocalizedError('Leave keys and passwords out of the address. Enter the key in its own field, where it is protected.');
  }
  return url;
}

/**
 * Reads one list of records from a company system. GET only, one address,
 * no redirects: the key never travels anywhere but to the host IT entered.
 */
export async function readApi(source: ApiSourceInput, key: string | null, options: { fetch?: FetchLike; timeoutMs?: number } = {}): Promise<ApiReading> {
  const first = checkApiAddress(source.url);
  if (source.auth !== 'none' && !key) throw new LocalizedError('The key for this system is not stored on this computer. Enter it again.');
  const read = pageReader(source, key, first, options);
  const { paging } = source;

  let url = paging.kind === 'page' ? pageAddress(first, paging, paging.start) : first;
  const records: JsonObject[] = [];
  let opening: { answer: JsonValue; path: string; lists: ApiReading['lists'] } | null = null;
  let finished = false;
  const seen = new Set<string>();
  let previous = '';

  for (let page = 0; page < MAX_PAGES && !finished; page += 1) {
    if (seen.has(url.href)) throw new LocalizedError('The system keeps sending the same page. Check how its pages work.');
    seen.add(url.href);
    const answer = await read(url);
    const lists = listsIn(answer);
    opening ??= { answer, path: source.recordPath ?? lists[0]?.path ?? '', lists: lists.map((list) => ({ path: list.path, records: list.records.length })) };
    const batch = recordsAt(answer, opening.path);
    // A system that ignores the page number would otherwise be read for ever, and every record counted many times.
    const fingerprint = JSON.stringify(batch);
    if (batch.length > 0 && fingerprint === previous) throw new LocalizedError('The system keeps sending the same page. Check how its pages work.');
    previous = fingerprint;
    records.push(...batch);
    if (records.length > LIMITS.maxRows) throw new LocalizedError('The system has more than {n} records. Ask for an address that returns fewer.', { n: LIMITS.maxRows });

    if (paging.kind === 'none') finished = true;
    else if (paging.kind === 'page') {
      finished = batch.length === 0 || (paging.size !== null && batch.length < paging.size);
      url = pageAddress(first, paging, paging.start + page + 1);
    } else {
      const next = valueAt(answer, paging.path);
      if (typeof next !== 'string' || next === '') finished = true;
      else url = nextAddress(next, url, first);
    }
  }

  const answer = opening?.answer ?? null;
  const total = totalIn(answer);
  const complete = finished && !(total !== null && total > records.length) && !(paging.kind === 'none' && saysThereIsMore(answer));
  return { records, recordPath: opening?.path ?? '', lists: opening?.lists ?? [], total, complete, suggestedPaging: complete ? null : suggestPaging(answer) };
}

function pageReader(source: ApiSourceInput, key: string | null, first: URL, options: { fetch?: FetchLike; timeoutMs?: number }) {
  const send = options.fetch ?? ((input, init) => fetch(input, init));
  const headers: Record<string, string> = { accept: 'application/json' };
  if (key && source.auth === 'bearer') headers.authorization = `Bearer ${key}`;
  if (key && source.auth === 'header') headers[source.headerName ?? 'X-API-Key'] = key;
  const signal = AbortSignal.timeout(options.timeoutMs ?? 30_000);
  let received = 0;
  return async (url: URL): Promise<JsonValue> => {
    let response: Response;
    let text = '';
    try {
      response = await send(url.href, { method: 'GET', headers, redirect: 'error', signal });
      if (response.ok) {
        const decoder = new TextDecoder();
        for await (const chunk of (response.body ?? []) as AsyncIterable<Uint8Array>) {
          received += chunk.byteLength;
          if (received > MAX_BYTES) throw new LocalizedError('The answer is larger than {n} MB. Ask for an address that returns less.', { n: MAX_BYTES / 1024 / 1024 });
          text += decoder.decode(chunk, { stream: true });
        }
        text += decoder.decode();
      }
    } catch (error) {
      throw explain(error, first.host);
    }
    if (!response.ok) throw refusal(response.status, first.host);
    if (/^\s*</.test(text)) throw new LocalizedError('{host} answered with a web page, not with data. This is often a sign-in page: ask for the address of its API.', { host: first.host });
    return parseExactJson(text);
  };
}

function refusal(status: number, host: string): LocalizedError {
  if (status === 401 || status === 403) return new LocalizedError('{host} did not accept the key, or the key may not read this list.', { host });
  if (status === 404) return new LocalizedError('{host} has nothing at this address. Check the part after the server\u2019s name.', { host });
  if (status === 429) return new LocalizedError('{host} is limiting requests. Update less often.', { host });
  if (status >= 500) return new LocalizedError('{host} has a problem right now (HTTP {status}).', { host, status });
  return new LocalizedError('{host} did not accept the request (HTTP {status}).', { host, status });
}

function explain(error: unknown, host: string): LocalizedError {
  if (error instanceof LocalizedError) return error;
  const name = error instanceof Error ? error.name : '';
  if (name === 'TimeoutError' || name === 'AbortError') return new LocalizedError('{host} took too long to answer.', { host });
  const cause = String((error as { cause?: unknown } | null)?.cause ?? '');
  if (/redirect/i.test(cause)) return new LocalizedError('{host} sent Deskfolk on to another address. For safety the key does not follow. Enter the final address.', { host });
  const code = String((error as { cause?: { code?: unknown } } | null)?.cause?.code ?? '');
  if (/CERT|SELF_SIGNED|UNABLE_TO_(?:VERIFY|GET_ISSUER)/.test(code)) return new LocalizedError('The certificate of {host} is not trusted or has expired. Ask IT which certificate this system uses.', { host });
  return new LocalizedError('{host} cannot be reached. Check the address, the internet connection or the company VPN.', { host });
}

function recordsAt(answer: JsonValue, path: string): JsonObject[] {
  const list = valueAt(answer, path);
  if (Array.isArray(list)) return list.filter(isObject);
  // An answer without the list usually means an error in another shape; an empty last page still has the list.
  throw new LocalizedError(path ? 'The answer has no list at "{path}".' : 'No list of records was found in the answer.', { path });
}

function pageAddress(first: URL, paging: Extract<Paging, { kind: 'page' }>, page: number): URL {
  const url = new URL(first);
  url.searchParams.set(paging.param, String(page));
  if (paging.sizeParam && paging.size !== null) url.searchParams.set(paging.sizeParam, String(paging.size));
  return url;
}

function nextAddress(next: string, current: URL, first: URL): URL {
  const url = new URL(next, current);
  if (url.origin !== first.origin) throw new LocalizedError('The next page is on another server ({host}). For safety Deskfolk does not follow it.', { host: url.host });
  return url;
}

/** The answer itself and the usual places for facts about it, but never the records. */
function frames(answer: JsonValue): JsonObject[] {
  if (!isObject(answer)) return [];
  return [answer, ...['meta', 'pagination', 'paging', 'page', 'links', '_links', 'data', 'result'].map((name) => answer[name]).filter(isObject)];
}

function totalIn(answer: JsonValue): number | null {
  for (const frame of frames(answer)) {
    for (const name of TOTAL_NAMES) if (typeof frame[name] === 'string' && /^\d{1,9}$/.test(frame[name])) return Number(frame[name]);
  }
  return null;
}

function saysThereIsMore(answer: JsonValue): boolean {
  return frames(answer).some((frame) => MORE_NAMES.some((name) => frame[name] === true) || NEXT_NAMES.some((name) => frame[name] !== null && frame[name] !== undefined && frame[name] !== '' && frame[name] !== false));
}

function suggestPaging(answer: JsonValue): Paging | null {
  if (!isObject(answer)) return null;
  for (const [prefix, frame] of [['', answer], ...Object.entries(answer).filter((entry): entry is [string, JsonObject] => isObject(entry[1]))] as [string, JsonObject][]) {
    for (const name of NEXT_NAMES) {
      const next = frame[name];
      if (typeof next === 'string' && /^(?:https?:\/)?\//.test(next)) return { kind: 'next', path: prefix ? `${prefix}.${name}` : name };
    }
  }
  return { kind: 'page', param: 'page', start: 1, sizeParam: null, size: null };
}
