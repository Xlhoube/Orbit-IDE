import { useMemo, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  FileCode2,
  FilePlus2,
  Folder,
  FolderOpen,
  FolderUp,
  Search,
  Trash2,
} from "lucide-react";

interface FileExplorerProps {
  files: Record<string, string>;
  activeFile: string | null;
  modifiedFiles: Set<string>;
  onSelectFile: (path: string) => void;
  onCreateFile: (path: string) => void;
  onDeleteFile: (path: string) => void;
  onOpenLocalFolder: () => void;
  localFolderName: string | null;
}

interface TreeNode {
  name: string;
  path: string;
  isDir: boolean;
  children: TreeNode[];
}

function buildTree(paths: string[]): TreeNode[] {
  const root: TreeNode[] = [];

  for (const fullPath of paths.sort()) {
    const parts = fullPath.split("/");
    let currentLevel = root;

    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      const isLast = i === parts.length - 1;
      const nodePath = parts.slice(0, i + 1).join("/");
      let existing = currentLevel.find(
        (n) => n.name === part && n.isDir === !isLast
      );

      if (!existing) {
        existing = {
          name: part,
          path: nodePath,
          isDir: !isLast,
          children: [],
        };
        currentLevel.push(existing);
      }
      currentLevel = existing.children;
    }
  }

  const sortNodes = (nodes: TreeNode[]): TreeNode[] =>
    nodes
      .sort((a, b) => {
        if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
        return a.name.localeCompare(b.name);
      })
      .map((n) => ({ ...n, children: sortNodes(n.children) }));

  return sortNodes(root);
}

