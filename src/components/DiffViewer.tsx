import { useMemo } from "react";
import { Check, X } from "lucide-react";
import type { ProposedChange } from "@/src/types/ide";

interface DiffLine {
  type: "context" | "add" | "remove";
  oldLine: number | null;
  newLine: number | null;
  text: string;
}

function computeLineDiff(beforeText: string, afterText: string): DiffLine[] {
  const a = beforeText ? beforeText.split("\n") : [];
  const b = afterText ? afterText.split("\n") : [];

  // Guard for very large files: simple prefix/suffix + fallback
  if (a.length * b.length > 250000) {
    const out: DiffLine[] = [];
    a.forEach((line, idx) =>
      out.push({ type: "remove", oldLine: idx + 1, newLine: null, text: line })
    );
    b.forEach((line, idx) =>
      out.push({ type: "add", oldLine: null, newLine: idx + 1, text: line })
    );
    return out;
  }

  const m = a.length;
  const n = b.length;
  const dp: Uint16Array[] = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));

  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (a[i] === b[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
      }
    }
  }

  const result: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      result.push({ type: "context", oldLine: i + 1, newLine: j + 1, text: a[i] });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      result.push({ type: "remove", oldLine: i + 1, newLine: null, text: a[i] });
      i++;
    } else {
      result.push({ type: "add", oldLine: null, newLine: j + 1, text: b[j] });
      j++;
    }
  }
  while (i < m) {
    result.push({ type: "remove", oldLine: i + 1, newLine: null, text: a[i] });
    i++;
  }
  while (j < n) {
    result.push({ type: "add", oldLine: null, newLine: j + 1, text: b[j] });
    j++;
  }

  return result;
}

interface DiffViewerProps {
  change: ProposedChange;
  onAccept?: () => void;
  onReject?: () => void;
}

export function DiffViewer({ change, onAccept, onReject }: DiffViewerProps) {
  const diffLines = useMemo(
    () => computeLineDiff(change.before ?? "", change.after ?? ""),
    [change.before, change.after]
  );

  const stats = useMemo(() => {
    let added = 0;
    let removed = 0;
    for (const d of diffLines) {
      if (d.type === "add") added++;
      if (d.type === "remove") removed++;
    }
    return { added, removed };
  }, [diffLines]);

  const actionLabel =
    change.action === "create"
      ? "Novo arquivo"
      : change.action === "delete"
      ? "Arquivo excluído"
      : "Modificado";

  return (
    <div className="flex flex-col h-full bg-white dark:bg-[#0B0F17]">
      <div className="flex items-center justify-between gap-4 px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#111622]">
        <div className="flex items-center gap-2.5 min-w-0 text-xs">
          <span className="font-mono font-semibold text-slate-900 dark:text-slate-100 truncate">
            {change.path}
          </span>
          <span className="text-slate-400" aria-hidden="true">
            ·
          </span>
          <span className="text-slate-600 dark:text-slate-400 whitespace-nowrap">
            {actionLabel}
          </span>
          <span className="text-slate-400" aria-hidden="true">
            ·
          </span>
          <span className="font-mono tabular-nums text-emerald-600 dark:text-emerald-400 whitespace-nowrap">
            +{stats.added}
          </span>
          <span className="font-mono tabular-nums text-red-600 dark:text-red-400 whitespace-nowrap">
            -{stats.removed}
          </span>
        </div>

        {(onAccept || onReject) && (
          <div className="flex items-center gap-2 shrink-0">
            {onReject && (
              <button
                type="button"
                onClick={onReject}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
              >
                <X className="w-3.5 h-3.5" />
                Rejeitar
              </button>
            )}
            {onAccept && (
              <button
                type="button"
                onClick={onAccept}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded bg-blue-600 hover:bg-blue-500 text-white transition-colors whitespace-nowrap"
              >
                <Check className="w-3.5 h-3.5" />
                Aceitar alteração
              </button>
            )}
          </div>
        )}
      </div>

      <div className="flex-1 overflow-auto font-mono text-[12.5px] leading-[1.6] tabular-nums">
        {diffLines.map((line, idx) => {
          const rowBg =
            line.type === "add"
              ? "bg-emerald-500/10 text-emerald-900 dark:text-emerald-200"
              : line.type === "remove"
              ? "bg-red-500/10 text-red-900 dark:text-red-200"
              : "text-slate-700 dark:text-slate-300";

          const marker =
            line.type === "add" ? "+" : line.type === "remove" ? "-" : " ";

          return (
            <div key={idx} className={`flex ${rowBg}`}>
              <span className="w-10 shrink-0 px-2 text-right select-none text-slate-400 dark:text-slate-600 border-r border-slate-200/70 dark:border-slate-800/70">
                {line.oldLine ?? ""}
              </span>
              <span className="w-10 shrink-0 px-2 text-right select-none text-slate-400 dark:text-slate-600 border-r border-slate-200/70 dark:border-slate-800/70">
                {line.newLine ?? ""}
              </span>
              <span className="w-6 shrink-0 text-center select-none font-semibold opacity-75">
                {marker}
              </span>
              <pre className="flex-1 pr-4 whitespace-pre">{line.text || " "}</pre>
            </div>
          );
        })}
      </div>
    </div>
  );
}
