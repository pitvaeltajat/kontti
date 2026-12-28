// Server-only Holvi MCP client. Holvi exposes a stateless streamable-HTTP
// JSON-RPC endpoint; every call carries a Bearer access token. Tokens are
// decrypted from the singleton connection row and refreshed on demand.

import { getDecryptedTokens, saveHolviTokens, setHolviStatus } from '@/lib/holviConnection';
import { holviClientId, isInvalidGrant, refreshTokens } from '@/lib/holviOauth';

export const MCP_URL = 'https://mcp.holvi.com/mcp';

const PROTOCOL_VERSION = '2025-06-18';
const REFRESH_SKEW_MS = 60_000;

/** A Holvi MCP transport/JSON-RPC failure; `status` is the HTTP status when known. */
export class HolviMcpError extends Error {
  readonly status: number;

  constructor(message: string, status = 0) {
    super(message);
    this.name = 'HolviMcpError';
    this.status = status;
  }
}

type JsonRpcResponse = {
  jsonrpc?: string;
  id?: number | string | null;
  result?: unknown;
  error?: { code?: number; message?: string; data?: unknown };
};

let rpcId = 0;
let initializedToken: string | null = null;

/** Parse a JSON-RPC reply that may arrive as JSON or as an SSE `data:` stream. */
function parseRpcPayload(text: string): JsonRpcResponse {
  const trimmed = text.trim();
  if (!trimmed) throw new HolviMcpError('Holvi MCP returned an empty response.');

  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    return JSON.parse(trimmed) as JsonRpcResponse;
  }

  for (const line of trimmed.split('\n')) {
    if (!line.startsWith('data:')) continue;
    const data = line.slice('data:'.length).trim();
    if (!data) continue;
    try {
      const parsed = JSON.parse(data) as JsonRpcResponse;
      if (parsed.result !== undefined || parsed.error !== undefined) return parsed;
    } catch {
      // Not a JSON event; keep scanning.
    }
  }
  throw new HolviMcpError('Holvi MCP returned an unparseable response.');
}

/** One JSON-RPC call against the MCP endpoint. */
export async function rpc(method: string, params: unknown, token: string): Promise<unknown> {
  const response = await fetch(MCP_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method, params }),
  });

  if (response.status === 401) {
    throw new HolviMcpError('Holvi MCP unauthorized.', 401);
  }
  if (!response.ok) {
    throw new HolviMcpError(`Holvi MCP ${method} failed (${response.status}).`, response.status);
  }

  const payload = parseRpcPayload(await response.text());
  if (payload.error) {
    throw new HolviMcpError(payload.error.message ?? `Holvi MCP ${method} error.`, response.status);
  }
  return payload.result;
}

/** Run the MCP `initialize` handshake once per access token. */
export async function ensureInitialized(token: string): Promise<void> {
  if (initializedToken === token) return;
  await rpc(
    'initialize',
    {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: 'kontti', version: '1.0.0' },
    },
    token,
  );
  initializedToken = token;
}

/** Call an MCP tool and unwrap its payload (structured content or JSON text). */
export async function callTool(
  name: string,
  args: Record<string, unknown>,
  token: string,
): Promise<unknown> {
  await ensureInitialized(token);
  const result = await rpc('tools/call', { name, arguments: args }, token);
  return unwrapToolResult(result);
}

function unwrapToolResult(result: unknown): unknown {
  const record = asRecord(result);
  if (record.structuredContent !== undefined) return record.structuredContent;

  const content = record.content;
  if (Array.isArray(content)) {
    const text = content
      .map((part) => {
        const entry = asRecord(part);
        return entry.type === 'text' && typeof entry.text === 'string' ? entry.text : '';
      })
      .join('');
    if (text) {
      try {
        return JSON.parse(text);
      } catch {
        return text;
      }
    }
  }
  return result;
}

/** A valid access token, refreshing when it is missing or about to expire. */
export async function getAccessToken(): Promise<string> {
  const tokens = await getDecryptedTokens();
  if (!tokens) throw new HolviMcpError('Holvi is not connected.');

  const expiresAt = tokens.accessTokenExpiresAt?.getTime() ?? 0;
  if (tokens.accessToken && expiresAt - Date.now() > REFRESH_SKEW_MS) {
    return tokens.accessToken;
  }
  return refreshAccessToken();
}

/**
 * Refresh the access token and persist the rotated refresh token immediately.
 * An `invalid_grant` means the connection is dead - unless the stored token
 * changed under us (a concurrent cron/on-demand run already rotated it), in
 * which case we retry once with the newer token before marking NEEDS_REAUTH.
 */