export function FileExplorer({
  files,
  activeFile,
  modifiedFiles,
  onSelectFile,
  onCreateFile,
  onDeleteFile,
  onOpenLocalFolder,
  localFolderName,
}: FileExplorerProps) {
  const [filter, setFilter] = useState("");
  const [creating, setCreating] = useState(false);
  const [newFileName, setNewFileName] = useState("");
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [collapsedDirs, setCollapsedDirs] = useState<Set<string>>(new Set());

  const filteredPaths = useMemo(() => {
    const q = filter.trim().toLowerCase();
    const keys = Object.keys(files);
    if (!q) return keys;
    return keys.filter((k) => k.toLowerCase().includes(q));
  }, [files, filter]);

  const tree = useMemo(() => buildTree(filteredPaths), [filteredPaths]);

  function toggleDir(dirPath: string) {
    setCollapsedDirs((prev) => {
      const next = new Set(prev);
      if (next.has(dirPath)) next.delete(dirPath);
      else next.add(dirPath);
      return next;
    });
  }

  function handleCreateSubmit(e: React.FormEvent) {
    e.preventDefault();
    const clean = newFileName.trim().replace(/^\/+/, "");
    if (!clean) return;
    onCreateFile(clean);
    setNewFileName("");
    setCreating(false);
  }

  function renderNode(node: TreeNode, depth: number) {
    const paddingLeft = 10 + depth * 14;

    if (node.isDir) {
      const isCollapsed = collapsedDirs.has(node.path) && !filter.trim();
      return (
        <div key={`dir:${node.path}`}>
          <button
            type="button"
            onClick={() => toggleDir(node.path)}
            style={{ paddingLeft }}
            className="w-full flex items-center gap-1.5 pr-2 py-1.5 text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-200/60 dark:hover:bg-slate-800/60 transition-colors text-left"
          >
            {isCollapsed ? (
              <ChevronRight className="w-3.5 h-3.5 shrink-0 text-slate-400" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5 shrink-0 text-slate-400" />
            )}
            {isCollapsed ? (
              <Folder className="w-3.5 h-3.5 shrink-0 text-slate-400" />
            ) : (
              <FolderOpen className="w-3.5 h-3.5 shrink-0 text-blue-500 dark:text-blue-400" />
            )}
            <span className="truncate font-medium">{node.name}</span>
          </button>
          {!isCollapsed && node.children.map((child) => renderNode(child, depth + 1))}
        </div>
      );
    }

    const isActive = activeFile === node.path;
    const isModified = modifiedFiles.has(node.path);

    return (
      <div
        key={`file:${node.path}`}
        className={`group flex items-center justify-between pr-2 transition-colors ${
          isActive
            ? "bg-blue-500/12 text-blue-700 dark:bg-blue-500/15 dark:text-blue-300"
            : "text-slate-700 dark:text-slate-300 hover:bg-slate-200/60 dark:hover:bg-slate-800/50"
        }`}
      >
        <button
          type="button"
          onClick={() => onSelectFile(node.path)}
          style={{ paddingLeft: paddingLeft + 16 }}
          className="flex-1 min-w-0 flex items-center gap-1.5 py-1.5 text-xs text-left"
        >
          <FileCode2
            className={`w-3.5 h-3.5 shrink-0 ${
              isActive ? "text-blue-500 dark:text-blue-400" : "text-slate-400"
            }`}
          />
          <span className="truncate font-mono text-[12px]">{node.name}</span>
          {isModified && (
            <span className="text-[10px] font-mono text-amber-600 dark:text-amber-400 shrink-0">
              M
            </span>
          )}
        </button>

        {confirmDelete === node.path ? (
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => {
                onDeleteFile(node.path);
                setConfirmDelete(null);
              }}
              className="text-[11px] font-medium text-red-600 dark:text-red-400 hover:underline px-1"
            >
              Excluir
            </button>
            <button
              type="button"
              onClick={() => setConfirmDelete(null)}
              className="text-[11px] text-slate-500 hover:underline px-1"
            >
              Não
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setConfirmDelete(node.path)}
            aria-label={`Excluir ${node.path}`}
            className="opacity-0 group-hover:opacity-100 p-1 text-slate-400 hover:text-red-500 transition-opacity"
          >
            <Trash2 className="w-3 h-3" />
          </button>
        )}
      </div>
    );
  }

  return (
    <aside className="flex flex-col h-full bg-slate-100/70 dark:bg-[#0F141F] border-r border-slate-200 dark:border-slate-800/90 select-none">
      <div className="flex items-center justify-between px-3 py-2.5 border-b border-slate-200 dark:border-slate-800/90">
        <span className="text-xs font-semibold text-slate-800 dark:text-slate-200 truncate">
          {localFolderName ? localFolderName : "Explorador"}
        </span>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={onOpenLocalFolder}
            title="Abrir pasta local do computador"
            className="p-1.5 rounded hover:bg-slate-200 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-400 transition-colors"
          >
            <FolderUp className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setCreating((v) => !v)}
            title="Novo arquivo"
            className="p-1.5 rounded hover:bg-slate-200 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-400 transition-colors"
          >
            <FilePlus2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <div className="px-2.5 py-2 border-b border-slate-200/70 dark:border-slate-800/70">
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Filtrar arquivos..."
            className="w-full pl-8 pr-2.5 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md text-slate-800 dark:text-slate-200 placeholder:text-slate-400 focus:outline-none focus:border-blue-500"
          />
        </div>

        {creating && (
          <form onSubmit={handleCreateSubmit} className="mt-2 flex gap-1.5">
            <input
              type="text"
              autoFocus
              value={newFileName}
              onChange={(e) => setNewFileName(e.target.value)}
              placeholder="ex: src/utils.ts"
              className="flex-1 min-w-0 px-2 py-1 text-xs font-mono bg-white dark:bg-slate-900 border border-blue-500 rounded text-slate-900 dark:text-slate-100 focus:outline-none"
            />
            <button
              type="submit"
              className="px-2 py-1 text-xs font-medium bg-blue-600 text-white rounded hover:bg-blue-500 shrink-0"
            >
              Criar
            </button>
          </form>
        )}
      </div>

      <div className="flex-1 overflow-y-auto py-1">
        {tree.length === 0 ? (
          <div className="px-3 py-6 text-center text-xs text-slate-500">
            Nenhum arquivo encontrado.
          </div>
        ) : (
          tree.map((node) => renderNode(node, 0))
        )}
      </div>

      <div className="px-3 py-2 border-t border-slate-200 dark:border-slate-800/90 text-[11px] text-slate-500 dark:text-slate-400 flex items-center justify-between tabular-nums">
        <span>{Object.keys(files).length} arquivos</span>
        <span>{modifiedFiles.size > 0 ? `${modifiedFiles.size} pendentes` : "Sincronizado"}</span>
      </div>
    </aside>
  );
}
