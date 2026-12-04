import { useCallback, useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Navigate, NavLink, useLocation, useMatch, useNavigate } from "react-router-dom";
import { api, AuthenticationRequiredError, loadWorkspace, type UserProfile, type WorkspaceData } from "./api";
import { AuthPages, ProfilePage } from "./AuthPages";
import type { Account, AssetClass, Transaction, TransactionType, Valuation } from "./domain/types";

type EntryMode = "transaction" | "valuation";
type ChartRange = "1M" | "3M" | "1Y" | "ALL";
type AccountSortKey = "name" | "assetClass" | "totalValue" | "totalInvested" | "totalGain" | "changeInGain" | "xirr" | "valuationDate";
type SortDirection = "asc" | "desc";
interface EntryDraft {
  date?: string;
  type?: TransactionType;
  amount?: string;
  totalValue?: string;
  comments?: string;
  recordValuation?: boolean;
}
type ModalState =
  | { kind: "asset-class"; assetClass?: AssetClass }
  | { kind: "account"; account?: Account; returnToEntry?: { mode: EntryMode; accountId?: string; draft?: EntryDraft } }
  | { kind: "entry"; mode: EntryMode; accountId?: string; transaction?: Transaction; valuation?: Valuation; draft?: EntryDraft }
  | { kind: "history"; accountId: string };

const emptyWorkspace: WorkspaceData = { assetClasses: [], accounts: [] };
const money = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });
const palette = ["#478a73", "#8bb6a2", "#c3a77f", "#8392b0", "#c27d6f", "#83a8b0", "#a596bd", "#b2a678"];

