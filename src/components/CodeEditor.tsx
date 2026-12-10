import { useMemo, useRef, useState } from "react";
import { Search, X } from "lucide-react";

interface CodeEditorProps {
  filePath: string;
  content: string;
  onChange: (nextValue: string) => void;
}

export function CodeEditor({ filePath, content, onChange }: CodeEditorProps) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const gutterRef = useRef<HTMLDivElement>(null);
  const [cursorInfo, setCursorInfo] = useState({ line: 1, col: 1 });
  const [showFind, setShowFind] = useState(false);
  const [findQuery, setFindQuery] = useState("");

  const lines = useMemo(() => content.split("\n"), [content]);

  const matchCount = useMemo(() => {
    if (!findQuery) return 0;
    const lower = content.toLowerCase();
    const needle = findQuery.toLowerCase();
    let count = 0;
    let idx = 0;
    while ((idx = lower.indexOf(needle, idx)) !== -1) {
      count++;
      idx += needle.length;
    }
    return count;
  }, [content, findQuery]);

  function syncScroll() {
    if (textareaRef.current && gutterRef.current) {
      gutterRef.current.scrollTop = textareaRef.current.scrollTop;
    }
  }

  function updateCursor() {
    const el = textareaRef.current;
    if (!el) return;
    const before = el.value.slice(0, el.selectionStart);
    const split = before.split("\n");
    setCursorInfo({
      line: split.length,
      col: split[split.length - 1].length + 1,
    });
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "f") {
      e.preventDefault();
      setShowFind(true);
      return;
    }

    if (e.key === "Tab") {
      e.preventDefault();
      const el = e.currentTarget;
      const start = el.selectionStart;
      const end = el.selectionEnd;
      const updated = content.slice(0, start) + "  " + content.slice(end);
      onChange(updated);
      requestAnimationFrame(() => {
        if (textareaRef.current) {
          textareaRef.current.selectionStart = start + 2;
          textareaRef.current.selectionEnd = start + 2;
        }
      });
    }
  }

  function jumpToNextMatch() {
    const el = textareaRef.current;
    if (!el || !findQuery) return;
    const lower = content.toLowerCase();
    const needle = findQuery.toLowerCase();
    const startFrom = el.selectionEnd;
    let idx = lower.indexOf(needle, startFrom);
    if (idx === -1) idx = lower.indexOf(needle, 0);
    if (idx !== -1) {
      el.focus();
      el.setSelectionRange(idx, idx + findQuery.length);
      updateCursor();
    }
  }

  return (
    <div className="relative flex flex-col h-full bg-white dark:bg-[#0B0F17]">
      {showFind && (
        <div className="flex items-center justify-between gap-2 px-3 py-1.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#111622]">
          <div className="flex items-center gap-2 flex-1 min-w-0">
            <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            <input
              type="text"
              autoFocus
              value={findQuery}
              onChange={(e) => setFindQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  jumpToNextMatch();
                } else if (e.key === "Escape") {
                  setShowFind(false);
                }
              }}
              placeholder="Buscar no arquivo..."
              className="flex-1 min-w-0 max-w-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded px-2 py-1 text-xs text-slate-800 dark:text-slate-100 focus:outline-none focus:border-blue-500"
            />
            <span className="text-xs text-slate-500 tabular-nums whitespace-nowrap">
              {findQuery ? `${matchCount} ocorrências` : ""}
            </span>
            <button
              type="button"
              onClick={jumpToNextMatch}
              className="px-2 py-1 text-xs font-medium rounded border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              Próximo
            </button>
          </div>
          <button
            type="button"
            onClick={() => setShowFind(false)}
            aria-label="Fechar busca"
            className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      <div className="relative flex flex-1 min-h-0 overflow-hidden">
        <div
          ref={gutterRef}
          aria-hidden="true"
          className="w-12 shrink-0 py-3 pr-2.5 text-right select-none overflow-hidden bg-slate-50/70 dark:bg-[#0D121C] border-r border-slate-200 dark:border-slate-800/80 font-mono text-[12px] leading-[1.6] text-slate-400 dark:text-slate-600 tabular-nums"
        >
          {lines.map((_, idx) => (
            <div key={idx}>{idx + 1}</div>
          ))}
        </div>

        <textarea
          ref={textareaRef}
          value={content}
          onChange={(e) => {
            onChange(e.target.value);
            updateCursor();
          }}
          onScroll={syncScroll}
          onKeyUp={updateCursor}
          onClick={updateCursor}
          onKeyDown={handleKeyDown}
          spellCheck={false}
          autoCapitalize="off"
          autoComplete="off"
          autoCorrect="off"
          aria-label={`Editor de código para ${filePath}`}
          className="code-font flex-1 w-full h-full resize-none py-3 px-4 bg-transparent text-[13px] leading-[1.6] text-slate-800 dark:text-slate-100 focus:outline-none overflow-auto whitespace-pre"
        />
      </div>

      <div className="flex items-center justify-between px-3 py-1 border-t border-slate-200 dark:border-slate-800/80 bg-slate-50 dark:bg-[#0F141F] text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
        <span className="font-mono truncate">{filePath}</span>
        <div className="flex items-center gap-3 shrink-0">
          <span>
            Ln {cursorInfo.line}, Col {cursorInfo.col}
          </span>
          <span>{lines.length} linhas</span>
          <button
            type="button"
            onClick={() => setShowFind((v) => !v)}
            className="hover:text-slate-800 dark:hover:text-slate-200 transition-colors"
          >
            Buscar (Ctrl+F)
          </button>
        </div>
      </div>
    </div>
  );
}
