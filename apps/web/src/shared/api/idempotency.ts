const STORAGE_KEY = 'fena.pending-mutations.v1';

interface StoredOperation {
  fingerprint: string;
  key: string;
}

function fingerprint(value: unknown): string {
  const input = JSON.stringify(value);
  let hash = 2166136261;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16);
}

function readOperations(): Record<string, StoredOperation> {
  try {
    const value: unknown = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? '{}');
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      return {};
    }
    return value as Record<string, StoredOperation>;
  } catch {
    return {};
  }
}

export function getOperationKey(operation: string, payload: unknown): string {
  const current = readOperations();
  const nextFingerprint = fingerprint(payload);
  const existing = current[operation];
  if (existing?.fingerprint === nextFingerprint) return existing.key;

  const key = crypto.randomUUID();
  current[operation] = { fingerprint: nextFingerprint, key };
  sessionStorage.setItem(STORAGE_KEY, JSON.stringify(current));
  return key;
}

export function resolveOperationKey(operation: string): void {
  const current = readOperations();
  delete current[operation];
  if (Object.keys(current).length === 0) {
    sessionStorage.removeItem(STORAGE_KEY);
  } else {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(current));
  }
}

export function shouldRetainOperationKey(error: unknown): boolean {
  return !(error instanceof Error && 'status' in error &&
    typeof error.status === 'number' && error.status > 0 && error.status < 500);
}
