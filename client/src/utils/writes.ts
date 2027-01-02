import { ApiError, apiWriteJson } from './api';

export type RequestResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: Error };

type FieldKind = 'object' | 'array' | 'string' | 'number' | 'boolean';

type KindOf<V> = [V] extends [readonly unknown[]]
  ? 'array'
  : [V] extends [string]
    ? 'string'
    : [V] extends [number]
      ? 'number'
      : [V] extends [boolean]
        ? 'boolean'
        : 'object';

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function matches(value: unknown, kind: FieldKind): boolean {
  switch (kind) {
    case 'array':
      return Array.isArray(value);
    case 'object':
      return isRecord(value);
    default:
      return typeof value === kind;
  }
}

export interface WriteRequest<T extends object> {
  path: string;
  body?: unknown;
  prepareBody?: () => Promise<unknown>;
  idempotencyKey?: string;
  expect: { [K in keyof T]?: KindOf<NonNullable<T[K]>> };
  validate?: (data: Record<string, unknown>) => boolean;
}

function toError(error: unknown): Error {
  return error instanceof Error ? error : new Error('The request could not be completed.');
}

/** Send one write and verify that the server returned the fields the UI needs. Never rejects. */
export async function requestWrite<T extends object>(request: WriteRequest<T>): Promise<RequestResult<T>> {
  try {
    const body = request.prepareBody ? await request.prepareBody() : request.body;
    const data = await apiWriteJson(request.path, body, request.idempotencyKey);
    if (!isRecord(data)) {
      throw new ApiError('The server returned an unexpected response.', 502, 'INVALID_RESPONSE');
    }
    const expected: Record<string, FieldKind | undefined> = request.expect;
    for (const [field, kind] of Object.entries(expected)) {
      if (kind && !matches(data[field], kind)) {
        throw new ApiError('The server returned an unexpected response.', 502, 'INVALID_RESPONSE');
      }
    }
    const room = data.room;
    if ('room' in request.expect && (!isRecord(room) || typeof room.code !== 'string')) {
      throw new ApiError('The server returned an unexpected response.', 502, 'INVALID_RESPONSE');
    }
    if (request.validate && !request.validate(data)) {
      throw new ApiError('The server returned an unexpected response.', 502, 'INVALID_RESPONSE');
    }
    return { ok: true, data: data as T };
  } catch (error) {
    return { ok: false, error: toError(error) };
  }
}

export interface WriteScope {
  active: boolean;
}

export type ToastKind = 'success' | 'error';
export type Notify = (kind: ToastKind, text: string) => void;

interface OperationCallbacks<T> {
  /** Identifies one logical control. A newer attempt replaces an older failed attempt. */
  key: string;
  failure: string;
  success: string | ((data: T) => string);
  onSuccess: (data: T) => void;
  onFailure?: (error: Error) => void;
  onRetryStart?: () => void;
  /** Let the caller display the error, for actions such as checkout that must recheck conditions. */
  inline?: boolean;
  /** Stable identifier for deduplicating writes whose body is prepared asynchronously. */
  dedupeKey?: string;
}

export type WriteSpec<T extends object> = WriteRequest<T> & OperationCallbacks<T>;
export type ActionSpec<T> = OperationCallbacks<T> & { execute: () => Promise<T> };

export interface WriteFailure {
  id: number;
  key: string;
  scope: WriteScope;
  title: string;
  message: string;
  retrying: boolean;
  retry: () => Promise<void>;
}

type Pending = {
  id: number;
  promise: Promise<unknown>;
  signature: string | null;
};

const MAX_FAILURES = 5;

export function writeErrorMessage(error: Error): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof TypeError) return 'Check your connection and try again.';
  return error.message || 'Please try again.';
}

export class WriteController {
  private failures: readonly WriteFailure[] = [];
  private listeners = new Set<() => void>();
  private pending = new WeakMap<WriteScope, Map<string, Pending>>();
  private sequence = 0;
  private generation = 0;

