import type { ProjectTemplate } from "@/src/types/ide";

export const DEFAULT_MEMORY_MD = `# Memória do Projeto (memory.md)

Este arquivo funciona como a memória persistente do agente (estilo Antigravity).
Tudo o que estiver escrito aqui é lido automaticamente antes de cada tarefa do agente.

## Preferências e Regras
- Idioma padrão da interface e respostas: Português (pt-BR).
- Escreva código completo, tipado em TypeScript quando aplicável, sem placeholders.
- Mantenha a interface limpa, responsiva e com bom contraste.

## Arquitetura e Convenções
- Ponto de entrada web: \`index.html\`
- Componentes principais em \`src/\`

## Decisões e Notas Persistentes
- (O agente ou você pode registrar aqui padrões, cores, regras de negócio e decisões técnicas para as próximas iterações.)
`;

export function findMemoryFileKey(files: Record<string, string>): string | null {
  const keys = Object.keys(files);
  return keys.find((k) => k.toLowerCase() === "memory.md") ?? null;
}

export const PROJECT_TEMPLATES: ProjectTemplate[] = [
  {
    id: "blank-react",
    name: "React + Tailwind (Em Branco)",
    description: "Projeto limpo em React e TypeScript pronto para começar do zero.",
    defaultOpenFile: "src/App.tsx",
    files: {
      "memory.md": DEFAULT_MEMORY_MD,
      "index.html": `<!doctype html>
<html lang="pt-BR">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Novo Projeto React</title>
    <script src="https://cdn.tailwindcss.com"></script>
  </head>
  <body class="bg-slate-950 text-slate-100 antialiased">
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>`,
      "src/main.tsx": `import { createRoot } from "react-dom/client";
import App from "./App";
import "./index.css";

createRoot(document.getElementById("root")!).render(<App />);`,
      "src/index.css": `body {
  margin: 0;
  font-family: system-ui, -apple-system, sans-serif;
}`,
      "src/App.tsx": `export default function App() {
  return (
    <main className="min-h-screen flex items-center justify-center p-8 bg-slate-950 text-slate-100">
      <div className="max-w-md w-full border border-slate-800 rounded-xl p-6 bg-slate-900/50 space-y-2">
        <h1 className="text-xl font-semibold">Novo Projeto</h1>
        <p className="text-sm text-slate-400">
          Edite <code className="font-mono text-slate-200">src/App.tsx</code> ou peça ao agente para construir algo aqui.
        </p>
      </div>
    </main>
  );
}`,
    },
  },
  {
    id: "blank-html",
    name: "HTML + CSS + JS (Em Branco)",
    description: "Estrutura web mínima sem dependências externas.",
    defaultOpenFile: "index.html",
    files: {
      "memory.md": DEFAULT_MEMORY_MD,
      "index.html": `<!doctype html>
<html lang="pt-BR">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Novo Projeto Web</title>
    <link rel="stylesheet" href="styles.css" />
  </head>
  <body>
    <main class="container">
      <h1>Novo Projeto</h1>
      <p>Comece editando o HTML, CSS ou JavaScript.</p>
    </main>
    <script src="app.js"></script>
  </body>
</html>`,
      "styles.css": `body {
  margin: 0;
  min-height: 100vh;
  display: grid;
  place-items: center;
  background: #0b0f17;
  color: #f1f5f9;
  font-family: system-ui, -apple-system, sans-serif;
}

.container {
  padding: 24px;
  border: 1px solid #1e293b;
  border-radius: 12px;
  background: #111622;
}`,
      "app.js": `console.log("Projeto pronto.");`,
    },
  },
  {
    id: "react-task-app",
    name: "App React + Tailwind",
    description: "Aplicação React com TypeScript e Tailwind pronta para edição agêntica.",
    defaultOpenFile: "src/App.tsx",
    files: {
      "memory.md": DEFAULT_MEMORY_MD,
      "index.html": `<!doctype html>
<html lang="pt-BR">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Painel de Tarefas</title>
    <script src="https://cdn.tailwindcss.com"></script>
  </head>
  <body class="bg-slate-950 text-slate-100 antialiased">
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>`,
      "src/main.tsx": `import { createRoot } from "react-dom/client";
import App from "./App";
import "./index.css";

createRoot(document.getElementById("root")!).render(<App />);`,
      "src/index.css": `body {
  font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  margin: 0;
}`,
      "src/App.tsx": `import { useState } from "react";
import { Check, Plus, Trash2 } from "lucide-react";

interface Task {
  id: string;
  title: string;
  done: boolean;
}

const INITIAL_TASKS: Task[] = [
  { id: "1", title: "Revisar arquitetura de componentes", done: true },
  { id: "2", title: "Implementar filtro por status", done: false },
  { id: "3", title: "Testar responsividade mobile", done: false },
];

export default function App() {
  const [tasks, setTasks] = useState<Task[]>(INITIAL_TASKS);
  const [input, setInput] = useState("");

  function addTask(e: React.FormEvent) {
    e.preventDefault();
    const title = input.trim();
    if (!title) return;
    setTasks((prev) => [
      { id: String(Date.now()), title, done: false },
      ...prev,
    ]);
    setInput("");
  }

  function toggleTask(id: string) {
    setTasks((prev) =>
      prev.map((t) => (t.id === id ? { ...t, done: !t.done } : t))
    );
  }

  function removeTask(id: string) {
    setTasks((prev) => prev.filter((t) => t.id !== id));
  }

  const remaining = tasks.filter((t) => !t.done).length;

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 p-6 md:p-10">
      <div className="max-w-xl mx-auto">
        <header className="flex items-baseline justify-between border-b border-slate-800 pb-4 mb-6">
          <h1 className="text-2xl font-semibold tracking-tight">Sprint Atual</h1>
          <span className="text-sm text-slate-400 tabular-nums">
            {remaining} pendentes · {tasks.length} total
          </span>
        </header>

        <form onSubmit={addTask} className="flex gap-2 mb-6">
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Adicionar nova tarefa..."
            className="flex-1 bg-slate-900 border border-slate-800 rounded-lg px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-blue-500"
          />
          <button
            type="submit"
            className="inline-flex items-center gap-1.5 bg-blue-600 hover:bg-blue-500 text-white text-sm font-medium px-4 py-2.5 rounded-lg transition-colors"
          >
            <Plus className="w-4 h-4" />
            Adicionar
          </button>
        </form>

        <ul className="divide-y divide-slate-800/80 border border-slate-800 rounded-xl bg-slate-900/50">
          {tasks.length === 0 ? (
            <li className="p-8 text-center text-sm text-slate-500">
              Nenhuma tarefa na lista.
            </li>
          ) : (
            tasks.map((task) => (
              <li
                key={task.id}
                className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-slate-900 transition-colors"
              >
                <button
                  type="button"
                  onClick={() => toggleTask(task.id)}
                  className="flex items-center gap-3 text-left flex-1 min-w-0"
                >
                  <span
                    className={
                      "w-5 h-5 rounded border flex items-center justify-center shrink-0 transition-colors " +
                      (task.done
                        ? "bg-blue-600 border-blue-600 text-white"
                        : "border-slate-700 bg-slate-950")
                    }
                  >
                    {task.done && <Check className="w-3.5 h-3.5" />}
                  </span>
                  <span
                    className={
                      "text-sm truncate " +
                      (task.done ? "line-through text-slate-500" : "text-slate-100")
                    }
                  >
                    {task.title}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => removeTask(task.id)}
                  aria-label="Remover tarefa"
                  className="p-1.5 text-slate-500 hover:text-red-400 transition-colors"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </li>
            ))
          )}
        </ul>
      </div>
    </div>
  );
}`,
    },
  },
  {
    id: "vanilla-canvas",
    name: "HTML + CSS + JS (Offline)",
    description: "Projeto web puro sem dependências externas, roda 100% offline.",
    defaultOpenFile: "app.js",
    files: {
      "memory.md": DEFAULT_MEMORY_MD,
      "index.html": `<!doctype html>
<html lang="pt-BR">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Simulador Gravitacional</title>
    <link rel="stylesheet" href="styles.css" />
  </head>
  <body>
    <main class="shell">
      <header class="topbar">
        <h1>Simulador Orbital</h1>
        <div class="controls">
          <button id="resetBtn" type="button">Reiniciar</button>
          <button id="pauseBtn" type="button">Pausar</button>
        </div>
      </header>
      <canvas id="space"></canvas>
      <p class="hint">Clique no canvas para lançar novos corpos em órbita.</p>
    </main>
    <script src="app.js"></script>
  </body>
</html>`,
      "styles.css": `* {
  box-sizing: border-box;
}

body {
  margin: 0;
  min-height: 100vh;
  background: #0b0f17;
  color: #e2e8f0;
  font-family: system-ui, -apple-system, sans-serif;
  display: flex;
  justify-content: center;
  padding: 24px;
}

.shell {
  width: 100%;
  max-width: 780px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.topbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

h1 {
  margin: 0;
  font-size: 18px;
  font-weight: 600;
}

.controls {
  display: flex;
  gap: 8px;
}

button {
  background: #1e293b;
  color: #f8fafc;
  border: 1px solid #334155;
  padding: 6px 14px;
  border-radius: 6px;
  font-size: 13px;
  cursor: pointer;
}

button:hover {
  background: #2563eb;
  border-color: #2563eb;
}

canvas {
  width: 100%;
  height: 420px;
  background: #06090f;
  border: 1px solid #1e293b;
  border-radius: 10px;
  display: block;
}

.hint {
  margin: 0;
  font-size: 13px;
  color: #94a3b8;
}`,
      "app.js": `const canvas = document.getElementById("space");
const ctx = canvas.getContext("2d");
const resetBtn = document.getElementById("resetBtn");
const pauseBtn = document.getElementById("pauseBtn");

let paused = false;
let bodies = [];

function resize() {
  const rect = canvas.getBoundingClientRect();
  canvas.width = rect.width * devicePixelRatio;
  canvas.height = rect.height * devicePixelRatio;
  ctx.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
}

function seed() {
  const w = canvas.clientWidth || 700;
  const h = canvas.clientHeight || 420;
  bodies = [
    { x: w / 2, y: h / 2, vx: 0, vy: 0, mass: 900, r: 14, color: "#60a5fa", fixed: true },
    { x: w / 2 + 130, y: h / 2, vx: 0, vy: -2.55, mass: 8, r: 5, color: "#f8fafc", fixed: false },
    { x: w / 2 - 200, y: h / 2, vx: 0, vy: 2.05, mass: 12, r: 6, color: "#fbbf24", fixed: false },
  ];
}

canvas.addEventListener("click", (e) => {
  const rect = canvas.getBoundingClientRect();
  const x = e.clientX - rect.left;
  const y = e.clientY - rect.top;
  const cx = rect.width / 2;
  const cy = rect.height / 2;
  const dx = cx - x;
  const dy = cy - y;
  const dist = Math.hypot(dx, dy) || 40;
  const speed = Math.sqrt(900 / dist);
  bodies.push({
    x,
    y,
    vx: (-dy / dist) * speed,
    vy: (dx / dist) * speed,
    mass: 5,
    r: 4,
    color: "#38bdf8",
    fixed: false,
  });
  console.log("Corpo lançado em", Math.round(x), Math.round(y));
});

pauseBtn.addEventListener("click", () => {
  paused = !paused;
  pauseBtn.textContent = paused ? "Retomar" : "Pausar";
});

resetBtn.addEventListener("click", () => {
  seed();
});

function tick() {
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  ctx.fillStyle = "rgba(6, 9, 15, 0.25)";
  ctx.fillRect(0, 0, w, h);

  if (!paused) {
    for (let i = 0; i < bodies.length; i++) {
      const a = bodies[i];
      if (a.fixed) continue;
      for (let j = 0; j < bodies.length; j++) {
        if (i === j) continue;
        const b = bodies[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const d2 = Math.max(dx * dx + dy * dy, 120);
        const f = b.mass / d2;
        const dist = Math.sqrt(d2);
        a.vx += (dx / dist) * f;
        a.vy += (dy / dist) * f;
      }
    }
    for (const b of bodies) {
      if (!b.fixed) {
        b.x += b.vx;
        b.y += b.vy;
      }
    }
  }

  for (const b of bodies) {
    ctx.beginPath();
    ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2);
    ctx.fillStyle = b.color;
    ctx.fill();
  }

  requestAnimationFrame(tick);
}

window.addEventListener("resize", resize);
resize();
seed();
tick();`,
    },
  },
];
