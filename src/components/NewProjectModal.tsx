import { useState } from "react";
import { FolderPlus, Trash2, X } from "lucide-react";
import { PROJECT_TEMPLATES } from "@/src/lib/templates";
import type { IdeProject } from "@/src/types/ide";

interface NewProjectModalProps {
  open: boolean;
  onClose: () => void;
  projects: IdeProject[];
  activeProjectId: string;
  onCreateProject: (name: string, templateId: string) => void;
  onSelectProject: (projectId: string) => void;
  onDeleteProject: (projectId: string) => void;
}

export function NewProjectModal({
  open,
  onClose,
  projects,
  activeProjectId,
  onCreateProject,
  onSelectProject,
  onDeleteProject,
}: NewProjectModalProps) {
  const [name, setName] = useState("");
  const [selectedTemplateId, setSelectedTemplateId] = useState(PROJECT_TEMPLATES[0].id);

  if (!open) return null;

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const cleanName = name.trim() || `Projeto ${projects.length + 1}`;
    onCreateProject(cleanName, selectedTemplateId);
    setName("");
    onClose();
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="new-project-title"
    >
      <div className="w-full max-w-xl bg-white dark:bg-[#111622] border border-slate-200 dark:border-slate-800 rounded-xl shadow-2xl overflow-hidden flex flex-col max-h-[88vh]">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <FolderPlus className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            <h2
              id="new-project-title"
              className="text-base font-semibold text-slate-900 dark:text-slate-100"
            >
              Novo Projeto
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="p-1.5 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-5">
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <label
                htmlFor="new-project-name"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Nome do projeto
              </label>
              <input
                id="new-project-name"
                type="text"
                autoFocus
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={`ex: Projeto ${projects.length + 1}`}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-blue-500"
              />
            </div>

            <div className="space-y-2">
              <span className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Modelo inicial
              </span>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {PROJECT_TEMPLATES.map((tpl) => {
                  const isSelected = selectedTemplateId === tpl.id;
                  return (
                    <button
                      key={tpl.id}
                      type="button"
                      onClick={() => setSelectedTemplateId(tpl.id)}
                      className={`p-3 rounded-lg border text-left transition-colors ${
                        isSelected
                          ? "border-blue-500 bg-blue-500/8 dark:bg-blue-500/12"
                          : "border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/50 hover:border-slate-300 dark:hover:border-slate-700"
                      }`}
                    >
                      <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                        {tpl.name}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 leading-snug">
                        {tpl.description}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={onClose}
                className="px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-500 text-white transition-colors"
              >
                Criar projeto
              </button>
            </div>
          </form>

          {projects.length > 0 && (
            <div className="border-t border-slate-200 dark:border-slate-800 pt-4 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-slate-700 dark:text-slate-300">
                  Projetos salvos neste navegador
                </span>
                <span className="text-slate-500 tabular-nums">{projects.length}</span>
              </div>
              <div className="divide-y divide-slate-200/70 dark:divide-slate-800/70 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
                {projects.map((p) => {
                  const isCurrent = p.id === activeProjectId;
                  return (
                    <div
                      key={p.id}
                      className="flex items-center justify-between gap-3 px-3 py-2 bg-white dark:bg-slate-900/40"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          onSelectProject(p.id);
                          onClose();
                        }}
                        className="flex-1 min-w-0 text-left"
                      >
                        <div className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                          {p.name}
                          {isCurrent && (
                            <span className="text-blue-600 dark:text-blue-400 font-normal">
                              {" "}
                              · Atual
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-500 tabular-nums">
                          {Object.keys(p.files).length} arquivos
                        </div>
                      </button>
                      {projects.length > 1 && (
                        <button
                          type="button"
                          onClick={() => onDeleteProject(p.id)}
                          aria-label={`Excluir projeto ${p.name}`}
                          className="p-1.5 text-slate-400 hover:text-red-500 transition-colors shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
