import { createContext, useContext, useEffect, useMemo, useRef, useSyncExternalStore, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { AlertCircle, RefreshCw } from 'lucide-react';
import type {
  ActionSpec,
  WriteController,
  WriteScope,
  WriteSpec,
} from '../utils/writes';
import { ToastBanner } from './StateViews';

const WriteContext = createContext<WriteController | null>(null);

export function WriteProvider({ controller, children }: { controller: WriteController; children: ReactNode }) {
  return <WriteContext.Provider value={controller}>{children}</WriteContext.Provider>;
}

export function useWrites() {
  const controller = useContext(WriteContext);
  const { pathname } = useLocation();
  if (!controller) throw new Error('useWrites must be used inside WriteProvider.');

  // A new scope is created after unmount or navigation, invalidating old retries.
  const owner = useRef<{ scope: WriteScope; pathname: string } | null>(null);
  if (owner.current === null) {
    owner.current = { scope: { active: true }, pathname };
  }

  useEffect(() => {
    const current = owner.current;
    if (!current) return;
    if (!current.scope.active || current.pathname !== pathname) {
      current.scope.active = false;
      controller.clearScope(current.scope);
      current.scope = { active: true };
      current.pathname = pathname;
    }
    const scope = current.scope;
    return () => {
      scope.active = false;
      controller.clearScope(scope);
    };
  }, [controller, pathname]);

  return useMemo(
    () => ({
      write<T extends object>(spec: WriteSpec<T>) {
        return controller.write(owner.current!.scope, spec);
      },
      action<T>(spec: ActionSpec<T>) {
        return controller.action(owner.current!.scope, spec);
      },
    }),
    [controller]
  );
}

export function WriteNotifications({
  controller,
  toast,
  onDismissToast,
}: {
  controller: WriteController;
  toast: { kind: 'success' | 'error'; text: string } | null;
  onDismissToast: () => void;
}) {
  const failures = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
  const visible = failures.filter((f) => f.scope.active);

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-[60] px-4 pb-[calc(16px+env(safe-area-inset-bottom))]">
      <div className="mx-auto flex max-h-[60vh] w-full max-w-md flex-col gap-2 overflow-y-auto">
        {visible.map((failure) => (
          <div
            key={failure.id}
            role="alert"
            data-testid="write-error"
            aria-busy={failure.retrying}
            className="pointer-events-auto rounded-2xl border border-[#B91C1C]/30 bg-white p-4 text-[#14162B] shadow-xl"
          >
            <div className="flex items-start gap-2">
              <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-[#B91C1C]" aria-hidden="true" />
              <div className="min-w-0 flex-1 break-words">
                <p className="text-sm font-bold">{failure.title}</p>
                <p className="mt-1 text-sm text-[#525870]">Your event data is safe. {failure.message}</p>
              </div>
            </div>
            <div className="mt-3 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => controller.dismiss(failure.id)}
                disabled={failure.retrying}
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl px-4 text-sm font-semibold text-[#525870] hover:bg-[#FAF8F5] disabled:opacity-60"
              >
                Dismiss
              </button>
              <button
                type="button"
                onClick={() => void failure.retry()}
                disabled={failure.retrying}
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-2 rounded-xl bg-[#14162B] px-4 text-sm font-semibold text-white hover:bg-[#222645] disabled:opacity-60"
              >
                <RefreshCw className="h-4 w-4" aria-hidden="true" />
                {failure.retrying ? 'Retrying...' : 'Retry'}
              </button>
            </div>
          </div>
        ))}
        {toast && <ToastBanner toast={toast} onDismiss={onDismissToast} />}
      </div>
    </div>
  );
}