export async function refreshAccessToken(): Promise<string> {
  const tokens = await getDecryptedTokens();
  if (!tokens) throw new HolviMcpError('Holvi is not connected.');

  try {
    return await rotateTokens(tokens.refreshToken);
  } catch (error) {
    if (isInvalidGrant(error)) {
      const latest = await getDecryptedTokens();
      if (latest && latest.refreshToken !== tokens.refreshToken) {
        try {
          return await rotateTokens(latest.refreshToken);
        } catch (retryError) {
          if (isInvalidGrant(retryError)) {
            await setHolviStatus('NEEDS_REAUTH', 'invalid_grant');
          }
          throw retryError;
        }
      }
      await setHolviStatus('NEEDS_REAUTH', 'invalid_grant');
    }
    throw error;
  }
}

/** One refresh-token exchange, persisting the rotated token set. */
async function rotateTokens(refreshToken: string): Promise<string> {
  const refreshed = await refreshTokens({ refreshToken, clientId: holviClientId() });
  await saveHolviTokens({
    refreshToken: refreshed.refreshToken,
    accessToken: refreshed.accessToken,
    accessTokenExpiresAt: new Date(Date.now() + refreshed.expiresIn * 1000),
  });
  return refreshed.accessToken;
}

/** Run `fn` with a valid token, forcing one refresh + retry on a 401. */
export async function withAuth<T>(fn: (token: string) => Promise<T>): Promise<T> {
  const token = await getAccessToken();
  try {
    return await fn(token);
  } catch (error) {
    if (!(error instanceof HolviMcpError) || error.status !== 401) throw error;
    const refreshed = await refreshAccessToken();
    return fn(refreshed);
  }
}

export type HolviMe = {
  companyUuid: string | null;
  companyName: string | null;
  workspaceHandle: string | null;
};

export type HolviAccount = {
  uuid: string;
  name: string | null;
  iban: string | null;
  currency: string | null;
};

export type HolviTransaction = {
  uuid: string;
  amountCents: number;
  currency: string;
  direction: 'in' | 'out';
  bookingDate: string;
  valueDate: string | null;
  structuredReference: string | null;
  unstructuredReference: string | null;
  counterpartyName: string | null;
  raw: unknown;
};

export type ListTransactionsInput = {
  accountUuid: string;
  direction?: 'in' | 'out';
  dateFrom?: string;
  dateTo?: string;
  limit?: number;
  cursor?: string;
};

export type ListTransactionsResult = {
  transactions: HolviTransaction[];
  nextCursor: string | null;
};

/** The authenticated Holvi user's company/workspace identifiers. */
export async function getMe(token?: string): Promise<HolviMe> {
  const run = async (accessToken: string) => normalizeMe(await callTool('get_me', {}, accessToken));
  return token ? run(token) : withAuth(run);
}

/** The Holvi accounts the connection can read. */
export async function listAccounts(token?: string): Promise<HolviAccount[]> {
  const run = async (accessToken: string) =>
    normalizeAccounts(await callTool('list_accounts', {}, accessToken));
  return token ? run(token) : withAuth(run);
}

/** One page of Holvi transactions for an account. */
export async function listTransactions(
  input: ListTransactionsInput,
): Promise<ListTransactionsResult> {
  return withAuth(async (token) => {
    const args: Record<string, unknown> = { account_uuid: input.accountUuid };
    if (input.direction) args.direction = input.direction;
    if (input.dateFrom) args.date_from = input.dateFrom;
    if (input.dateTo) args.date_to = input.dateTo;
    if (input.limit != null) args.limit = input.limit;
    if (input.cursor) args.cursor = input.cursor;
    return normalizeTransactions(await callTool('list_transactions', args, token));
  });
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function asString(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function asNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) {
    return Number(value);
  }
  return null;
}

/** Resolve a dotted path with optional `[n]` indexing, e.g. `companies[0].uuid`. */
function getPath(root: unknown, path: string): unknown {
  let current: unknown = root;
  for (const segment of path.split('.')) {
    if (current == null) return undefined;
    const match = /^([^[\]]*)((?:\[\d+\])*)$/.exec(segment);
    if (!match) return undefined;
    const [, name, indexes] = match;
    if (name) current = asRecord(current)[name];
    for (const index of indexes.match(/\d+/g) ?? []) {
      if (!Array.isArray(current)) return undefined;
      current = current[Number(index)];
    }
  }
  return current;
}

/** The first non-empty string found at any of `paths` across `sources`. */
function pickString(sources: unknown[], paths: string[]): string | null {
  for (const path of paths) {
    for (const source of sources) {
      const value = asString(getPath(source, path));
      if (value) return value;
    }
  }
  return null;
}

