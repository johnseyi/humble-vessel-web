// WordPress storage for donation records. All donation reads and writes go through this file.
import { wordpressConfig } from "./config";
import { PublicError, logEvent, storageUnavailable } from "./errors";

export type IntentItem = {
  id: number;
  date?: string;
  modified?: string;
  title?: { rendered: string };
  meta?: Record<string, any>;
};

export const DONATION_STATUSES = [
  "pending",
  "initiated",
  "issued_instructions",
  "succeeded",
  "failed",
] as const;

const REQUEST_TIMEOUT_MS = 10_000;

/** A write whose outcome is unknown: WordPress may have stored it, or may still do so. */
export class UnsettledWriteError extends PublicError {
  constructor() {
    const { status, code, message } = storageUnavailable();
    super(status, code, message);
  }
}

export async function wpFetch(path: string, init: RequestInit = {}) {
  const config = wordpressConfig();
  let res: Response;
  let data: any;
  try {
    res = await fetch(`${config.baseUrl}${path}`, {
      ...init,
      headers: { "Content-Type": "application/json", Authorization: config.authorization },
      cache: "no-store",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    data = await res.json();
  } catch {
    // Network failure, timeout, or a page that is not JSON.
    logEvent("wordpress_unreachable");
    throw init.method ? new UnsettledWriteError() : storageUnavailable();
  }
  if (!res.ok) {
    logEvent("wordpress_error", { status: res.status });
    throw storageUnavailable();
  }
  return { data, headers: res.headers };
}

const wpRequest = (path: string, init?: RequestInit) => wpFetch(`${wordpressConfig().intentsPath}${path}`, init);

const isIntent = (value: any): value is IntentItem => Number.isInteger(value?.id) && value.id > 0;

/** WordPress ignores fields it does not know, so confirm the record was really stored. */
function confirmStored(data: any, meta: Record<string, unknown>): IntentItem {
  const stored = data?.meta || {};
  const dropped = Object.entries(meta).some(([key, value]) => value && !stored[key]);
  if (!isIntent(data) || dropped || (meta.reference && stored.reference !== meta.reference)) {
    logEvent("wordpress_record_not_confirmed");
    throw storageUnavailable();
  }
  return data;
}

/** Text is accepted whether WordPress registered a field as text or as a number. The reverse is not. */
const asText = (meta: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(meta).map(([key, value]) => [key, String(value ?? "")]));

/** New records are private, so WordPress never shows them to visitors. */
export async function createIntent(title: string, meta: Record<string, unknown>): Promise<IntentItem> {
  const { data } = await wpRequest("", {
    method: "POST",
    body: JSON.stringify({ title, status: "private", meta: asText(meta) }),
  });
  return confirmStored(data, meta);
}

export async function getIntent(id: number): Promise<IntentItem> {
  const { data } = await wpRequest(`/${id}`);
  if (!isIntent(data)) throw storageUnavailable();
  return data;
}

export async function updateIntentMeta(id: number, meta: Record<string, unknown>): Promise<IntentItem> {
  const { data } = await wpRequest(`/${id}`, { method: "POST", body: JSON.stringify({ meta: asText(meta) }) });
  return confirmStored(data, meta);
}

/** Older records are published and newer ones are private. Staff and lookups need both. */
const ANY_STATUS = "status=publish,private";

async function listMatching(query: string): Promise<IntentItem[]> {
  const { data } = await wpRequest(`?${ANY_STATUS}&${query}`);
  if (!Array.isArray(data)) throw storageUnavailable();
  return data.filter(isIntent).sort((a, b) => a.id - b.id);
}

/** Finds the oldest record whose stored reference matches exactly. */
export async function findIntentByReference(reference: string): Promise<IntentItem | null> {
  const items = await listMatching(`hv_reference=${encodeURIComponent(reference)}&per_page=20`);
  // Without the plugin WordPress ignores the filter, which must not be mistaken for "no record".
  if (items.some((item) => String(item.meta?.reference).toLowerCase() !== reference.toLowerCase())) {
    logEvent("wordpress_filter_unavailable");
    throw storageUnavailable();
  }
  return items.find((item) => item.meta?.reference === reference) || null;
}

/** Finds a record that was created but interrupted before its details were saved. */
export async function findInterruptedIntent(title: string, reference: string): Promise<IntentItem | null> {
  const items = await listMatching(`search=${encodeURIComponent(reference)}&per_page=20`);
  return items.find((item) => item.title?.rendered === title) || null;
}

/** Other donations already matched to the same bank transaction. */
export async function findOthersWithBankReference(id: number, bankReference: string) {
  const items = await listMatching(`hv_bank_tx_ref=${encodeURIComponent(bankReference)}&per_page=20`);
  return items.filter((item) => item.id !== id);
}

export async function listIntents(params: {
  method?: string;
  status?: string;
  search?: string;
  perPage: number;
  page: number;
}) {
  const q = new URLSearchParams({
    _fields: "id,date,modified,title,meta,link",
    per_page: String(params.perPage),
    page: String(params.page),
  });
  if (params.search) q.set("search", params.search);
  if (params.method) q.set("hv_method", params.method);
  if (params.status) q.set("hv_status", params.status);

  const { data, headers } = await wpRequest(`?${ANY_STATUS}&${q}`);
  if (!Array.isArray(data)) throw storageUnavailable();
  return {
    items: data as IntentItem[],
    total: Number(headers.get("X-WP-Total") || 0),
    totalPages: Number(headers.get("X-WP-TotalPages") || 0),
  };
}
