export type LogLevel = "debug" | "info" | "warn" | "error"

export type LogEntry = {
  level: LogLevel
  message: string
  correlationId: string
  timestamp: string
  source?: string
  meta?: Record<string, unknown>
}

const SENSITIVE_KEY = /key|token|secret|password|authorization|cookie/i
const USAGE_KEY = /^(input|output|total|cache|noCache|cacheRead|cacheWrite)Tokens?$/i

function isSensitive(key: string): boolean {
  return SENSITIVE_KEY.test(key) && !USAGE_KEY.test(key)
}

export function createCorrelationId(): string {
  return crypto.randomUUID()
}

function redact(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(redact)
  }

  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [
        key,
        isSensitive(key) ? "[redacted]" : redact(entry),
      ]),
    )
  }

  return value
}

export function log(entry: Omit<LogEntry, "timestamp" | "correlationId"> & {
  correlationId?: string
}): LogEntry {
  const record: LogEntry = {
    level: entry.level,
    message: entry.message,
    correlationId: entry.correlationId ?? createCorrelationId(),
    timestamp: new Date().toISOString(),
    source: entry.source,
    meta: entry.meta ? (redact(entry.meta) as Record<string, unknown>) : undefined,
  }

  const line = JSON.stringify(record)
  if (record.level === "error") {
    console.error(line)
  } else if (record.level === "warn") {
    console.warn(line)
  } else {
    console.info(line)
  }

  return record
}

export function logError(
  error: unknown,
  context: { correlationId?: string; source?: string; meta?: Record<string, unknown> } = {},
): LogEntry {
  const message = error instanceof Error ? error.message : "Unknown error"
  const stack = error instanceof Error ? error.stack : undefined

  return log({
    level: "error",
    message,
    correlationId: context.correlationId,
    source: context.source,
    meta: {
      ...context.meta,
      stack,
    },
  })
}
