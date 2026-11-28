import type { Account, AccountMetrics, AccountSnapshot, AssetClass, Transaction, TransactionType, Valuation } from "./domain/types";

const API_BASE = (import.meta.env.VITE_API_URL ?? "http://localhost:8000/api/v1").replace(/\/$/, "");
const AUTH_SESSION_KEY = "folio-pulse-api-auth";

export class AuthenticationRequiredError extends Error {
  constructor() {
    super("Sign in to access this portfolio.");
    this.name = "AuthenticationRequiredError";
  }
}

export function setApiCredentials(username: string, password: string): void {
  sessionStorage.setItem(AUTH_SESSION_KEY, JSON.stringify({ username, password }));
}

export function clearApiCredentials(): void {
  sessionStorage.removeItem(AUTH_SESSION_KEY);
}

function authorizationHeader(): Record<string, string> {
  const saved = sessionStorage.getItem(AUTH_SESSION_KEY);
  if (!saved) return {};
  try {
    const { username, password } = JSON.parse(saved) as { username: string; password: string };
    const bytes = new TextEncoder().encode(`${username}:${password}`);
    const binary = Array.from(bytes, (byte) => String.fromCharCode(byte)).join("");
    return { Authorization: `Basic ${btoa(binary)}` };
  } catch {
    clearApiCredentials();
    return {};
  }
}

interface ApiAssetClass {
  id: string;
  name: string;
  description: string | null;
  archived_at: string | null;
}

interface ApiAccount {
  id: string;
  asset_class_id: string;
  name: string;
  currency: string;
  notes: string | null;
  archived_at: string | null;
}

interface ApiTransaction {
  id: string;
  account_id: string;
  date: string;
  type: TransactionType;
  amount: string | number;
  comments: string | null;
}

interface ApiValuation {
  id: string;
  account_id: string;
  date: string;
  total_value: string | number;
  comments: string | null;
}

interface ApiMetrics {
  total_invested: string | number;
  total_value: string | number | null;
  total_gain: string | number | null;
  total_gain_percent: number | null;
  change_in_gain: string | number | null;
  change_in_gain_percent: number | null;
  xirr: number | null;
  valuation_date: string | null;
}

interface ApiSnapshot {
  valuation_date: string;
  total_invested: string | number;
  total_value: string | number;
  total_gain: string | number;
  total_gain_percent: number | null;
  change_in_gain: string | number | null;
  change_in_gain_percent: number | null;
  xirr: number | null;
}

interface ApiHistory {
  account: ApiAccount;
  transactions: ApiTransaction[];
  valuations: ApiValuation[];
  metrics: ApiMetrics;
  snapshots: ApiSnapshot[];
}

export interface AccountHistory {
  account: Account;
  transactions: Transaction[];
  valuations: Valuation[];
  metrics: AccountMetrics;
  snapshots: AccountSnapshot[];
}

export interface WorkspaceData {
  assetClasses: AssetClass[];
  accounts: AccountHistory[];
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      ...init,
      headers: { "Content-Type": "application/json", ...authorizationHeader(), ...init?.headers },
    });
  } catch {
    throw new Error(`Can't reach the API at ${API_BASE}. Start the backend and try again.`);
  }

  if (response.status === 401) throw new AuthenticationRequiredError();
  if (!response.ok) {
    const payload = await response.json().catch(() => null) as { detail?: unknown } | null;
    const detail = Array.isArray(payload?.detail)
      ? payload.detail.map((item) => typeof item === "object" && item && "msg" in item ? String(item.msg) : String(item)).join("; ")
      : typeof payload?.detail === "string" ? payload.detail : `Request failed (${response.status})`;
    throw new Error(detail);
  }
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

function mapAssetClass(item: ApiAssetClass): AssetClass {
  return { id: item.id, name: item.name, description: item.description ?? undefined, archivedAt: item.archived_at ?? undefined };
}

function mapAccount(item: ApiAccount): Account {
  return {
    id: item.id,
    assetClassId: item.asset_class_id,
    name: item.name,
    currency: item.currency,
    notes: item.notes ?? undefined,
    archivedAt: item.archived_at ?? undefined,
  };
}

function mapTransaction(item: ApiTransaction): Transaction {
  return { id: item.id, accountId: item.account_id, date: item.date, type: item.type, amount: Number(item.amount), comments: item.comments ?? undefined };
}

