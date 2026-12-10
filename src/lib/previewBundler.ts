import { transform } from "sucrase";

function resolveRelativePath(fromFile: string, specifier: string): string {
  if (specifier.startsWith("@/")) {
    return specifier.slice(2);
  }
  if (!specifier.startsWith(".")) {
    return specifier;
  }
  const parts = fromFile.split("/").slice(0, -1);
  for (const segment of specifier.split("/")) {
    if (!segment || segment === ".") continue;
    if (segment === "..") {
      parts.pop();
    } else {
      parts.push(segment);
    }
  }
  return parts.join("/");
}

function findMatchingFile(
  candidate: string,
  files: Record<string, string>
): string | null {
  const clean = candidate.replace(/^\/+/, "");
  const tryPaths = [
    clean,
    `${clean}.tsx`,
    `${clean}.ts`,
    `${clean}.jsx`,
    `${clean}.js`,
    `${clean}.css`,
    `${clean}/index.tsx`,
    `${clean}/index.ts`,
    `${clean}/index.jsx`,
    `${clean}/index.js`,
  ];
  for (const p of tryPaths) {
    if (files[p] !== undefined) return p;
  }
  return null;
}

function toBase64DataUrl(code: string): string {
  const bytes = new TextEncoder().encode(code);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return `data:text/javascript;base64,${btoa(binary)}`;
}

const CONSOLE_BRIDGE_SCRIPT = `<script>
(function() {
  function send(level, args) {
    try {
      var text = Array.prototype.slice.call(args).map(function(item) {
        if (typeof item === "string") return item;
        if (item instanceof Error) return item.stack || item.message;
        try { return JSON.stringify(item); } catch (_) { return String(item); }
      }).join(" ");
      window.parent.postMessage({ source: "orbit-preview", level: level, message: text }, "*");
    } catch (_) {}
  }
  ["log", "info", "warn", "error"].forEach(function(level) {
    var orig = console[level];
    console[level] = function() {
      send(level, arguments);
      if (orig) orig.apply(console, arguments);
    };
  });
  window.addEventListener("error", function(e) {
    send("error", [e.message + (e.filename ? " (" + e.lineno + ":" + e.colno + ")" : "")]);
  });
  window.addEventListener("unhandledrejection", function(e) {
    send("error", ["Unhandled Promise Rejection: " + (e.reason && (e.reason.message || e.reason))]);
  });
})();
</script>`;

