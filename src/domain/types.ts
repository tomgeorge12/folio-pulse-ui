export type Id = string;

export interface AssetClass {
  id: Id;
  name: string;
  description?: string;
  archivedAt?: string;
}

export interface Account {
  id: Id;
  assetClassId: Id;
  name: string;
  currency: string;
  notes?: string;
  archivedAt?: string;
}

export type TransactionType = "invest" | "withdrawal";

export interface Transaction {
  id: Id;
  accountId: Id;
  date: string;
  type: TransactionType;
  /** Entered as a positive amount; transaction type determines its meaning. */
  amount: number;
  comments?: string;
}

export interface Valuation {
  id: Id;
  accountId: Id;
  date: string;
  totalValue: number;
  comments?: string;
}

export interface AccountMetrics {
  totalInvested: number;
  totalValue: number | null;
  totalGain: number | null;
  totalGainPercent: number | null;
  changeInGain: number | null;
  changeInGainPercent: number | null;
  xirr: number | null;
  valuationDate: string | null;
}

export interface AccountSnapshot {
  valuationDate: string;
  totalInvested: number;
  totalValue: number;
  totalGain: number;
  totalGainPercent: number | null;
  changeInGain: number | null;
  changeInGainPercent: number | null;
  xirr: number | null;
}
