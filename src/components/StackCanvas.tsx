import type { StackState } from '../api';

interface StackCanvasProps {
  stack: StackState;
  loading: boolean;
}

const WINDOW_THRESHOLD = 500;
const TOP_WINDOW_SIZE = 200;
const BOTTOM_WINDOW_SIZE = 50;

type DisplayEntry =
  | { kind: 'item'; bottomIndex: number; value: string; isTop: boolean; isMin: boolean }
  | { kind: 'gap'; hiddenCount: number };

export function StackCanvas({ stack, loading }: StackCanvasProps) {
  const { items, min, size } = stack;

  if (loading && size === 0) {
    return (
      <div className="space-y-3 py-4" aria-label="Loading stack">
        {[0, 1, 2].map((idx) => (
          <div
            key={idx}
            className="h-14 w-full rounded-lg border border-slate-200 bg-slate-100/70 animate-pulse"
          />
        ))}
      </div>
    );
  }

  if (size === 0) {
    return (
      <div className="flex min-h-[300px] flex-col items-center justify-center rounded-lg border border-dashed border-slate-300 bg-slate-50/70 px-6 py-12 text-center">
        <svg
          width="64"
          height="52"
          viewBox="0 0 64 52"
          fill="none"
          aria-hidden="true"
          className="mb-4 text-slate-300"
        >
          <path
            d="M8 8V42C8 44.2091 9.79086 46 12 46H52C54.2091 46 56 44.2091 56 42V8"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
          />
          <rect
            x="16"
            y="30"
            width="32"
            height="8"
            rx="2"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeDasharray="3 3"
          />
          <rect
            x="16"
            y="16"
            width="32"
            height="8"
            rx="2"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeDasharray="3 3"
          />
        </svg>
        <p className="text-sm font-semibold text-slate-900">Stack is empty</p>
        <p className="mt-1 max-w-xs text-sm text-slate-500">
          Push a signed 64-bit integer to inspect stack order and minimum tracking.
        </p>
      </div>
    );
  }

  // `items` arrives bottom-first from the API; render top-first visually.
  // For stacks larger than 500 elements, render top 200 and bottom 50 to keep DOM snappy.
  const entries: DisplayEntry[] = [];
  const total = items.length;
  const shouldWindow = total > WINDOW_THRESHOLD;

  const pushEntry = (bottomIndex: number) => {
    const value = items[bottomIndex];
    entries.push({
      kind: 'item',
      bottomIndex,
      value,
      isTop: bottomIndex === total - 1,
      isMin: min !== null && value === min,
    });
  };

  if (!shouldWindow) {
    for (let idx = total - 1; idx >= 0; idx -= 1) {
      pushEntry(idx);
    }
  } else {
    const topStart = total - TOP_WINDOW_SIZE;
    for (let idx = total - 1; idx >= topStart; idx -= 1) {
      pushEntry(idx);
    }
    const hiddenCount = total - TOP_WINDOW_SIZE - BOTTOM_WINDOW_SIZE;
    entries.push({ kind: 'gap', hiddenCount });
    for (let idx = BOTTOM_WINDOW_SIZE - 1; idx >= 0; idx -= 1) {
      pushEntry(idx);
    }
  }

  return (
    <div className="relative">
      <div
        className="max-h-[540px] overflow-y-auto rounded-b-lg border-x border-b border-slate-300 bg-slate-50/50 p-3 pt-4"
        role="list"
        aria-label="Stack elements from top to bottom"
      >
        <div className="flex flex-col gap-2">
          {entries.map((entry) => {
            if (entry.kind === 'gap') {
              return (
                <div
                  key="window-gap"
                  role="listitem"
                  aria-label={`${entry.hiddenCount} hidden items`}
                  className="flex min-h-[44px] items-center justify-center rounded-lg border border-dashed border-slate-300 bg-slate-100/80 px-4 py-2 font-mono text-xs text-slate-600 select-none"
                >
                  ... {entry.hiddenCount} more hidden ...
                </div>
              );
            }

            const { bottomIndex, value, isTop, isMin } = entry;
            const frameClass = isMin
              ? 'border-amber-300 bg-amber-50 text-amber-950'
              : isTop
                ? 'border-indigo-300 bg-indigo-50/70 text-slate-900'
                : 'border-slate-200 bg-white text-slate-900';

            return (
              <div
                key={`${bottomIndex}-${value}`}
                role="listitem"
                className={`flex min-h-[54px] items-center justify-between gap-4 rounded-lg border px-4 py-3 transition-colors duration-150 ${frameClass}`}
              >
                <div className="flex min-w-0 items-baseline gap-3">
                  <span
                    className={`w-10 shrink-0 font-mono text-xs tabular-nums ${
                      isMin ? 'text-amber-700' : 'text-slate-400'
                    }`}
                    title={`Index ${bottomIndex} from bottom`}
                  >
                    #{bottomIndex}
                  </span>
                  <span className="break-all font-mono text-sm font-medium tabular-nums sm:text-[15px]">
                    {value}
                  </span>
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  {isMin && (
                    <span className="rounded bg-amber-200/80 px-2 py-0.5 font-mono text-[11px] font-semibold tracking-wide text-amber-950 whitespace-nowrap">
                      MIN
                    </span>
                  )}
                  {isTop && (
                    <span className="rounded bg-indigo-600 px-2 py-0.5 font-mono text-[11px] font-semibold tracking-wide text-white whitespace-nowrap">
                      TOP
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <div className="mt-2 flex items-center justify-between px-1 text-xs text-slate-500">
        <span>Open top (LIFO)</span>
        <span>
          {shouldWindow
            ? `Showing top ${TOP_WINDOW_SIZE} and bottom ${BOTTOM_WINDOW_SIZE} of ${size}`
            : 'Base index #0'}
        </span>
      </div>
    </div>
  );
}