/** The first array among `values`, or an empty array. */
function firstArray(values: unknown[]): unknown[] {
  for (const value of values) {
    if (Array.isArray(value)) return value;
  }
  return [];
}

/** Bounded recursive search for the first string under any of `keys` (case/`_`/`-`-insensitive). */
function deepFindString(value: unknown, keys: string[], depth = 0): string | null {
  if (depth > 4 || value == null) return null;
  if (Array.isArray(value)) {
    for (const entry of value) {
      const found = deepFindString(entry, keys, depth + 1);
      if (found) return found;
    }
    return null;
  }
  const record = asRecord(value);
  const wanted = new Set(keys.map((key) => key.toLowerCase().replace(/[_-]/g, '')));
  for (const [key, entry] of Object.entries(record)) {
    if (wanted.has(key.toLowerCase().replace(/[_-]/g, ''))) {
      const found = asString(entry);
      if (found) return found;
    }
  }
  for (const entry of Object.values(record)) {
    if (entry && typeof entry === 'object') {
      const found = deepFindString(entry, keys, depth + 1);
      if (found) return found;
    }
  }
  return null;
}

const COMPANY_NAME_PATHS = [
  'company.name',
  'company.display_name',
  'company.displayName',
  'company.legal_name',
  'company.legalName',
  'company_name',
  'companyName',
  'companies[0].name',
  'organization.name',
  'organisation.name',
  'workspace.company.name',
  'profile.company.name',
  'name',
];

const COMPANY_UUID_PATHS = [
  'company.uuid',
  'company.id',
  'company_uuid',
  'companyUuid',
  'companies[0].uuid',
  'companies[0].id',
  'organization.uuid',
  'organisation.uuid',
];

const WORKSPACE_HANDLE_PATHS = [
  'workspace.handle',
  'workspace.slug',
  'workspace_handle',
  'workspaceHandle',
];

function normalizeMe(data: unknown): HolviMe {
  const record = asRecord(data);
  const sources = [record, asRecord(record.data)];
  return {
    companyUuid: pickString(sources, COMPANY_UUID_PATHS),
    companyName: pickString(sources, COMPANY_NAME_PATHS),
    workspaceHandle: pickString(sources, WORKSPACE_HANDLE_PATHS),
  };
}

function normalizeAccounts(data: unknown): HolviAccount[] {
  const record = asRecord(data);
  const inner = asRecord(record.data);
  const list = firstArray([
    data,
    record.accounts,
    record.items,
    record.results,
    inner.accounts,
    inner.items,
    inner.results,
    record.data,
  ]);
  return list
    .map((entry) => {
      const account = asRecord(entry);
      return {
        uuid: pickString([account], ['uuid', 'id', 'account_uuid', 'accountUuid']) ?? '',
        name: pickString([account], [
          'name',
          'account_name',
          'accountName',
          'label',
          'display_name',
        ]),
        iban:
          pickString([account], [
            'iban',
            'iban_number',
            'ibanNumber',
            'account_number',
            'accountNumber',
          ]) ?? deepFindString(account, ['iban']),
        currency: pickString([account], ['currency', 'currency_code', 'currencyCode']),
      };
    })
    .filter((account) => account.uuid.length > 0);
}

function normalizeTransactions(data: unknown): ListTransactionsResult {
  const record = asRecord(data);
  // Fail loudly on an unknown shape: an empty list would look like "no payments".
  if (!Array.isArray(record.results)) {
    throw new HolviMcpError('Holvi MCP list_transactions returned no results array.');
  }
  const transactions = record.results
    .map((entry) => {
      const tx = asRecord(entry);
      return {
        uuid: asString(tx.uuid) ?? asString(tx.transaction_uuid) ?? '',
        amountCents: Math.round(asNumber(tx.amount_cents) ?? asNumber(tx.amount) ?? 0),
        currency: asString(getPath(tx, 'amount.currency')) ?? asString(tx.currency) ?? 'EUR',
        direction: tx.direction === 'out' ? ('out' as const) : ('in' as const),
        bookingDate: asString(tx.booking_date) ?? asString(tx.bookingDate) ?? '',
        valueDate: asString(tx.value_date) ?? asString(tx.valueDate),
        structuredReference: asString(tx.structured_reference) ?? asString(tx.structuredReference),
        unstructuredReference:
          asString(tx.unstructured_reference) ?? asString(tx.unstructuredReference),
        counterpartyName: asString(getPath(tx, 'counterparty.name')),
        raw: entry,
      };
    })
    .filter((tx) => tx.uuid.length > 0);

  return {
    transactions,
    nextCursor: asString(record.next_cursor) ?? asString(record.nextCursor),
  };
}
