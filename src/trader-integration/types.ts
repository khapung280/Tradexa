export const PIPELINE_STAGES = ["scanner", "entry", "exit", "timemachine", "budget", "risk"] as const;
export type PipelineStageName = (typeof PIPELINE_STAGES)[number];

export type StageStatus = "pending" | "passed" | "failed" | "skipped" | "blocked";

export type StageRecord = {
  readonly name: PipelineStageName;
  readonly status: StageStatus;
  readonly inputFile: string | null;
  readonly inputModule: string | null;
  readonly outputFile: string | null;
  readonly outputModule: string | null;
  readonly symbol: string | null;
  readonly date: string | null;
  readonly dataTimestamp: string | null;
  readonly freshness: string | null;
  readonly fingerprint: string | null;
  readonly reason: string | null;
};

export type CandidateRecord = {
  readonly symbol: string;
  readonly date: string | null;
  readonly status: "passed" | "failed" | "blocked";
  readonly stoppedAt: PipelineStageName | null;
  readonly reason: string | null;
  readonly planFingerprint: string | null;
  readonly orderFingerprint: string | null;
  readonly stages: readonly StageRecord[];
};

export type IntegrationDocument = {
  readonly created_by: "trader-integration";
  readonly checked_at: string;
  readonly now_new_york: string;
  readonly date: string;
  readonly workDir: string;
  readonly status: "passed" | "failed" | "blocked" | "incomplete";
  readonly reason: string | null;
  readonly candidates: readonly CandidateRecord[];
  readonly ordersEnabled: false;
  readonly executionAvailable: false;
  readonly liveTrading: false;
  readonly orderAuthorized: false;
  readonly note: string;
};

export const DEFAULT_WORK_DIR = "trader";
export const DEFAULT_INTEGRATION_PATH = "trader/integration.json";
export const INTEGRATION_NOTE = "Integration check only. A Risk PASS is not a recommendation or order authorization. Nothing was placed.";
