/** Municipal evaluation sheets are independent of the harmonized finance dataset. */
export type EvaluationFormat = 'html' | 'xlsx' | 'pdf';
export type AcquisitionStatus = 'ok' | 'partial' | 'failed' | 'unsupported' | 'pending';

export interface EvaluationEvidence {
  sourceUrl: string;
  sourcePageUrl: string;
  format: EvaluationFormat;
  fetchedAt: string;
  sha256: string;
  /** Absent for original files. Text captures are hashed as UTF-8 with page breaks. */
  hashBasis?: 'document-text';
  /** Exact source text, not a generated explanation. */
  rawText: string;
  page: number | null;
  sheet: string | null;
  cell: string | null;
}

export interface EvaluationAmount {
  /** This amount is an explicitly identified component of another record's same-year amount. */
  includedInProjectId?: string;
  kind: 'budget' | 'actual' | 'personnel' | 'fullCost';
  fiscalYear: number | null;
  amountYen: number | null;
  rawValue: string;
  rawUnit: string;
  evidence: EvaluationEvidence;
}

export interface EvaluationIndicator {
  name: string;
  fiscalYear: number | null;
  target: string | null;
  /** Official label, e.g. 毎年度 or 令和10年度. A final target need not refer to the reported year. */
  targetYear?: string;
  actual: string | null;
  unit: string | null;
  evidence: EvaluationEvidence;
}

export interface EvaluationRating {
  kind: 'self' | 'external';
  label: string;
  value: string;
  /** The municipality's original definition; never mapped to a common rank. */
  scale: string | null;
  evidence: EvaluationEvidence;
}

export type AccountKind = 'ordinary' | 'general' | 'special' | 'enterprise';

export interface ProjectAccount {
  /** A separate settlement may establish the account for actual expenditure in one year only. */
  settlementYear?: number;
  kind: AccountKind;
  label: string;
  /** Location in the original sheet or a separately matched official account statement. */
  page: number;
  sourceUrl: string;
}

export interface ProjectEvaluation {
  /** The project was published as an outcome report for the price relief grant. */
  sourceScope?: 'price-relief';
  /** Source distinction between independently costed lines sharing a name and department. */
  amountDetail?: string;
  account?: ProjectAccount;
  /** Keep the source sheet accessible, exclude a whole-account summary from project-level sums. */
  accountSummary?: boolean;
  /** Initial-budget line, separate from an evaluation sheet. Categories are not departments. */
  initialBudget?: { fiscalYear: number; account: string; category: string; item: string };
  id: string;
  municipalityCode: string;
  municipalityName: string;
  projectCode: string | null;
  projectName: string;
  department: string | null;
  /** Official evaluation-cycle year as labeled by the municipality, not inferred from upload time. */
  evaluationYear: number | null;
  /** Fiscal year explicitly assessed, which may differ from publication year. */
  evaluatedFiscalYear: number | null;
  purpose: string | null;
  activities: string | null;
  outcomes: string | null;
  amounts: EvaluationAmount[];
  indicators: EvaluationIndicator[];
  ratings: EvaluationRating[];
  evidence: EvaluationEvidence[];
  extractionStatus: 'extracted' | 'partial';
  warnings: string[];
}

export interface EvaluationSourceStatus {
  id: string;
  municipalityCode: string;
  municipalityName: string;
  sourcePageUrl: string;
  evaluationYear: number | null;
  status: AcquisitionStatus;
  discoveredDocuments: number;
  fetchedDocuments: number;
  extractedProjects: number;
  /** Recorded coverage is bounded, never a claim to cover all municipal projects. */
  scope: string;
  message: string;
  lastAttemptAt: string | null;
  lastSuccessAt: string | null;
  documents: {
    url: string;
    format: EvaluationFormat;
    status: AcquisitionStatus;
    sha256: string | null;
    hashBasis?: 'document-text';
    fetchedAt: string | null;
    projectCount: number;
    message: string;
  }[];
}

export interface EvaluationDataset {
  schemaVersion: 1;
  generatedAt: string;
  sources: EvaluationSourceStatus[];
  projects: ProjectEvaluation[];
}
