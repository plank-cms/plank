import type { ContentType, Entry } from '../entryTypes.ts'

export function stableValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableValue)
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => [k, stableValue(v)]),
    )
  }
  return value
}

export function stableStringify(value: unknown): string {
  return JSON.stringify(stableValue(value))
}

function normalizePublishedField(value: unknown, type: string): unknown {
  if (type === 'datetime' && typeof value === 'string' && value) {
    const date = new Date(/(?:Z|[+-]\d{2}:\d{2})$/.test(value) ? value : `${value}Z`)
    if (!Number.isNaN(date.getTime())) return date.toISOString()
  }
  return value ?? null
}

export function hasUnpublishedChanges(entry: Entry, fields: ContentType['fields']): boolean {
  const snapshot = entry.published_data
  if (entry.status !== 'published' || !snapshot) return false

  if (stableStringify(entry.localized ?? {}) !== stableStringify(snapshot.localized ?? {})) {
    return true
  }

  return fields.some(({ name, type, relationType }) => {
    if (type === 'separator') return false
    if (
      type === 'relation' &&
      (relationType === 'many-to-many' || relationType === 'one-to-many')
    ) {
      return false
    }

    return (
      stableStringify(normalizePublishedField(entry[name], type)) !==
      stableStringify(normalizePublishedField(snapshot[name], type))
    )
  })
}

export function parseDuplicatedFieldName(errorMessage: string): string | null {
  const match = errorMessage.match(/Field "([^"]+)" already exists\.?/)
  if (!match) return null
  return match[1] ?? null
}