export function buildPreviewHtml(files: Record<string, string>): {
  html: string;
  compileError: string | null;
} {
  const baseHtml =
    files["index.html"] ||
    `<!doctype html><html><head><meta charset="UTF-8" /></head><body><div id="root"></div></body></html>`;

  const entryCandidate =
    files["src/main.tsx"] !== undefined
      ? "src/main.tsx"
      : files["src/main.jsx"] !== undefined
      ? "src/main.jsx"
      : files["src/index.tsx"] !== undefined
      ? "src/index.tsx"
      : files["src/App.tsx"] !== undefined
      ? "src/App.tsx"
      : null;

  try {
    if (entryCandidate) {
      const importMap: Record<string, string> = {
        react: "https://esm.sh/react@19.0.0",
        "react/jsx-runtime": "https://esm.sh/react@19.0.0/jsx-runtime",
        "react/jsx-dev-runtime": "https://esm.sh/react@19.0.0/jsx-dev-runtime",
        "react-dom": "https://esm.sh/react-dom@19.0.0",
        "react-dom/client": "https://esm.sh/react-dom@19.0.0/client",
        "lucide-react": "https://esm.sh/lucide-react@0.468.0?external=react",
      };

      const collectedCss: string[] = [];

      for (const [filePath, rawContent] of Object.entries(files)) {
        if (filePath.endsWith(".css")) {
          const cleanedCss = rawContent.replace(/@import\s+["']tailwindcss["'];?/gi, "");
          collectedCss.push(`/* ${filePath} */\n${cleanedCss}`);
          importMap[`/__vfs/${filePath}`] = toBase64DataUrl("export default {};");
          continue;
        }

        if (!/\.(tsx?|jsx?)$/.test(filePath)) continue;

        const transformed = transform(rawContent, {
          transforms: ["typescript", "jsx"],
          jsxRuntime: "automatic",
          filePath,
        }).code;

        const rewritten = transformed.replace(
          /(from\s+|import\s*\(\s*|import\s+)(["'])([^"']+)\2/g,
          (full, prefix, quote, spec) => {
            if (spec.startsWith(".") || spec.startsWith("@/")) {
              const resolved = resolveRelativePath(filePath, spec);
              const matched = findMatchingFile(resolved, files);
              if (matched) {
                return `${prefix}${quote}/__vfs/${matched}${quote}`;
              }
            }
            return full;
          }
        );

        importMap[`/__vfs/${filePath}`] = toBase64DataUrl(rewritten);
      }

      const styleBlock =
        collectedCss.length > 0
          ? `<style>\n${collectedCss.join("\n\n")}\n</style>`
          : "";

      const importMapTag = `<script type="importmap">\n${JSON.stringify(
        { imports: importMap },
        null,
        2
      )}\n</script>`;

      const entryModuleTag =
        entryCandidate === "src/App.tsx"
          ? `<script type="module">
import React from "react";
import { createRoot } from "react-dom/client";
import App from "/__vfs/src/App.tsx";
const rootEl = document.getElementById("root") || document.body.appendChild(document.createElement("div"));
createRoot(rootEl).render(React.createElement(App));
</script>`
          : `<script type="module">
import "/__vfs/${entryCandidate}";
</script>`;

      let html = baseHtml.replace(
        /<script\s+type="module"\s+src="[^"]*"\s*><\/script>/gi,
        ""
      );

      if (/<head[^>]*>/i.test(html)) {
        html = html.replace(
          /<head[^>]*>/i,
          (match) => `${match}\n${CONSOLE_BRIDGE_SCRIPT}\n${importMapTag}\n${styleBlock}`
        );
      } else {
        html = `${CONSOLE_BRIDGE_SCRIPT}\n${importMapTag}\n${styleBlock}\n${html}`;
      }

      if (/<\/body>/i.test(html)) {
        html = html.replace(/<\/body>/i, `${entryModuleTag}\n</body>`);
      } else {
        html += `\n${entryModuleTag}`;
      }

      return { html, compileError: null };
    }

    // Vanilla HTML / CSS / JS mode
    let html = baseHtml;

    html = html.replace(
      /<link\s+[^>]*rel=["']stylesheet["'][^>]*href=["']([^"']+)["'][^>]*\/?>/gi,
      (full, href: string) => {
        const clean = href.replace(/^\.?\/+/, "");
        if (files[clean] !== undefined) {
          return `<style>\n${files[clean]}\n</style>`;
        }
        return full;
      }
    );

    html = html.replace(
      /<script\s+[^>]*src=["']([^"']+)["'][^>]*><\/script>/gi,
      (full, src: string) => {
        const clean = src.replace(/^\.?\/+/, "");
        if (files[clean] !== undefined) {
          return `<script>\n${files[clean]}\n</script>`;
        }
        return full;
      }
    );

    if (/<head[^>]*>/i.test(html)) {
      html = html.replace(/<head[^>]*>/i, (m) => `${m}\n${CONSOLE_BRIDGE_SCRIPT}`);
    } else {
      html = `${CONSOLE_BRIDGE_SCRIPT}\n${html}`;
    }

    return { html, compileError: null };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Erro ao compilar o projeto.";
    const errorHtml = `<!doctype html><html><head>${CONSOLE_BRIDGE_SCRIPT}</head><body style="background:#0b0f17;color:#f87171;font-family:monospace;padding:20px;"><h3>Erro de Compilação</h3><pre style="white-space:pre-wrap;">${msg.replace(
      /</g,
      "&lt;"
    )}</pre></body></html>`;
    return { html: errorHtml, compileError: msg };
  }
}
