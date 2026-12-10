export type AgentEngineMode = "auto" | "integrated" | "chrome-nano" | "web-bridge";

export interface ProjectTemplate {
  id: string;
  name: string;
  description: string;
  files: Record<string, string>;
  defaultOpenFile: string;
}

export interface IdeProject {
  id: string;
  name: string;
  templateId: string;
  files: Record<string, string>;
  updatedAt: number;
}

export interface ProposedChange {
  path: string;
  action: "create" | "update" | "delete";
  before: string | null;
  after: string | null;
  summary?: string;
}

export interface AgentToolTrace {
  id: string;
  name: string;
  args?: Record<string, unknown>;
  status: "running" | "done" | "error";
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  engine: AgentEngineMode;
  timestamp: number;
  tools?: AgentToolTrace[];
  changes?: ProposedChange[];
  changesStatus?: "pending" | "applied" | "rejected";
}

export interface ConsoleEntry {
  id: string;
  level: "log" | "info" | "warn" | "error";
  message: string;
  timestamp: number;
}