function today(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

function moneyText(value: number | null): string {
  return value === null ? "—" : money.format(value);
}

function percentText(value: number | null): string {
  return value === null || !Number.isFinite(value) ? "—" : `${(value * 100).toFixed(2)}%`;
}

function negativeClass(value: number | null): string {
  return value !== null && value < 0 ? " negative-text" : "";
}

function dateText(value: string | null): string {
  if (!value) return "—";
  return new Date(`${value}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

type ValueHistoryPoint = { date: string; value: number; valuedCount: number };

function buildValueHistory(accounts: WorkspaceData["accounts"]): ValueHistoryPoint[] {
  const dates = [...new Set(accounts.flatMap((row) => row.valuations.map((valuation) => valuation.date)))].sort();
  const series = accounts.map((row) => row.valuations.slice().sort((a, b) => a.date.localeCompare(b.date)));
  const positions = series.map(() => 0);
  const latestValues: Array<number | null> = series.map(() => null);
  let runningValue = 0;
  let valuedCount = 0;
  return dates.map((date) => {
    for (let index = 0; index < series.length; index += 1) {
      while (positions[index] < series[index].length && series[index][positions[index]].date <= date) {
        const nextValue = series[index][positions[index]].totalValue;
        const previousValue = latestValues[index];
        runningValue += nextValue - (previousValue ?? 0);
        if (previousValue === null) valuedCount += 1;
        latestValues[index] = nextValue;
        positions[index] += 1;
      }
    }
    return { date, value: runningValue, valuedCount };
  }).filter((point) => point.valuedCount > 0);
}

function trimValueHistory(history: ValueHistoryPoint[], range: ChartRange): ValueHistoryPoint[] {
  if (!history.length) return [];
  const latestDate = new Date(`${history[history.length - 1].date}T00:00:00Z`);
  const days = range === "1M" ? 30 : range === "3M" ? 90 : range === "1Y" ? 365 : null;
  const filtered = days === null ? history : history.filter((point) => {
    const cutoff = new Date(latestDate);
    cutoff.setUTCDate(cutoff.getUTCDate() - days);
    return point.date >= cutoff.toISOString().slice(0, 10);
  });
  if (filtered.length <= 70) return filtered;
  const step = (filtered.length - 1) / 69;
  return Array.from({ length: 70 }, (_, index) => filtered[Math.round(index * step)]);
}

function Modal({ title, subtitle, children, onClose, wide = false, error }: { title: string; subtitle?: string; children: ReactNode; onClose: () => void; wide?: boolean; error?: string }) {
  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className={`modal-card${wide ? " modal-wide" : ""}`} role="dialog" aria-modal="true" aria-labelledby="modal-title">
        <header className="modal-heading"><div><h2 id="modal-title">{title}</h2>{subtitle && <p>{subtitle}</p>}</div><button className="modal-close" type="button" aria-label="Close dialog" onClick={onClose}>×</button></header>
        {error && <div className="modal-error" role="alert">{error}</div>}
        {children}
      </section>
    </div>
  );
}

export default function App() {
  const assetClassMatch = useMatch("/asset-classes/:assetClassId");
  const dashboardMatch = useMatch({ path: "/", end: true });
  const navigate = useNavigate();
  const location = useLocation();
  const [workspace, setWorkspace] = useState<WorkspaceData>(emptyWorkspace);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authPageError, setAuthPageError] = useState("");
  const routeAssetClassId = assetClassMatch?.params.assetClassId;
  const isDashboardRoute = Boolean(dashboardMatch);
  const isAssetClassRoute = Boolean(assetClassMatch);
  const isProfileRoute = location.pathname === "/profile";
  const isNotFoundRoute = !isDashboardRoute && !isAssetClassRoute && !isProfileRoute;
  const selectedAssetClass = workspace.assetClasses.find((item) => item.id === routeAssetClassId);
  const [modal, setModal] = useState<ModalState | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [chartRange, setChartRange] = useState<ChartRange>("ALL");
  const [filtersVisible, setFiltersVisible] = useState(false);
  const [accountSearch, setAccountSearch] = useState("");
  const [assetClassFilter, setAssetClassFilter] = useState("all");
  const [minValueFilter, setMinValueFilter] = useState("");
  const [maxValueFilter, setMaxValueFilter] = useState("");
  const [minInvestedFilter, setMinInvestedFilter] = useState("");
  const [maxInvestedFilter, setMaxInvestedFilter] = useState("");
  const [minGainFilter, setMinGainFilter] = useState("");
  const [maxGainFilter, setMaxGainFilter] = useState("");
  const [minChangeFilter, setMinChangeFilter] = useState("");
  const [maxChangeFilter, setMaxChangeFilter] = useState("");
  const [minXirrFilter, setMinXirrFilter] = useState("");
  const [maxXirrFilter, setMaxXirrFilter] = useState("");
  const [fromDateFilter, setFromDateFilter] = useState("");
  const [toDateFilter, setToDateFilter] = useState("");
  const [sortKey, setSortKey] = useState<AccountSortKey>("name");
  const [sortDirection, setSortDirection] = useState<SortDirection>("asc");

  const refresh = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      setWorkspace(await loadWorkspace());
    } catch (cause) {
      if (cause instanceof AuthenticationRequiredError) {
        setUser(null);
        navigate("/login", { replace: true });
        setError("");
      } else {
        setError(cause instanceof Error ? cause.message : "Unable to load portfolio data.");
      }
    } finally {
      setLoading(false);
    }
  }, [navigate]);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const currentUser = await api.me();
        await api.getCsrf();
        const data = await loadWorkspace();
        if (active) { setUser(currentUser); setWorkspace(data); }
      } catch (cause) {
        if (!active) return;
        if (cause instanceof AuthenticationRequiredError) {
          setUser(null);
          if (!location.pathname.startsWith("/login") && !["/register", "/verify-email", "/forgot-password", "/reset-password"].includes(location.pathname)) navigate("/login", { replace: true });
        } else setAuthPageError(cause instanceof Error ? cause.message : "Unable to connect to the API.");
      } finally { if (active) { setAuthReady(true); setLoading(false); } }
    })();
    return () => { active = false; };
  }, []);

  const accountRows = workspace.accounts;
  const selectedAssetAccounts = useMemo(
    () => routeAssetClassId ? accountRows.filter((row) => row.account.assetClassId === routeAssetClassId) : [],
    [accountRows, routeAssetClassId],
  );
  const displayedAccounts = useMemo(() => {
    const parseFilter = (value: string) => value.trim() === "" ? null : Number(value);
    const minValue = parseFilter(minValueFilter);
    const maxValue = parseFilter(maxValueFilter);
    const minInvested = parseFilter(minInvestedFilter);
    const maxInvested = parseFilter(maxInvestedFilter);
    const minGain = parseFilter(minGainFilter);
    const maxGain = parseFilter(maxGainFilter);
    const minChange = parseFilter(minChangeFilter);
    const maxChange = parseFilter(maxChangeFilter);
    const minXirr = parseFilter(minXirrFilter);
    const maxXirr = parseFilter(maxXirrFilter);
    const search = accountSearch.trim().toLocaleLowerCase();
    const filtered = accountRows.filter(({ account, metrics }) => {
      if (search && !account.name.toLocaleLowerCase().includes(search)) return false;
      const effectiveAssetClassFilter = routeAssetClassId ?? assetClassFilter;
      if (effectiveAssetClassFilter !== "all" && account.assetClassId !== effectiveAssetClassFilter) return false;
      if (minValue !== null && (metrics.totalValue === null || metrics.totalValue < minValue)) return false;
      if (maxValue !== null && (metrics.totalValue === null || metrics.totalValue > maxValue)) return false;
      if (minInvested !== null && metrics.totalInvested < minInvested) return false;
      if (maxInvested !== null && metrics.totalInvested > maxInvested) return false;
      if (minGain !== null && (metrics.totalGain === null || metrics.totalGain < minGain)) return false;
      if (maxGain !== null && (metrics.totalGain === null || metrics.totalGain > maxGain)) return false;
      if (minChange !== null && (metrics.changeInGain === null || metrics.changeInGain < minChange)) return false;
      if (maxChange !== null && (metrics.changeInGain === null || metrics.changeInGain > maxChange)) return false;
      if (minXirr !== null && (metrics.xirr === null || metrics.xirr < minXirr / 100)) return false;
      if (maxXirr !== null && (metrics.xirr === null || metrics.xirr > maxXirr / 100)) return false;
      if (fromDateFilter && (!metrics.valuationDate || metrics.valuationDate < fromDateFilter)) return false;
      if (toDateFilter && (!metrics.valuationDate || metrics.valuationDate > toDateFilter)) return false;
      return true;
    });
    const compareNullable = (left: number | string | null, right: number | string | null) => {
      if (left === null) return right === null ? 0 : 1;
      if (right === null) return -1;
      return typeof left === "string" && typeof right === "string"
        ? left.localeCompare(right, undefined, { sensitivity: "base" })
        : Number(left) - Number(right);
    };
    return filtered.sort((left, right) => {
      let leftValue: number | string | null;
      let rightValue: number | string | null;
      if (sortKey === "name") {
        leftValue = left.account.name;
        rightValue = right.account.name;
      } else if (sortKey === "assetClass") {
        leftValue = workspace.assetClasses.find((item) => item.id === left.account.assetClassId)?.name ?? "";
        rightValue = workspace.assetClasses.find((item) => item.id === right.account.assetClassId)?.name ?? "";
      } else {
        leftValue = left.metrics[sortKey];
        rightValue = right.metrics[sortKey];
      }
      if (leftValue === null) return rightValue === null ? left.account.name.localeCompare(right.account.name) : 1;
      if (rightValue === null) return -1;
      const comparison = compareNullable(leftValue, rightValue);
      if (comparison === 0) return left.account.name.localeCompare(right.account.name, undefined, { sensitivity: "base" });
      return sortDirection === "asc" ? comparison : -comparison;
    });
  }, [accountRows, workspace.assetClasses, routeAssetClassId, accountSearch, assetClassFilter, minValueFilter, maxValueFilter, minInvestedFilter, maxInvestedFilter, minGainFilter, maxGainFilter, minChangeFilter, maxChangeFilter, minXirrFilter, maxXirrFilter, fromDateFilter, toDateFilter, sortKey, sortDirection]);
  const tableAccountCount = selectedAssetClass ? selectedAssetAccounts.length : accountRows.length;
  const displayedValuedAccounts = displayedAccounts.filter((row) => row.metrics.totalValue !== null);
  const displayedTotalValue = displayedValuedAccounts.reduce((sum, row) => sum + (row.metrics.totalValue ?? 0), 0);
  const displayedTotalInvested = displayedAccounts.reduce((sum, row) => sum + row.metrics.totalInvested, 0);
  const displayedValuedInvested = displayedValuedAccounts.reduce((sum, row) => sum + row.metrics.totalInvested, 0);
  const displayedTotalGain = displayedValuedAccounts.reduce((sum, row) => sum + (row.metrics.totalGain ?? 0), 0);
  const displayedTotalGainPercent = displayedValuedInvested === 0 ? null : displayedTotalGain / displayedValuedInvested;
  const displayedChangeRows = displayedAccounts.filter((row) => row.metrics.changeInGain !== null);
  const displayedTotalChange = displayedChangeRows.reduce((sum, row) => sum + (row.metrics.changeInGain ?? 0), 0);
  const displayedChangeBase = displayedChangeRows.reduce((sum, row) => sum + (row.valuations.length > 1 ? row.valuations.slice().sort((a, b) => a.date.localeCompare(b.date)).at(-2)?.totalValue ?? 0 : 0), 0);
  const displayedChangePercent = displayedChangeBase === 0 ? null : displayedTotalChange / displayedChangeBase;
  const valuedAccounts = accountRows.filter((row) => row.metrics.totalValue !== null);
  const totalValue = valuedAccounts.reduce((sum, row) => sum + (row.metrics.totalValue ?? 0), 0);
  const totalInvested = accountRows.reduce((sum, row) => sum + row.metrics.totalInvested, 0);
  const valuedInvested = valuedAccounts.reduce((sum, row) => sum + row.metrics.totalInvested, 0);
  const totalGain = valuedAccounts.length
    ? valuedAccounts.reduce((sum, row) => sum + (row.metrics.totalGain ?? 0), 0)
    : null;
  const totalGainPercent = totalGain === null || valuedInvested === 0 ? null : totalGain / valuedInvested;
  const allocation = workspace.assetClasses.map((assetClass) => ({
    ...assetClass,
    value: valuedAccounts.filter((row) => row.account.assetClassId === assetClass.id)
      .reduce((sum, row) => sum + (row.metrics.totalValue ?? 0), 0),
  }));
  const totalAllocation = allocation.reduce((sum, item) => sum + item.value, 0);
  const selectedValuedAccounts = selectedAssetAccounts.filter((row) => row.metrics.totalValue !== null);
  const selectedAssetValue = selectedValuedAccounts.reduce((sum, row) => sum + (row.metrics.totalValue ?? 0), 0);
  const selectedAssetInvested = selectedAssetAccounts.reduce((sum, row) => sum + row.metrics.totalInvested, 0);
  const selectedValuedInvested = selectedValuedAccounts.reduce((sum, row) => sum + row.metrics.totalInvested, 0);
  const selectedAssetGain = selectedValuedAccounts.length
    ? selectedValuedAccounts.reduce((sum, row) => sum + (row.metrics.totalGain ?? 0), 0)
    : null;
  const selectedAssetGainPercent = selectedAssetGain === null || selectedValuedInvested === 0
    ? null
    : selectedAssetGain / selectedValuedInvested;
  const portfolioHistory = useMemo(() => buildValueHistory(accountRows), [accountRows]);
  const visiblePortfolioHistory = useMemo(() => trimValueHistory(portfolioHistory, chartRange), [portfolioHistory, chartRange]);
  const selectedAssetHistory = useMemo(() => buildValueHistory(selectedAssetAccounts), [selectedAssetAccounts]);
  const visibleSelectedAssetHistory = useMemo(() => trimValueHistory(selectedAssetHistory, chartRange), [selectedAssetHistory, chartRange]);
  const donutBackground = useMemo(() => {
    if (totalAllocation <= 0) return "conic-gradient(#e8eeeb 0 100%)";
    let current = 0;
    const stops = allocation.map((item, index) => {
      const start = current;
      current += (item.value / totalAllocation) * 100;
      return `${palette[index % palette.length]} ${start}% ${current}%`;
    });
    return `conic-gradient(${stops.join(",")})`;
  }, [allocation, totalAllocation]);

  async function mutate(action: () => Promise<unknown>, successMessage: string, nextModal?: (result: unknown) => ModalState | null) {
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const result = await action();
      setModal(nextModal ? nextModal(result) : null);
      setNotice(successMessage);
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The change could not be saved.");
    } finally {
      setSaving(false);
    }
  }

  async function saveAssetClass(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (modal?.kind !== "asset-class") return;
    const form = new FormData(event.currentTarget);
    const body = { name: String(form.get("name")).trim(), description: String(form.get("description") ?? "").trim() || undefined };
    await mutate(
      () => modal.assetClass ? api.updateAssetClass(modal.assetClass.id, body) : api.createAssetClass(body),
      modal.assetClass ? "Asset class updated." : "Asset class added.",
    );
  }

  async function saveAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (modal?.kind !== "account") return;
    const form = new FormData(event.currentTarget);
    const body = {
      asset_class_id: String(form.get("assetClassId")),
      name: String(form.get("name")).trim(),
      currency: "INR",
      notes: String(form.get("notes") ?? "").trim() || undefined,
    };
    const accountModal = modal;
    await mutate(
      () => accountModal.account ? api.updateAccount(accountModal.account.id, body) : api.createAccount(body),
      accountModal.account ? "Account updated." : "Account added.",
      (result) => !accountModal.account && accountModal.returnToEntry && result && typeof result === "object" && "id" in result
        ? { kind: "entry", ...accountModal.returnToEntry, accountId: String(result.id) }
        : null,
    );
  }

  async function saveEntry(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (modal?.kind !== "entry") return;
    const form = new FormData(event.currentTarget);
    const accountId = String(form.get("accountId") ?? modal.accountId ?? "");
    const date = String(form.get("date"));
    const comments = String(form.get("comments") ?? "").trim() || undefined;
    if (!accountId) {
      setError("Choose an account before saving this entry.");
      return;
    }
    if (modal.mode === "transaction" && !modal.transaction && form.get("recordValuation") === "on" && !String(form.get("totalValue") ?? "").trim()) {
      setError("Enter the account value or clear the valuation checkbox.");
      return;
    }
    setSaving(true);
    setError("");
    setNotice("");
    try {
      if (modal.mode === "valuation") {
        const body = { date, total_value: Number(form.get("totalValue")), comments };
        if (modal.valuation) await api.updateValuation(modal.valuation.id, body);
        else await api.createValuation(accountId, body);
        setNotice(modal.valuation ? "Valuation updated." : "Valuation recorded.");
      } else {
        const body = {
          date,
          type: String(form.get("type")) as TransactionType,
          amount: Number(form.get("amount")),
          comments,
        };
        if (modal.transaction) {
          await api.updateTransaction(modal.transaction.id, body);
          setNotice("Transaction updated.");
        } else {
          await api.createTransaction(accountId, body);
          const value = String(form.get("totalValue") ?? "").trim();
          if (form.get("recordValuation") === "on" && value !== "") {
            try {
              await api.createValuation(accountId, { date, total_value: Number(value) });
              setNotice("Transaction and valuation saved.");
            } catch (cause) {
              setNotice(`Transaction saved. Valuation was not saved: ${cause instanceof Error ? cause.message : "please retry"}`);
            }
          } else {
            setNotice("Transaction recorded.");
          }
        }
      }
      setModal(null);
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The entry could not be saved.");
    } finally {
      setSaving(false);
    }
  }

  async function archiveAssetClass(assetClass: AssetClass) {
    const activeAccounts = workspace.accounts.filter((row) => row.account.assetClassId === assetClass.id).length;
    if (activeAccounts > 0) {
      setError(`Archive or move the ${activeAccounts} active account${activeAccounts === 1 ? "" : "s"} in “${assetClass.name}” first.`);
      return;
    }
    if (!window.confirm(`Archive “${assetClass.name}”? Its accounts and history will remain available.`)) return;
    await mutate(() => api.archiveAssetClass(assetClass.id), "Asset class archived.");
    if (routeAssetClassId === assetClass.id) navigate("/");
  }

  async function archiveAccount(account: Account) {
    if (!window.confirm(`Archive “${account.name}”? Its transactions and valuations will be preserved.`)) return;
    await mutate(() => api.archiveAccount(account.id), "Account archived.");
  }

  async function deleteAssetClass(assetClass: AssetClass) {
    if (!window.confirm(`Permanently delete “${assetClass.name}” and all accounts, transactions, and valuations in this asset class? This cannot be undone.`)) return;
    await mutate(() => api.deleteAssetClass(assetClass.id), "Asset class and its investment records deleted.");
    if (routeAssetClassId === assetClass.id) navigate("/");
  }

  async function deleteAccount(account: Account) {
    if (!window.confirm(`Permanently delete “${account.name}” and all its transactions and valuations? This cannot be undone.`)) return;
    await mutate(() => api.deleteAccount(account.id), "Account and its investment records deleted.");
  }

  async function deleteTransaction(transaction: Transaction, accountId: string) {
    if (!window.confirm(`Permanently delete this ${transaction.type === "invest" ? "investment" : "withdrawal"} of ${moneyText(transaction.amount)}? This cannot be undone.`)) return;
    await mutate(
      () => api.deleteTransaction(transaction.id),
      "Transaction deleted.",
      () => ({ kind: "history", accountId }),
    );
  }

  async function deleteValuation(valuation: Valuation, accountId: string) {
    if (!window.confirm(`Permanently delete the valuation of ${moneyText(valuation.totalValue)} dated ${dateText(valuation.date)}? This cannot be undone.`)) return;
    await mutate(
      () => api.deleteValuation(valuation.id),
      "Valuation deleted.",
      () => ({ kind: "history", accountId }),
    );
  }

  const historyRow = modal?.kind === "history" ? workspace.accounts.find((row) => row.account.id === modal.accountId) : undefined;
  const formattedDate = new Intl.DateTimeFormat("en-IN", { weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(new Date());

  async function completeLogin(currentUser: UserProfile) {
    const data = await loadWorkspace();
    setWorkspace(data);
    setUser(currentUser);
    setAuthPageError("");
  }

  async function signOut() {
    try { await api.logout(); } catch { /* The server may already have expired the session. */ }
    setWorkspace(emptyWorkspace);
    setUser(null);
    navigate("/login", { replace: true });
  }

  function setSort(key: AccountSortKey) {
    if (sortKey === key) {
      setSortDirection((current) => current === "asc" ? "desc" : "asc");
    } else {
      setSortKey(key);
      setSortDirection(key === "name" || key === "assetClass" ? "asc" : "desc");
    }
  }

  function sortHeading(label: string, key: AccountSortKey) {
    const active = sortKey === key;
    return <th aria-sort={active ? sortDirection === "asc" ? "ascending" : "descending" : "none"}><button className="sort-heading" onClick={() => setSort(key)}>{label}<span aria-hidden="true">{active ? sortDirection === "asc" ? "↑" : "↓" : "↕"}</span></button></th>;
  }

  function clearAccountFilters() {
    setAccountSearch("");
    setAssetClassFilter("all");
    setMinValueFilter("");
    setMaxValueFilter("");
    setMinInvestedFilter("");
    setMaxInvestedFilter("");
    setMinGainFilter("");
    setMaxGainFilter("");
    setMinChangeFilter("");
    setMaxChangeFilter("");
    setMinXirrFilter("");
    setMaxXirrFilter("");
    setFromDateFilter("");
    setToDateFilter("");
  }

  const publicAuthRoutes = ["/login", "/register", "/verify-email", "/forgot-password", "/reset-password"];
  if (!authReady) return <main className="auth-screen"><section className="auth-card"><div className="brand auth-brand"><span className="brand-mark">F</span><span>folio<span className="brand-light">pulse</span></span></div><p>Connecting to your private portfolio…</p></section></main>;
  if (!user) return <AuthPages onLogin={completeLogin} initialError={authPageError} />;
  if (publicAuthRoutes.includes(location.pathname)) return <Navigate to="/" replace />;

  return (
    <main className="shell">
      <aside className="sidebar">
        <div className="brand"><span className="brand-mark">F</span><span>folio<span className="brand-light">pulse</span></span></div>
        <div className="workspace-label">WORKSPACE</div>
        <NavLink to="/" end className={({ isActive }) => `nav-item${isActive ? " active" : ""}`}><span>▦</span> Overview</NavLink>
        <button className="nav-item" onClick={() => document.getElementById("accounts")?.scrollIntoView({ behavior: "smooth" })}><span>◫</span> Accounts <span className="nav-count">{accountRows.length}</span></button>
        <button className="nav-item" onClick={() => document.getElementById("accounts")?.scrollIntoView({ behavior: "smooth" })}><span>⇄</span> Activity</button>
        <div className="side-divider" />
        <div className="side-label-row"><div className="workspace-label">ASSET CLASSES</div><button className="mini-add" aria-label="Add asset class" onClick={() => setModal({ kind: "asset-class" })}>＋</button></div>
        {workspace.assetClasses.map((item, index) => (
          <div className={`class-row${routeAssetClassId === item.id ? " selected" : ""}`} key={item.id}>
            <NavLink to={`/asset-classes/${item.id}`} className={({ isActive }) => `class-nav-link${isActive ? " active" : ""}`}>
              <span className="class-color" style={{ backgroundColor: palette[index % palette.length] }} />
              <span className="class-name">{item.name}</span>
            </NavLink>
            <span className="class-tools"><button aria-label={`Rename ${item.name}`} onClick={() => setModal({ kind: "asset-class", assetClass: item })}>✎</button><button aria-label={`Archive ${item.name}`} title="Archive" onClick={() => void archiveAssetClass(item)}>×</button><button aria-label={`Delete ${item.name}`} title="Delete permanently" onClick={() => void deleteAssetClass(item)}>⌫</button></span>
          </div>
        ))}
            <button className="add-class" onClick={() => setModal({ kind: "asset-class" })}>＋ Add asset class</button>
        <div className="sidebar-bottom"><div className="avatar">{user.username.slice(0, 2).toUpperCase()}</div><div><NavLink className="profile-nav-link" to="/profile"><strong>{user.username}</strong><small>Profile & security</small></NavLink></div><button className="more sign-out-side" type="button" onClick={() => void signOut()} aria-label="Sign out">↗</button></div>
      </aside>

      <section className="main-area">
        <header className="topbar"><div className="breadcrumb">Portfolio <span>/</span> {isProfileRoute ? "Profile" : selectedAssetClass?.name ?? (isAssetClassRoute && loading ? "Loading asset class" : isNotFoundRoute ? "Page not found" : "Overview")}</div><div className="top-actions"><span className={`updated${error ? " offline" : ""}`}><i />{loading ? "Loading portfolio" : error ? "API unavailable" : "Connected to portfolio"}</span><NavLink className="profile-top-link" to="/profile">{user.username}</NavLink><button className="sign-out-button" onClick={() => void signOut()}>Sign out</button></div></header>
        <div className="content">
          {!isProfileRoute && <div className="page-heading"><div><div className="eyebrow">{formattedDate.toUpperCase()}</div><h1>{isDashboardRoute ? "Your portfolio" : selectedAssetClass?.name ?? (isAssetClassRoute && loading ? "Loading asset class" : "Page not found")}</h1><p>{isDashboardRoute ? "A clear view of everything you’re building." : selectedAssetClass ? "Performance and accounts for this asset class." : isAssetClassRoute && loading ? "Loading your asset class data." : "The requested page could not be found."}</p></div>{!isNotFoundRoute && <button className="primary-button" disabled={isAssetClassRoute && selectedAssetAccounts.length === 0} onClick={() => setModal({ kind: "entry", mode: "transaction", accountId: isAssetClassRoute ? selectedAssetAccounts[0]?.account.id : undefined })}>＋ <span>Add entry</span></button>}</div>}
          {error && <div className="notice error-notice"><span>{error}</span><button onClick={() => void refresh()}>Retry</button></div>}
          {notice && !error && <div className="notice success-notice"><span>{notice}</span><button aria-label="Dismiss message" onClick={() => setNotice("")}>×</button></div>}

          {isProfileRoute && <ProfilePage user={user} onUserUpdate={setUser} />}

          {isDashboardRoute && <>
          <section className="metrics-grid">
            <article className="metric-card featured"><div className="card-label">TOTAL VALUE <span className="info">i</span></div><div className="metric-value">{moneyText(totalValue)}</div><div className="metric-foot"><span className={`positive-pill${(totalGainPercent ?? 0) < 0 ? " negative-pill" : ""}`}>{percentText(totalGainPercent)}</span><span>gain on valued accounts</span></div><div className="metric-sub">{valuedAccounts.length} of {accountRows.length} accounts valued</div></article>
            <article className="metric-card"><div className="card-label">TOTAL INVESTED <span className="tiny-icon">↗</span></div><div className={`metric-value${negativeClass(totalInvested)}`}>{moneyText(totalInvested)}</div><div className="metric-sub">Across {accountRows.length} accounts</div></article>
            <article className="metric-card"><div className="card-label">TOTAL GAIN <span className="tiny-icon green">↗</span></div><div className={`metric-value${(totalGain ?? 0) < 0 ? " negative-text" : " green-text"}`}>{moneyText(totalGain)}</div><div className="metric-sub">{valuedAccounts.length} valued account{valuedAccounts.length === 1 ? "" : "s"} · <span className={negativeClass(totalGainPercent)}>{percentText(totalGainPercent)}</span></div><div className="gain-track"><i style={{ width: `${totalValue && totalGain !== null ? Math.min(100, Math.max(0, (totalGain / totalValue) * 100)) : 0}%` }} /></div><div className="track-labels"><span>Invested</span><span>Growth</span></div></article>
            <article className="metric-card"><div className="card-label">ANNUALIZED RETURN <span className="info">i</span></div><div className="metric-value">—</div><div className="metric-sub">Portfolio XIRR</div><div className="return-note">XIRR is shown per account below.</div></article>
          </section>

          <section className="panel chart-panel"><div className="panel-heading"><div><h2>Portfolio value over time</h2><p>Latest available valuation carried forward for each account</p></div><div className="range-switch" aria-label="Chart date range">{(["1M", "3M", "1Y", "ALL"] as ChartRange[]).map((range) => <button key={range} type="button" className={chartRange === range ? "selected" : ""} onClick={() => setChartRange(range)}>{range}</button>)}</div></div>
            {visiblePortfolioHistory.length ? <div className="portfolio-chart"><ResponsiveContainer width="100%" height="100%"><AreaChart data={visiblePortfolioHistory} margin={{ top: 12, right: 10, bottom: 0, left: 0 }}><defs><linearGradient id="portfolioValueFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#4c9279" stopOpacity={0.2} /><stop offset="95%" stopColor="#4c9279" stopOpacity={0.015} /></linearGradient></defs><CartesianGrid vertical={false} stroke="#edf1ef" strokeDasharray="3 4" /><XAxis dataKey="date" tickFormatter={(value: string) => new Date(`${value}T00:00:00`).toLocaleDateString("en-IN", { month: "short", year: "2-digit" })} tick={{ fill: "#98a29f", fontSize: 9 }} tickLine={false} axisLine={false} minTickGap={30} /><YAxis tickFormatter={(value: number) => value >= 1000000 ? `₹${(value / 1000000).toFixed(1)}M` : `₹${(value / 1000).toFixed(0)}k`} tick={{ fill: "#98a29f", fontSize: 9 }} tickLine={false} axisLine={false} width={58} /><Tooltip labelFormatter={(value) => dateText(String(value))} formatter={(value) => [moneyText(Number(value)), "Portfolio value"]} contentStyle={{ border: "1px solid #e6ece8", borderRadius: 7, fontSize: 10, boxShadow: "0 5px 18px #18372812" }} /><Area type="monotone" dataKey="value" stroke="#4b8c75" strokeWidth={2.2} fill="url(#portfolioValueFill)" activeDot={{ r: 4, strokeWidth: 0, fill: "#36735e" }} /></AreaChart></ResponsiveContainer></div> : <div className="chart-empty"><span className="chart-empty-icon">⌁</span><strong>No valuation history yet</strong><span>Record an account valuation to see portfolio growth over time.</span><button className="secondary-button" onClick={() => setModal({ kind: "entry", mode: "valuation" })}>＋ Add valuation</button></div>}
          </section>

          <section className="panel allocation-panel"><div className="panel-heading"><div><h2>Allocation</h2><p>How your portfolio is distributed</p></div><span className="select-button">By asset class</span></div>
            {allocation.length === 0 ? <div className="empty-inline">Add an asset class and account to see portfolio allocation.</div> : <div className="allocation-content"><div className="donut-wrap"><div className="donut" style={{ background: donutBackground }}><div><strong>{moneyText(totalValue)}</strong><small>Total value</small></div></div></div><div className="allocation-list">{allocation.map((item, index) => <div className="allocation-row" key={item.id}><span className="legend-dot" style={{ backgroundColor: palette[index % palette.length] }} /><span className="allocation-name">{item.name}</span><div className="allocation-bar"><i style={{ width: `${totalValue ? (item.value / totalValue) * 100 : 0}%`, backgroundColor: palette[index % palette.length] }} /></div><strong>{totalValue ? ((item.value / totalValue) * 100).toFixed(1) : "0.0"}%</strong><small>{moneyText(item.value)}</small></div>)}</div></div>}
          </section>
          </>}

          {isAssetClassRoute && selectedAssetClass && <>
            <section className="metrics-grid asset-class-metrics">
              <article className="metric-card featured"><div className="card-label">TOTAL VALUE</div><div className="metric-value">{moneyText(selectedAssetValue)}</div><div className="metric-sub">Latest valuation · {selectedValuedAccounts.length} of {selectedAssetAccounts.length} accounts</div></article>
              <article className="metric-card"><div className="card-label">TOTAL INVESTED</div><div className={`metric-value${negativeClass(selectedAssetInvested)}`}>{moneyText(selectedAssetInvested)}</div><div className="metric-sub">Across {selectedAssetAccounts.length} accounts</div></article>
              <article className="metric-card"><div className="card-label">TOTAL GAIN / LOSS</div><div className={`metric-value${selectedAssetGain === null ? "" : selectedAssetGain < 0 ? " negative-text" : " green-text"}`}>{moneyText(selectedAssetGain)}</div><div className="metric-sub"><span className={negativeClass(selectedAssetGainPercent)}>{percentText(selectedAssetGainPercent)}</span> on valued accounts</div></article>
              <article className="metric-card"><div className="card-label">ACCOUNTS</div><div className="metric-value">{selectedAssetAccounts.length}</div><div className="metric-sub">In this asset class</div></article>
            </section>
            <section className="panel chart-panel"><div className="panel-heading"><div><h2>{selectedAssetClass.name} value over time</h2><p>Sum of the latest recorded valuation for each account</p></div><div className="range-switch" aria-label="Chart date range">{(["1M", "3M", "1Y", "ALL"] as ChartRange[]).map((range) => <button key={range} type="button" className={chartRange === range ? "selected" : ""} onClick={() => setChartRange(range)}>{range}</button>)}</div></div>
              {visibleSelectedAssetHistory.length ? <div className="portfolio-chart"><ResponsiveContainer width="100%" height="100%"><AreaChart data={visibleSelectedAssetHistory} margin={{ top: 12, right: 10, bottom: 0, left: 0 }}><defs><linearGradient id="assetClassValueFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#4c9279" stopOpacity={0.2} /><stop offset="95%" stopColor="#4c9279" stopOpacity={0.015} /></linearGradient></defs><CartesianGrid vertical={false} stroke="#edf1ef" strokeDasharray="3 4" /><XAxis dataKey="date" tickFormatter={(value: string) => new Date(`${value}T00:00:00`).toLocaleDateString("en-IN", { month: "short", year: "2-digit" })} tick={{ fill: "#98a29f", fontSize: 9 }} tickLine={false} axisLine={false} minTickGap={30} /><YAxis tickFormatter={(value: number) => value >= 1000000 ? `₹${(value / 1000000).toFixed(1)}M` : `₹${(value / 1000).toFixed(0)}k`} tick={{ fill: "#98a29f", fontSize: 9 }} tickLine={false} axisLine={false} width={58} /><Tooltip labelFormatter={(value) => dateText(String(value))} formatter={(value) => [moneyText(Number(value)), "Asset class value"]} contentStyle={{ border: "1px solid #e6ece8", borderRadius: 7, fontSize: 10, boxShadow: "0 5px 18px #18372812" }} /><Area type="monotone" dataKey="value" stroke="#4b8c75" strokeWidth={2.2} fill="url(#assetClassValueFill)" activeDot={{ r: 4, strokeWidth: 0, fill: "#36735e" }} /></AreaChart></ResponsiveContainer></div> : <div className="chart-empty"><span className="chart-empty-icon">⌁</span><strong>No valuation history yet</strong><span>Record a valuation for an account in this asset class to see its growth.</span></div>}
            </section>
          </>}

          {isNotFoundRoute && <div className="panel route-not-found"><strong>Page not found</strong><p>Use the navigation to open an asset class or return to the overview.</p><NavLink className="secondary-button" to="/">Back to overview</NavLink></div>}
          {isAssetClassRoute && !selectedAssetClass && !loading && !error && <div className="panel route-not-found"><strong>Asset class not found</strong><p>It may have been archived or deleted.</p><NavLink className="secondary-button" to="/">Back to overview</NavLink></div>}

          {(isDashboardRoute || (isAssetClassRoute && selectedAssetClass)) && <section className="panel accounts-panel" id="accounts"><div className="panel-heading"><div><h2>{selectedAssetClass ? `${selectedAssetClass.name} accounts` : "Accounts"}</h2><p>{selectedAssetClass ? "Accounts and latest performance in this asset class." : "Your investment accounts and latest performance"}</p></div><div className="account-panel-actions"><button className={`filter-toggle${filtersVisible ? " active" : ""}`} type="button" aria-label={filtersVisible ? "Hide filters" : "Show filters"} aria-expanded={filtersVisible} aria-controls="account-filters" title={filtersVisible ? "Hide filters" : "Show filters"} onClick={() => setFiltersVisible((visible) => !visible)}><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 4h14l-5.4 6.1v4.2l-3.2 1.7v-5.9L3 4Z" /></svg><span>Filters</span></button><button className="text-button" onClick={() => setModal({ kind: "account" })}>＋ Add account</button></div></div>
            {filtersVisible && <div className="account-filters" id="account-filters" aria-label="Filter accounts">
              <label className="filter-group">Account<input type="search" value={accountSearch} onChange={(event) => setAccountSearch(event.target.value)} placeholder="Search name" /></label>
              {!routeAssetClassId && <label className="filter-group">Asset class<select value={assetClassFilter} onChange={(event) => setAssetClassFilter(event.target.value)}><option value="all">All classes</option>{workspace.assetClasses.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>}
              <NumericRangeFilter label="Total value (INR)" min={minValueFilter} max={maxValueFilter} setMin={setMinValueFilter} setMax={setMaxValueFilter} />
              <NumericRangeFilter label="Total invested (INR)" min={minInvestedFilter} max={maxInvestedFilter} setMin={setMinInvestedFilter} setMax={setMaxInvestedFilter} />
              <NumericRangeFilter label="Gain / loss (INR)" min={minGainFilter} max={maxGainFilter} setMin={setMinGainFilter} setMax={setMaxGainFilter} />
              <NumericRangeFilter label="Change in gain (INR)" min={minChangeFilter} max={maxChangeFilter} setMin={setMinChangeFilter} setMax={setMaxChangeFilter} />
              <NumericRangeFilter label="XIRR (%)" min={minXirrFilter} max={maxXirrFilter} setMin={setMinXirrFilter} setMax={setMaxXirrFilter} step="0.1" />
              <DateRangeFilter min={fromDateFilter} max={toDateFilter} setMin={setFromDateFilter} setMax={setToDateFilter} />
              <button className="clear-filters" onClick={clearAccountFilters}>Clear filters</button>
            </div>}
            <div className="table-wrap"><table><thead><tr>{sortHeading("ACCOUNT", "name")}{sortHeading("ASSET CLASS", "assetClass")}{sortHeading("TOTAL VALUE", "totalValue")}{sortHeading("TOTAL INVESTED", "totalInvested")}{sortHeading("GAIN / LOSS", "totalGain")}{sortHeading("CHANGE IN GAIN", "changeInGain")}{sortHeading("XIRR", "xirr")}{sortHeading("LAST UPDATED", "valuationDate")}<th /></tr></thead>
              <tbody>{displayedAccounts.map(({ account, metrics }) => {
                const assetClass = workspace.assetClasses.find((item) => item.id === account.assetClassId);
                return <tr key={account.id}><td><div className="account-cell"><span className={`account-icon ${account.assetClassId}`} /> <strong>{account.name}</strong></div></td><td><span className="class-tag">{assetClass?.name ?? "Archived class"}</span></td><td className={`amount${negativeClass(metrics.totalValue)}`}>{moneyText(metrics.totalValue)}</td><td className={`amount muted-amount${negativeClass(metrics.totalInvested)}`}>{moneyText(metrics.totalInvested)}</td><td><strong className={`gain-cell${negativeClass(metrics.totalGain)}`}>{moneyText(metrics.totalGain)}</strong><small className={`gain-percent${negativeClass(metrics.totalGainPercent)}`}>{percentText(metrics.totalGainPercent)}</small></td><td><strong className={`gain-cell${negativeClass(metrics.changeInGain)}`}>{moneyText(metrics.changeInGain)}</strong><small className={`gain-percent${negativeClass(metrics.changeInGainPercent)}`}>{percentText(metrics.changeInGainPercent)}</small></td><td className={`return-cell${negativeClass(metrics.xirr)}`}>{percentText(metrics.xirr)}</td><td className="date-cell">{dateText(metrics.valuationDate)}</td><td><div className="row-tools"><button onClick={() => setModal({ kind: "history", accountId: account.id })}>History</button><button onClick={() => setModal({ kind: "account", account })}>Edit</button><button onClick={() => void archiveAccount(account)}>Archive</button><button className="delete-action" onClick={() => void deleteAccount(account)}>Delete</button></div></td></tr>;
              })}</tbody>
              {displayedAccounts.length > 0 && <tfoot><tr className="portfolio-total-row"><td><strong>Filtered total</strong></td><td><small>{displayedValuedAccounts.length}/{displayedAccounts.length} valued</small></td><td className={`amount${negativeClass(displayedTotalValue)}`}>{moneyText(displayedTotalValue)}</td><td className={`amount${negativeClass(displayedTotalInvested)}`}>{moneyText(displayedTotalInvested)}</td><td><strong className={`gain-cell${negativeClass(displayedTotalGain)}`}>{moneyText(displayedValuedAccounts.length ? displayedTotalGain : null)}</strong><small className={`gain-percent${negativeClass(displayedTotalGainPercent)}`}>{percentText(displayedTotalGainPercent)}</small></td><td><strong className={`gain-cell${negativeClass(displayedChangeRows.length ? displayedTotalChange : null)}`}>{moneyText(displayedChangeRows.length ? displayedTotalChange : null)}</strong><small className={`gain-percent${negativeClass(displayedChangePercent)}`}>{percentText(displayedChangePercent)}</small></td><td className="return-cell">—</td><td /><td /></tr></tfoot>}
            </table></div>
            {!loading && tableAccountCount === 0 && !error && (selectedAssetClass
              ? <div className="empty-table"><div className="empty-mark">＋</div><strong>No accounts in this asset class yet</strong><span>Add an account to start tracking its performance.</span><button className="primary-button" onClick={() => setModal({ kind: "account" })}>Add account</button></div>
              : <div className="empty-table"><div className="empty-mark">＋</div><strong>No accounts yet</strong><span>Create an asset class, then add an account to start tracking.</span><button className="primary-button" onClick={() => setModal({ kind: "asset-class" })}>Add asset class</button></div>)}
            {tableAccountCount > 0 && displayedAccounts.length === 0 && <div className="empty-inline">No accounts match these filters. <button className="inline-add-link" onClick={clearAccountFilters}>Clear filters</button></div>}
            <div className="table-footer"><span>Showing <strong>{displayedAccounts.length}</strong> of <strong>{tableAccountCount}</strong> accounts</span><button className="add-account" onClick={() => setModal({ kind: "account" })}>＋ Add account</button></div>
          </section>}
          {(isDashboardRoute || (isAssetClassRoute && selectedAssetClass)) && <footer className="page-footer"><span>Values use the latest recorded valuation for each account.</span><span>Portfolio totals are displayed in INR.</span></footer>}
        </div>
      </section>

      {modal?.kind === "asset-class" && <Modal title={modal.assetClass ? "Edit asset class" : "Add asset class"} subtitle="Create flexible categories for your investments." onClose={() => setModal(null)} error={error}>
        <form className="form-body" onSubmit={(event) => void saveAssetClass(event)}><label>Asset class name<input name="name" required minLength={1} maxLength={120} defaultValue={modal.assetClass?.name ?? ""} placeholder="e.g. Mutual funds" autoFocus /></label><label>Description <span className="optional-label">Optional</span><textarea name="description" rows={3} defaultValue={modal.assetClass?.description ?? ""} placeholder="Add a note about this asset class" /></label><FormActions saving={saving} onCancel={() => setModal(null)} submitLabel={modal.assetClass ? "Save changes" : "Add asset class"} /></form>
      </Modal>}

      {modal?.kind === "account" && <Modal title={modal.account ? "Edit account" : "Add account"} subtitle="Accounts hold transactions and dated valuations." onClose={() => setModal(null)} error={error}>
        <form className="form-body" onSubmit={(event) => void saveAccount(event)}><label>Account name<input name="name" required minLength={1} maxLength={160} defaultValue={modal.account?.name ?? ""} placeholder="e.g. Long-term portfolio" autoFocus /></label><label>Asset class<select name="assetClassId" required defaultValue={modal.account?.assetClassId ?? routeAssetClassId ?? workspace.assetClasses[0]?.id ?? ""}><option value="" disabled>Select an asset class</option>{workspace.assetClasses.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select>{workspace.assetClasses.length === 0 && <small className="field-help">Add an asset class first.</small>}</label><label>Currency<select value="INR" disabled><option value="INR">INR — Indian rupee</option></select><small className="field-help">The initial portfolio view uses INR totals.</small></label><label>Notes <span className="optional-label">Optional</span><textarea name="notes" rows={2} defaultValue={modal.account?.notes ?? ""} placeholder="Broker, goal, or other details" /></label><FormActions saving={saving} onCancel={() => setModal(null)} submitLabel={modal.account ? "Save changes" : "Add account"} disabled={!workspace.assetClasses.length} /></form>
      </Modal>}

      {modal?.kind === "entry" && <Modal title={modal.transaction ? "Edit transaction" : modal.valuation ? "Edit valuation" : "Add entry"} subtitle="Record a cash flow or the current account value." onClose={() => setModal(null)} error={error}>
        {!modal.transaction && !modal.valuation && <div className="form-tabs"><button type="button" className={modal.mode === "transaction" ? "selected" : ""} onClick={() => setModal({ ...modal, mode: "transaction" })}>Investment / withdrawal</button><button type="button" className={modal.mode === "valuation" ? "selected" : ""} onClick={() => setModal({ ...modal, mode: "valuation" })}>Account valuation</button></div>}
        <form className="form-body" onSubmit={(event) => void saveEntry(event)}>
          <label>Account<select name="accountId" required defaultValue={modal.accountId ?? modal.transaction?.accountId ?? modal.valuation?.accountId ?? (routeAssetClassId ? workspace.accounts.find((row) => row.account.assetClassId === routeAssetClassId)?.account.id : undefined) ?? workspace.accounts[0]?.account.id ?? ""}><option value="" disabled>Select an account</option>{workspace.assetClasses.map((assetClass) => {
            const classAccounts = workspace.accounts.filter((row) => row.account.assetClassId === assetClass.id);
            return classAccounts.length ? <optgroup key={assetClass.id} label={assetClass.name}>{classAccounts.map(({ account }) => <option key={account.id} value={account.id}>{account.name}</option>)}</optgroup> : null;
          })}</select><small className="field-help">Entries are saved to an account within an asset class.</small><button className="inline-add-link" type="button" onClick={(event) => {
            const form = event.currentTarget.form;
            const values = form ? new FormData(form) : null;
            const savedType = String(values?.get("type") ?? "invest");
            const draft: EntryDraft = {
              date: String(values?.get("date") ?? today()),
              type: savedType === "withdrawal" ? "withdrawal" : "invest",
              amount: String(values?.get("amount") ?? ""),
              totalValue: String(values?.get("totalValue") ?? ""),
              comments: String(values?.get("comments") ?? ""),
              recordValuation: values?.get("recordValuation") === "on",
            };
            setError("");
            setModal({ kind: "account", returnToEntry: { mode: modal.mode, accountId: String(values?.get("accountId") ?? modal.accountId ?? "") || undefined, draft } });
          }}>＋ Add an account</button></label>
          <label>Date<input name="date" type="date" required defaultValue={modal.transaction?.date ?? modal.valuation?.date ?? modal.draft?.date ?? today()} /></label>
          {modal.mode === "transaction" && <><label>Entry type<select name="type" defaultValue={modal.transaction?.type ?? modal.draft?.type ?? "invest"}><option value="invest">Investment</option><option value="withdrawal">Withdrawal</option></select></label><label>Amount<input name="amount" type="number" min="0.01" step="0.01" required defaultValue={modal.transaction?.amount ?? modal.draft?.amount ?? ""} placeholder="0.00" /></label></>}
          {modal.mode === "valuation" && <label>Total account value<input name="totalValue" type="number" min="0" step="0.01" required defaultValue={modal.valuation?.totalValue ?? modal.draft?.totalValue ?? ""} placeholder="0.00" /></label>}
          {modal.mode === "transaction" && !modal.transaction && <div className="combined-valuation"><label className="check-label"><input type="checkbox" name="recordValuation" defaultChecked={modal.draft?.recordValuation} /> Record the account value for this date too</label><label className="nested-value">Total account value <span className="optional-label">Optional</span><input name="totalValue" type="number" min="0" step="0.01" defaultValue={modal.draft?.totalValue ?? ""} placeholder="Leave blank to skip valuation" /></label><small>Transactions and valuations are stored separately. A valuation is needed to calculate current gain and return.</small></div>}
          <label>Comments <span className="optional-label">Optional</span><textarea name="comments" rows={3} defaultValue={modal.transaction?.comments ?? modal.valuation?.comments ?? modal.draft?.comments ?? ""} placeholder="Add a note about this entry" /></label>
          <FormActions saving={saving} onCancel={() => setModal(null)} submitLabel={modal.transaction || modal.valuation ? "Save changes" : "Save entry"} disabled={!workspace.accounts.length} />
        </form>
      </Modal>}

      {modal?.kind === "history" && historyRow && <Modal title={historyRow.account.name} subtitle={`${workspace.assetClasses.find((item) => item.id === historyRow.account.assetClassId)?.name ?? "Account"} · ${historyRow.account.currency}`} onClose={() => setModal(null)} wide error={error}>
        <div className="history-summary"><div><small>Total value</small><strong className={negativeClass(historyRow.metrics.totalValue)}>{moneyText(historyRow.metrics.totalValue)}</strong></div><div><small>Total invested</small><strong className={negativeClass(historyRow.metrics.totalInvested)}>{moneyText(historyRow.metrics.totalInvested)}</strong></div><div><small>Gain</small><strong className={negativeClass(historyRow.metrics.totalGain)}>{moneyText(historyRow.metrics.totalGain)} <em className={negativeClass(historyRow.metrics.totalGainPercent)}>{percentText(historyRow.metrics.totalGainPercent)}</em></strong></div><div><small>XIRR</small><strong className={negativeClass(historyRow.metrics.xirr)}>{percentText(historyRow.metrics.xirr)}</strong></div></div>
        <div className="snapshot-section"><div className="snapshot-title">Performance by valuation date</div>{historyRow.snapshots.length ? <div className="snapshot-table-wrap"><table className="snapshot-table"><thead><tr><th>DATE</th><th>VALUE</th><th>INVESTED</th><th>GAIN</th><th>CHANGE IN GAIN</th><th>XIRR</th></tr></thead><tbody>{[...historyRow.snapshots].reverse().map((snapshot) => <tr key={snapshot.valuationDate}><td>{dateText(snapshot.valuationDate)}</td><td className={negativeClass(snapshot.totalValue)}>{moneyText(snapshot.totalValue)}</td><td className={negativeClass(snapshot.totalInvested)}>{moneyText(snapshot.totalInvested)}</td><td><strong className={negativeClass(snapshot.totalGain)}>{moneyText(snapshot.totalGain)}</strong><small className={negativeClass(snapshot.totalGainPercent)}>{percentText(snapshot.totalGainPercent)}</small></td><td><strong className={negativeClass(snapshot.changeInGain)}>{moneyText(snapshot.changeInGain)}</strong><small className={negativeClass(snapshot.changeInGainPercent)}>{percentText(snapshot.changeInGainPercent)}</small></td><td className={negativeClass(snapshot.xirr)}>{percentText(snapshot.xirr)}</td></tr>)}</tbody></table></div> : <div className="empty-inline">Add a valuation to start tracking performance over time.</div>}</div>
        <div className="history-actions"><button className="secondary-button" onClick={() => setModal({ kind: "entry", mode: "transaction", accountId: historyRow.account.id })}>＋ Transaction</button><button className="secondary-button" onClick={() => setModal({ kind: "entry", mode: "valuation", accountId: historyRow.account.id })}>＋ Valuation</button></div>
        <div className="history-list">{[
          ...historyRow.transactions.map((item) => ({ id: item.id, date: item.date, kind: item.type === "invest" ? "Investment" : "Withdrawal", amount: item.amount, note: item.comments, record: item })),
          ...historyRow.valuations.map((item) => ({ id: item.id, date: item.date, kind: "Valuation", amount: item.totalValue, note: item.comments, record: item })),
        ].sort((a, b) => b.date.localeCompare(a.date)).map((item) => <div className="history-item" key={`${item.kind}-${item.id}`}><div className={`history-symbol ${item.kind.toLowerCase()}`}>{item.kind === "Valuation" ? "◉" : item.kind === "Investment" ? "↗" : "↙"}</div><div className="history-main"><strong>{item.kind}</strong><small>{dateText(item.date)}{item.note ? ` · ${item.note}` : ""}</small></div><strong className={`history-amount${item.kind === "Withdrawal" ? " negative-text" : ""}`}>{moneyText(item.kind === "Withdrawal" ? -item.amount : item.amount)}</strong><button className="edit-record" onClick={() => setModal(item.kind === "Valuation" ? { kind: "entry", mode: "valuation", accountId: historyRow.account.id, valuation: item.record as Valuation } : { kind: "entry", mode: "transaction", accountId: historyRow.account.id, transaction: item.record as Transaction })}>Edit</button><button className="delete-record" aria-label={`Delete ${item.kind.toLowerCase()}`} onClick={() => item.kind === "Valuation" ? void deleteValuation(item.record as Valuation, historyRow.account.id) : void deleteTransaction(item.record as Transaction, historyRow.account.id)}>Delete</button></div>)}
          {!historyRow.transactions.length && !historyRow.valuations.length && <div className="empty-inline">No entries recorded for this account yet.</div>}
        </div>
      </Modal>}
    </main>
  );
}

function FormActions({ saving, onCancel, submitLabel, disabled = false }: { saving: boolean; onCancel: () => void; submitLabel: string; disabled?: boolean }) {
  return <div className="form-actions"><button className="cancel-button" type="button" onClick={onCancel}>Cancel</button><button className="primary-button" type="submit" disabled={saving || disabled}>{saving ? "Saving…" : submitLabel}</button></div>;
}

function NumericRangeFilter({ label, min, max, setMin, setMax, step = "any" }: { label: string; min: string; max: string; setMin: (value: string) => void; setMax: (value: string) => void; step?: string }) {
  return <fieldset className="filter-group range-filter"><legend>{label}</legend><div className="filter-range-inputs"><input aria-label={`${label} minimum`} type="number" step={step} value={min} onChange={(event) => setMin(event.target.value)} placeholder="Min" /><input aria-label={`${label} maximum`} type="number" step={step} value={max} onChange={(event) => setMax(event.target.value)} placeholder="Max" /></div></fieldset>;
}

function DateRangeFilter({ min, max, setMin, setMax }: { min: string; max: string; setMin: (value: string) => void; setMax: (value: string) => void }) {
  return <fieldset className="filter-group range-filter"><legend>Last updated</legend><div className="filter-range-inputs"><input aria-label="Last updated from" type="date" value={min} onChange={(event) => setMin(event.target.value)} /><input aria-label="Last updated to" type="date" value={max} onChange={(event) => setMax(event.target.value)} /></div></fieldset>;
}
