import { useCallback, useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { api, AuthenticationRequiredError, clearApiCredentials, loadWorkspace, setApiCredentials, type WorkspaceData } from "./api";
import type { Account, AssetClass, Transaction, TransactionType, Valuation } from "./domain/types";

type EntryMode = "transaction" | "valuation";
type ChartRange = "1M" | "3M" | "1Y" | "ALL";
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

function dateText(value: string | null): string {
  if (!value) return "—";
  return new Date(`${value}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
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
  const [workspace, setWorkspace] = useState<WorkspaceData>(emptyWorkspace);
  const [modal, setModal] = useState<ModalState | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [authRequired, setAuthRequired] = useState(false);
  const [authError, setAuthError] = useState("");
  const [notice, setNotice] = useState("");
  const [chartRange, setChartRange] = useState<ChartRange>("ALL");

  const refresh = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      setWorkspace(await loadWorkspace());
      setAuthRequired(false);
    } catch (cause) {
      if (cause instanceof AuthenticationRequiredError) {
        setAuthRequired(true);
        setError("");
      } else {
        setError(cause instanceof Error ? cause.message : "Unable to load portfolio data.");
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  const accountRows = workspace.accounts;
  const valuedAccounts = accountRows.filter((row) => row.metrics.totalValue !== null);
  const totalValue = valuedAccounts.reduce((sum, row) => sum + (row.metrics.totalValue ?? 0), 0);
  const totalInvested = accountRows.reduce((sum, row) => sum + row.metrics.totalInvested, 0);
  const valuedInvested = valuedAccounts.reduce((sum, row) => sum + row.metrics.totalInvested, 0);
  const totalGain = valuedAccounts.length
    ? valuedAccounts.reduce((sum, row) => sum + (row.metrics.totalGain ?? 0), 0)
    : null;
  const totalGainPercent = totalGain === null || valuedInvested === 0 ? null : totalGain / valuedInvested;
  const totalChangeInGain = accountRows.reduce((sum, row) => sum + (row.metrics.changeInGain ?? 0), 0);
  const totalChangeBase = accountRows.reduce((sum, row) => sum + (row.metrics.changeInGain === null ? 0 : (row.valuations.length > 1 ? row.valuations.slice().sort((a, b) => a.date.localeCompare(b.date)).at(-2)?.totalValue ?? 0 : 0)), 0);
  const totalChangePercent = totalChangeBase === 0 ? null : totalChangeInGain / totalChangeBase;
  const allocation = workspace.assetClasses.map((assetClass) => ({
    ...assetClass,
    value: valuedAccounts.filter((row) => row.account.assetClassId === assetClass.id)
      .reduce((sum, row) => sum + (row.metrics.totalValue ?? 0), 0),
  }));
  const totalAllocation = allocation.reduce((sum, item) => sum + item.value, 0);
  const portfolioHistory = useMemo(() => {
    const dates = [...new Set(accountRows.flatMap((row) => row.valuations.map((valuation) => valuation.date)))].sort();
    const series = accountRows.map((row) => row.valuations.slice().sort((a, b) => a.date.localeCompare(b.date)));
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
  }, [accountRows]);
  const visiblePortfolioHistory = useMemo(() => {
    if (!portfolioHistory.length) return [];
    const latestDate = new Date(`${portfolioHistory[portfolioHistory.length - 1].date}T00:00:00Z`);
    const days = chartRange === "1M" ? 30 : chartRange === "3M" ? 90 : chartRange === "1Y" ? 365 : null;
    const filtered = days === null ? portfolioHistory : portfolioHistory.filter((point) => {
      const cutoff = new Date(latestDate);
      cutoff.setUTCDate(cutoff.getUTCDate() - days);
      return point.date >= cutoff.toISOString().slice(0, 10);
    });
    if (filtered.length <= 70) return filtered;
    const step = (filtered.length - 1) / 69;
    return Array.from({ length: 70 }, (_, index) => filtered[Math.round(index * step)]);
  }, [portfolioHistory, chartRange]);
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
  }

  async function archiveAccount(account: Account) {
    if (!window.confirm(`Archive “${account.name}”? Its transactions and valuations will be preserved.`)) return;
    await mutate(() => api.archiveAccount(account.id), "Account archived.");
  }

  async function deleteAssetClass(assetClass: AssetClass) {
    if (!window.confirm(`Permanently delete “${assetClass.name}” and all accounts, transactions, and valuations in this asset class? This cannot be undone.`)) return;
    await mutate(() => api.deleteAssetClass(assetClass.id), "Asset class and its investment records deleted.");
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

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setApiCredentials(String(form.get("username") ?? ""), String(form.get("password") ?? ""));
    setAuthError("");
    setLoading(true);
    try {
      setWorkspace(await loadWorkspace());
      setAuthRequired(false);
    } catch (cause) {
      clearApiCredentials();
      setAuthRequired(true);
      setAuthError(cause instanceof AuthenticationRequiredError
        ? "The username or password is incorrect."
        : cause instanceof Error ? cause.message : "Unable to connect to the API.");
    } finally {
      setLoading(false);
    }
  }

  function signOut() {
    clearApiCredentials();
    setWorkspace(emptyWorkspace);
    setAuthError("");
    setAuthRequired(true);
  }

  if (authRequired) {
    return (
      <main className="auth-screen">
        <section className="auth-card">
          <div className="brand auth-brand"><span className="brand-mark">F</span><span>folio<span className="brand-light">pulse</span></span></div>
          <h1>Sign in to your portfolio</h1>
          <p>This private workspace is protected by its owner credentials.</p>
          {authError && <div className="modal-error" role="alert">{authError}</div>}
          <form className="form-body" onSubmit={(event) => void signIn(event)}>
            <label>Username<input name="username" autoComplete="username" required autoFocus /></label>
            <label>Password<input name="password" type="password" autoComplete="current-password" required /></label>
            <button className="primary-button auth-submit" type="submit" disabled={loading}>{loading ? "Connecting…" : "Sign in"}</button>
          </form>
        </section>
      </main>
    );
  }

  return (
    <main className="shell">
      <aside className="sidebar">
        <div className="brand"><span className="brand-mark">F</span><span>folio<span className="brand-light">pulse</span></span></div>
        <div className="workspace-label">WORKSPACE</div>
        <button className="nav-item active"><span>▦</span> Overview</button>
        <button className="nav-item" onClick={() => document.getElementById("accounts")?.scrollIntoView({ behavior: "smooth" })}><span>◫</span> Accounts <span className="nav-count">{accountRows.length}</span></button>
        <button className="nav-item" onClick={() => document.getElementById("accounts")?.scrollIntoView({ behavior: "smooth" })}><span>⇄</span> Activity</button>
        <div className="side-divider" />
        <div className="side-label-row"><div className="workspace-label">ASSET CLASSES</div><button className="mini-add" aria-label="Add asset class" onClick={() => setModal({ kind: "asset-class" })}>＋</button></div>
        {workspace.assetClasses.map((item, index) => (
          <div className="class-row" key={item.id}>
            <span className="class-color" style={{ backgroundColor: palette[index % palette.length] }} />
            <span className="class-name">{item.name}</span>
            <span className="class-tools"><button aria-label={`Rename ${item.name}`} onClick={() => setModal({ kind: "asset-class", assetClass: item })}>✎</button><button aria-label={`Archive ${item.name}`} title="Archive" onClick={() => void archiveAssetClass(item)}>×</button><button aria-label={`Delete ${item.name}`} title="Delete permanently" onClick={() => void deleteAssetClass(item)}>⌫</button></span>
          </div>
        ))}
            <button className="add-class" onClick={() => setModal({ kind: "asset-class" })}>＋ Add asset class</button>
        <div className="sidebar-bottom"><div className="avatar">FP</div><div><strong>My portfolio</strong><small>Personal workspace</small></div><span className="more">···</span></div>
      </aside>

      <section className="main-area">
        <header className="topbar"><div className="breadcrumb">Portfolio <span>/</span> Overview</div><div className="top-actions"><span className={`updated${error ? " offline" : ""}`}><i />{loading ? "Loading portfolio" : error ? "API unavailable" : "Connected to portfolio"}</span><button className="sign-out-button" onClick={signOut}>Sign out</button><div className="avatar small">FP</div></div></header>
        <div className="content">
          <div className="page-heading"><div><div className="eyebrow">{formattedDate.toUpperCase()}</div><h1>Your portfolio</h1><p>A clear view of everything you’re building.</p></div><button className="primary-button" onClick={() => setModal({ kind: "entry", mode: "transaction" })}>＋ <span>Add entry</span></button></div>
          {error && <div className="notice error-notice"><span>{error}</span><button onClick={() => void refresh()}>Retry</button></div>}
          {notice && !error && <div className="notice success-notice"><span>{notice}</span><button aria-label="Dismiss message" onClick={() => setNotice("")}>×</button></div>}

          <section className="metrics-grid">
            <article className="metric-card featured"><div className="card-label">TOTAL VALUE <span className="info">i</span></div><div className="metric-value">{moneyText(totalValue)}</div><div className="metric-foot"><span className={`positive-pill${(totalGainPercent ?? 0) < 0 ? " negative-pill" : ""}`}>{percentText(totalGainPercent)}</span><span>gain on valued accounts</span></div><div className="metric-sub">{valuedAccounts.length} of {accountRows.length} accounts valued</div></article>
            <article className="metric-card"><div className="card-label">TOTAL INVESTED <span className="tiny-icon">↗</span></div><div className="metric-value">{moneyText(totalInvested)}</div><div className="metric-sub">Across {accountRows.length} accounts</div></article>
            <article className="metric-card"><div className="card-label">TOTAL GAIN <span className="tiny-icon green">↗</span></div><div className={`metric-value${(totalGain ?? 0) < 0 ? " negative-text" : " green-text"}`}>{moneyText(totalGain)}</div><div className="metric-sub">{valuedAccounts.length} valued account{valuedAccounts.length === 1 ? "" : "s"} · {percentText(totalGainPercent)}</div><div className="gain-track"><i style={{ width: `${totalValue && totalGain !== null ? Math.min(100, Math.max(0, (totalGain / totalValue) * 100)) : 0}%` }} /></div><div className="track-labels"><span>Invested</span><span>Growth</span></div></article>
            <article className="metric-card"><div className="card-label">ANNUALIZED RETURN <span className="info">i</span></div><div className="metric-value">—</div><div className="metric-sub">Portfolio XIRR</div><div className="return-note">XIRR is shown per account below.</div></article>
          </section>

          <section className="panel chart-panel"><div className="panel-heading"><div><h2>Portfolio value over time</h2><p>Latest available valuation carried forward for each account</p></div><div className="range-switch" aria-label="Chart date range">{(["1M", "3M", "1Y", "ALL"] as ChartRange[]).map((range) => <button key={range} type="button" className={chartRange === range ? "selected" : ""} onClick={() => setChartRange(range)}>{range}</button>)}</div></div>
            {visiblePortfolioHistory.length ? <div className="portfolio-chart"><ResponsiveContainer width="100%" height="100%"><AreaChart data={visiblePortfolioHistory} margin={{ top: 12, right: 10, bottom: 0, left: 0 }}><defs><linearGradient id="portfolioValueFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#4c9279" stopOpacity={0.2} /><stop offset="95%" stopColor="#4c9279" stopOpacity={0.015} /></linearGradient></defs><CartesianGrid vertical={false} stroke="#edf1ef" strokeDasharray="3 4" /><XAxis dataKey="date" tickFormatter={(value: string) => new Date(`${value}T00:00:00`).toLocaleDateString("en-IN", { month: "short", year: "2-digit" })} tick={{ fill: "#98a29f", fontSize: 9 }} tickLine={false} axisLine={false} minTickGap={30} /><YAxis tickFormatter={(value: number) => value >= 1000000 ? `₹${(value / 1000000).toFixed(1)}M` : `₹${(value / 1000).toFixed(0)}k`} tick={{ fill: "#98a29f", fontSize: 9 }} tickLine={false} axisLine={false} width={58} /><Tooltip labelFormatter={(value) => dateText(String(value))} formatter={(value) => [moneyText(Number(value)), "Portfolio value"]} contentStyle={{ border: "1px solid #e6ece8", borderRadius: 7, fontSize: 10, boxShadow: "0 5px 18px #18372812" }} /><Area type="monotone" dataKey="value" stroke="#4b8c75" strokeWidth={2.2} fill="url(#portfolioValueFill)" activeDot={{ r: 4, strokeWidth: 0, fill: "#36735e" }} /></AreaChart></ResponsiveContainer></div> : <div className="chart-empty"><span className="chart-empty-icon">⌁</span><strong>No valuation history yet</strong><span>Record an account valuation to see portfolio growth over time.</span><button className="secondary-button" onClick={() => setModal({ kind: "entry", mode: "valuation" })}>＋ Add valuation</button></div>}
          </section>

          <section className="panel allocation-panel"><div className="panel-heading"><div><h2>Allocation</h2><p>How your portfolio is distributed</p></div><span className="select-button">By asset class</span></div>
            {allocation.length === 0 ? <div className="empty-inline">Add an asset class and account to see portfolio allocation.</div> : <div className="allocation-content"><div className="donut-wrap"><div className="donut" style={{ background: donutBackground }}><div><strong>{moneyText(totalValue)}</strong><small>Total value</small></div></div></div><div className="allocation-list">{allocation.map((item, index) => <div className="allocation-row" key={item.id}><span className="legend-dot" style={{ backgroundColor: palette[index % palette.length] }} /><span className="allocation-name">{item.name}</span><div className="allocation-bar"><i style={{ width: `${totalValue ? (item.value / totalValue) * 100 : 0}%`, backgroundColor: palette[index % palette.length] }} /></div><strong>{totalValue ? ((item.value / totalValue) * 100).toFixed(1) : "0.0"}%</strong><small>{moneyText(item.value)}</small></div>)}</div></div>}
          </section>

          <section className="panel accounts-panel" id="accounts"><div className="panel-heading"><div><h2>Accounts</h2><p>Your investment accounts and latest performance</p></div><button className="text-button" onClick={() => setModal({ kind: "account" })}>＋ Add account</button></div>
            <div className="table-wrap"><table><thead><tr><th>ACCOUNT</th><th>ASSET CLASS</th><th>TOTAL VALUE</th><th>TOTAL INVESTED</th><th>GAIN / LOSS</th><th>CHANGE IN GAIN</th><th>XIRR</th><th>LAST UPDATED</th><th /></tr></thead>
              <tbody>{accountRows.map(({ account, metrics }) => {
                const assetClass = workspace.assetClasses.find((item) => item.id === account.assetClassId);
                return <tr key={account.id}><td><div className="account-cell"><span className={`account-icon ${account.assetClassId}`} /> <strong>{account.name}</strong></div></td><td><span className="class-tag">{assetClass?.name ?? "Archived class"}</span></td><td className="amount">{moneyText(metrics.totalValue)}</td><td className="amount muted-amount">{moneyText(metrics.totalInvested)}</td><td><strong className={`gain-cell${(metrics.totalGain ?? 0) < 0 ? " negative-text" : ""}`}>{moneyText(metrics.totalGain)}</strong><small className="gain-percent">{percentText(metrics.totalGainPercent)}</small></td><td><strong className="gain-cell">{moneyText(metrics.changeInGain)}</strong><small className="gain-percent">{percentText(metrics.changeInGainPercent)}</small></td><td className="return-cell">{percentText(metrics.xirr)}</td><td className="date-cell">{dateText(metrics.valuationDate)}</td><td><div className="row-tools"><button onClick={() => setModal({ kind: "history", accountId: account.id })}>History</button><button onClick={() => setModal({ kind: "account", account })}>Edit</button><button onClick={() => void archiveAccount(account)}>Archive</button><button className="delete-action" onClick={() => void deleteAccount(account)}>Delete</button></div></td></tr>;
              })}</tbody>
              {accountRows.length > 0 && <tfoot><tr className="portfolio-total-row"><td><strong>Portfolio total</strong></td><td><small>{valuedAccounts.length}/{accountRows.length} valued</small></td><td className="amount">{moneyText(totalValue)}</td><td className="amount">{moneyText(totalInvested)}</td><td><strong className="gain-cell">{moneyText(totalGain)}</strong><small className="gain-percent">{percentText(totalGainPercent)}</small></td><td><strong className="gain-cell">{moneyText(accountRows.some((row) => row.metrics.changeInGain !== null) ? totalChangeInGain : null)}</strong><small className="gain-percent">{percentText(totalChangePercent)}</small></td><td className="return-cell">—</td><td /><td /></tr></tfoot>}
            </table></div>
            {!loading && accountRows.length === 0 && !error && <div className="empty-table"><div className="empty-mark">＋</div><strong>No accounts yet</strong><span>Create an asset class, then add an account to start tracking.</span><button className="primary-button" onClick={() => setModal({ kind: "asset-class" })}>Add asset class</button></div>}
            <div className="table-footer"><span>Showing <strong>{accountRows.length}</strong> accounts</span><button className="add-account" onClick={() => setModal({ kind: "account" })}>＋ Add account</button></div>
          </section>
          <footer className="page-footer"><span>Values use the latest recorded valuation for each account.</span><span>Portfolio totals are displayed in INR.</span></footer>
        </div>
      </section>

      {modal?.kind === "asset-class" && <Modal title={modal.assetClass ? "Edit asset class" : "Add asset class"} subtitle="Create flexible categories for your investments." onClose={() => setModal(null)} error={error}>
        <form className="form-body" onSubmit={(event) => void saveAssetClass(event)}><label>Asset class name<input name="name" required minLength={1} maxLength={120} defaultValue={modal.assetClass?.name ?? ""} placeholder="e.g. Mutual funds" autoFocus /></label><label>Description <span className="optional-label">Optional</span><textarea name="description" rows={3} defaultValue={modal.assetClass?.description ?? ""} placeholder="Add a note about this asset class" /></label><FormActions saving={saving} onCancel={() => setModal(null)} submitLabel={modal.assetClass ? "Save changes" : "Add asset class"} /></form>
      </Modal>}

      {modal?.kind === "account" && <Modal title={modal.account ? "Edit account" : "Add account"} subtitle="Accounts hold transactions and dated valuations." onClose={() => setModal(null)} error={error}>
        <form className="form-body" onSubmit={(event) => void saveAccount(event)}><label>Account name<input name="name" required minLength={1} maxLength={160} defaultValue={modal.account?.name ?? ""} placeholder="e.g. Long-term portfolio" autoFocus /></label><label>Asset class<select name="assetClassId" required defaultValue={modal.account?.assetClassId ?? workspace.assetClasses[0]?.id ?? ""}><option value="" disabled>Select an asset class</option>{workspace.assetClasses.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select>{workspace.assetClasses.length === 0 && <small className="field-help">Add an asset class first.</small>}</label><label>Currency<select value="INR" disabled><option value="INR">INR — Indian rupee</option></select><small className="field-help">The initial portfolio view uses INR totals.</small></label><label>Notes <span className="optional-label">Optional</span><textarea name="notes" rows={2} defaultValue={modal.account?.notes ?? ""} placeholder="Broker, goal, or other details" /></label><FormActions saving={saving} onCancel={() => setModal(null)} submitLabel={modal.account ? "Save changes" : "Add account"} disabled={!workspace.assetClasses.length} /></form>
      </Modal>}

      {modal?.kind === "entry" && <Modal title={modal.transaction ? "Edit transaction" : modal.valuation ? "Edit valuation" : "Add entry"} subtitle="Record a cash flow or the current account value." onClose={() => setModal(null)} error={error}>
        {!modal.transaction && !modal.valuation && <div className="form-tabs"><button type="button" className={modal.mode === "transaction" ? "selected" : ""} onClick={() => setModal({ ...modal, mode: "transaction" })}>Investment / withdrawal</button><button type="button" className={modal.mode === "valuation" ? "selected" : ""} onClick={() => setModal({ ...modal, mode: "valuation" })}>Account valuation</button></div>}
        <form className="form-body" onSubmit={(event) => void saveEntry(event)}>
          <label>Account<select name="accountId" required defaultValue={modal.accountId ?? modal.transaction?.accountId ?? modal.valuation?.accountId ?? workspace.accounts[0]?.account.id ?? ""}><option value="" disabled>Select an account</option>{workspace.assetClasses.map((assetClass) => {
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
        <div className="history-summary"><div><small>Total value</small><strong>{moneyText(historyRow.metrics.totalValue)}</strong></div><div><small>Total invested</small><strong>{moneyText(historyRow.metrics.totalInvested)}</strong></div><div><small>Gain</small><strong>{moneyText(historyRow.metrics.totalGain)} <em>{percentText(historyRow.metrics.totalGainPercent)}</em></strong></div><div><small>XIRR</small><strong>{percentText(historyRow.metrics.xirr)}</strong></div></div>
        <div className="snapshot-section"><div className="snapshot-title">Performance by valuation date</div>{historyRow.snapshots.length ? <div className="snapshot-table-wrap"><table className="snapshot-table"><thead><tr><th>DATE</th><th>VALUE</th><th>INVESTED</th><th>GAIN</th><th>CHANGE IN GAIN</th><th>XIRR</th></tr></thead><tbody>{[...historyRow.snapshots].reverse().map((snapshot) => <tr key={snapshot.valuationDate}><td>{dateText(snapshot.valuationDate)}</td><td>{moneyText(snapshot.totalValue)}</td><td>{moneyText(snapshot.totalInvested)}</td><td><strong>{moneyText(snapshot.totalGain)}</strong><small>{percentText(snapshot.totalGainPercent)}</small></td><td><strong>{moneyText(snapshot.changeInGain)}</strong><small>{percentText(snapshot.changeInGainPercent)}</small></td><td>{percentText(snapshot.xirr)}</td></tr>)}</tbody></table></div> : <div className="empty-inline">Add a valuation to start tracking performance over time.</div>}</div>
        <div className="history-actions"><button className="secondary-button" onClick={() => setModal({ kind: "entry", mode: "transaction", accountId: historyRow.account.id })}>＋ Transaction</button><button className="secondary-button" onClick={() => setModal({ kind: "entry", mode: "valuation", accountId: historyRow.account.id })}>＋ Valuation</button></div>
        <div className="history-list">{[
          ...historyRow.transactions.map((item) => ({ id: item.id, date: item.date, kind: item.type === "invest" ? "Investment" : "Withdrawal", amount: item.amount, note: item.comments, record: item })),
          ...historyRow.valuations.map((item) => ({ id: item.id, date: item.date, kind: "Valuation", amount: item.totalValue, note: item.comments, record: item })),
        ].sort((a, b) => b.date.localeCompare(a.date)).map((item) => <div className="history-item" key={`${item.kind}-${item.id}`}><div className={`history-symbol ${item.kind.toLowerCase()}`}>{item.kind === "Valuation" ? "◉" : item.kind === "Investment" ? "↗" : "↙"}</div><div className="history-main"><strong>{item.kind}</strong><small>{dateText(item.date)}{item.note ? ` · ${item.note}` : ""}</small></div><strong className="history-amount">{moneyText(item.amount)}</strong><button className="edit-record" onClick={() => setModal(item.kind === "Valuation" ? { kind: "entry", mode: "valuation", accountId: historyRow.account.id, valuation: item.record as Valuation } : { kind: "entry", mode: "transaction", accountId: historyRow.account.id, transaction: item.record as Transaction })}>Edit</button><button className="delete-record" aria-label={`Delete ${item.kind.toLowerCase()}`} onClick={() => item.kind === "Valuation" ? void deleteValuation(item.record as Valuation, historyRow.account.id) : void deleteTransaction(item.record as Transaction, historyRow.account.id)}>Delete</button></div>)}
          {!historyRow.transactions.length && !historyRow.valuations.length && <div className="empty-inline">No entries recorded for this account yet.</div>}
        </div>
      </Modal>}
    </main>
  );
}

function FormActions({ saving, onCancel, submitLabel, disabled = false }: { saving: boolean; onCancel: () => void; submitLabel: string; disabled?: boolean }) {
  return <div className="form-actions"><button className="cancel-button" type="button" onClick={onCancel}>Cancel</button><button className="primary-button" type="submit" disabled={saving || disabled}>{saving ? "Saving…" : submitLabel}</button></div>;
}