function mapValuation(item: ApiValuation): Valuation {
  return { id: item.id, accountId: item.account_id, date: item.date, totalValue: Number(item.total_value), comments: item.comments ?? undefined };
}

function mapMetrics(item: ApiMetrics): AccountMetrics {
  return {
    totalInvested: Number(item.total_invested),
    totalValue: item.total_value === null ? null : Number(item.total_value),
    totalGain: item.total_gain === null ? null : Number(item.total_gain),
    totalGainPercent: item.total_gain_percent,
    changeInGain: item.change_in_gain === null ? null : Number(item.change_in_gain),
    changeInGainPercent: item.change_in_gain_percent,
    xirr: item.xirr,
    valuationDate: item.valuation_date,
  };
}

function mapSnapshot(item: ApiSnapshot): AccountSnapshot {
  return {
    valuationDate: item.valuation_date,
    totalInvested: Number(item.total_invested),
    totalValue: Number(item.total_value),
    totalGain: Number(item.total_gain),
    totalGainPercent: item.total_gain_percent,
    changeInGain: item.change_in_gain === null ? null : Number(item.change_in_gain),
    changeInGainPercent: item.change_in_gain_percent,
    xirr: item.xirr,
  };
}

export async function loadWorkspace(): Promise<WorkspaceData> {
  const [assetClassRows, accountRows] = await Promise.all([
    request<ApiAssetClass[]>("/asset-classes"),
    request<ApiAccount[]>("/accounts"),
  ]);
  const histories = await Promise.all(
    accountRows.map(async (account) => {
      const history = await request<ApiHistory>(`/accounts/${account.id}/history`);
      return {
        account: mapAccount(history.account),
        transactions: history.transactions.map(mapTransaction),
        valuations: history.valuations.map(mapValuation),
        metrics: mapMetrics(history.metrics),
        snapshots: history.snapshots.map(mapSnapshot),
      } satisfies AccountHistory;
    }),
  );
  return { assetClasses: assetClassRows.map(mapAssetClass), accounts: histories };
}

export const api = {
  createAssetClass: (body: { name: string; description?: string }) =>
    request<ApiAssetClass>("/asset-classes", { method: "POST", body: JSON.stringify(body) }),
  updateAssetClass: (id: string, body: { name?: string; description?: string | null }) =>
    request<ApiAssetClass>(`/asset-classes/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  archiveAssetClass: (id: string) =>
    request<ApiAssetClass>(`/asset-classes/${id}/archive`, { method: "POST" }),
  deleteAssetClass: (id: string) =>
    request<void>(`/asset-classes/${id}`, { method: "DELETE" }),
  createAccount: async (body: { asset_class_id: string; name: string; currency: string; notes?: string }) =>
    mapAccount(await request<ApiAccount>("/accounts", { method: "POST", body: JSON.stringify(body) })),
  updateAccount: async (id: string, body: { asset_class_id?: string; name?: string; currency?: string; notes?: string | null }) =>
    mapAccount(await request<ApiAccount>(`/accounts/${id}`, { method: "PATCH", body: JSON.stringify(body) })),
  archiveAccount: (id: string) =>
    request<ApiAccount>(`/accounts/${id}/archive`, { method: "POST" }),
  deleteAccount: (id: string) =>
    request<void>(`/accounts/${id}`, { method: "DELETE" }),
  createTransaction: (accountId: string, body: { date: string; type: TransactionType; amount: number; comments?: string }) =>
    request<ApiTransaction>(`/accounts/${accountId}/transactions`, { method: "POST", body: JSON.stringify(body) }),
  updateTransaction: (id: string, body: { date?: string; type?: TransactionType; amount?: number; comments?: string | null }) =>
    request<ApiTransaction>(`/transactions/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  deleteTransaction: (id: string) =>
    request<void>(`/transactions/${id}`, { method: "DELETE" }),
  createValuation: (accountId: string, body: { date: string; total_value: number; comments?: string }) =>
    request<ApiValuation>(`/accounts/${accountId}/valuations`, { method: "POST", body: JSON.stringify(body) }),
  updateValuation: (id: string, body: { date?: string; total_value?: number; comments?: string | null }) =>
    request<ApiValuation>(`/valuations/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  deleteValuation: (id: string) =>
    request<void>(`/valuations/${id}`, { method: "DELETE" }),
};