  constructor(private notify: Notify) {}

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): readonly WriteFailure[] => this.failures;

  private publish(failures: readonly WriteFailure[]) {
    this.failures = failures;
    for (const listener of this.listeners) listener();
  }

  dismiss = (id: number) => {
    this.publish(this.failures.filter((f) => f.id !== id || f.retrying));
  };

  clearScope(scope: WriteScope) {
    this.pending.delete(scope);
    if (this.failures.some((f) => f.scope === scope)) {
      this.publish(this.failures.filter((f) => f.scope !== scope));
    }
  }

  reset() {
    this.generation += 1;
    this.pending = new WeakMap();
    this.publish([]);
  }

  write<T extends object>(scope: WriteScope, spec: WriteSpec<T>): Promise<RequestResult<T>> {
    let signature: string | null = spec.dedupeKey ? spec.path + ':' + spec.dedupeKey : null;
    if (!spec.prepareBody) {
      try {
        signature = spec.path + ':' + (JSON.stringify(spec.body) ?? '');
      } catch (error) {
        return this.run(scope, spec, async () => ({ ok: false, error: toError(error) }), null);
      }
    }
    return this.run(scope, spec, () => requestWrite(spec), signature);
  }

  action<T>(scope: WriteScope, spec: ActionSpec<T>): Promise<RequestResult<T>> {
    return this.run(
      scope,
      spec,
      async () => {
        try {
          return { ok: true, data: await spec.execute() };
        } catch (error) {
          return { ok: false, error: toError(error) };
        }
      },
      spec.key
    );
  }

  private run<T>(
    scope: WriteScope,
    spec: OperationCallbacks<T>,
    execute: () => Promise<RequestResult<T>>,
    signature: string | null
  ): Promise<RequestResult<T>> {
    const generation = this.generation;
    const active = () => scope.active && generation === this.generation;
    const cancelled = (): RequestResult<T> => ({
      ok: false,
      error: new Error('This action is no longer active.'),
    });
    if (!active()) return Promise.resolve(cancelled());

    let scoped = this.pending.get(scope);
    if (!scoped) {
      scoped = new Map();
      this.pending.set(scope, scoped);
    }
    const pendingMap = scoped;
    const previous = pendingMap.get(spec.key);
    if (previous && signature !== null && previous.signature === signature) {
      return previous.promise as Promise<RequestResult<T>>;
    }

    const id = ++this.sequence;
    const perform = async (): Promise<RequestResult<T>> => {
      const result = active() ? await execute() : cancelled();
      if (pendingMap.get(spec.key)?.id === id) pendingMap.delete(spec.key);
      if (!active()) return cancelled();

      if (result.ok) {
        if (this.failures.some((f) => f.scope === scope && f.key === spec.key)) {
          this.publish(this.failures.filter((f) => !(f.scope === scope && f.key === spec.key)));
        }
        try {
          spec.onSuccess(result.data);
          const text = typeof spec.success === 'function' ? spec.success(result.data) : spec.success;
          this.notify('success', text);
        } catch (error) {
          this.notify(
            'error',
            'The server saved this change, but the page could not update. Your event data is safe. Reload the page to see it.'
          );
          return { ok: false, error: toError(error) };
        }
        return result;
      }

      if (!spec.inline) {
        const failure: WriteFailure = {
          id,
          key: spec.key,
          scope,
          title: spec.failure,
          message: writeErrorMessage(result.error),
          retrying: false,
          retry: async () => {
            const current = this.failures.find((f) => f.id === id);
            if (!current || current.retrying) return;
            if (!active()) {
              this.publish(this.failures.filter((f) => f.id !== id));
              return;
            }
            this.publish(this.failures.map((f) => (f.id === id ? { ...f, retrying: true } : f)));
            spec.onRetryStart?.();
            await this.run(scope, spec, execute, signature);
          },
        };
        const others = this.failures.filter((f) => !(f.scope === scope && f.key === spec.key));
        this.publish([...others, failure].slice(-MAX_FAILURES));
      }
      try {
        spec.onFailure?.(result.error);
      } catch {
        this.notify('error', spec.failure + '. Your event data is safe.');
      }
      return result;
    };

    const promise = previous ? previous.promise.then(perform, perform) : Promise.resolve().then(perform);
    pendingMap.set(spec.key, { id, promise, signature });
    return promise;
  }
}
