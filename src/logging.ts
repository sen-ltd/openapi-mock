/**
 * JSON log line. One object per line, one line per request.
 * stdout so consumers can `| jq` or ship to a collector.
 */
export interface LogEntry {
  ts: string;
  method: string;
  path: string;
  status: number;
  ms: number;
  match?: string;
  errors?: unknown;
}

export function log(entry: LogEntry): void {
  // eslint-disable-next-line no-console
  console.log(JSON.stringify(entry));
}
