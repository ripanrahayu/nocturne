import type { AgentEvent, McpServer, Message, ProviderConfig, Settings, Usage } from "./types";
import { activeCustomEndpoint, apiKeyForProvider, effortValue, modelForProvider, priceFor, PROVIDERS, resolveProvider } from "./providers";
import { ensureFresh, loadSession } from "./supabase";
import { slimMessagesForSend } from "./payload";

export interface StreamHandlers {
  onDelta: (text: string) => void;
  onUsage: (usage: Usage) => void;
  onDone: (stopReason?: string) => void;
  onError: (message: string) => void;
  /**
   * How much of the hourly budget is left, when the provider reports it.
   *
   * Only the River proxy sends these, because only the River proxy has a budget
   * to report: a user's own provider key is limited by the provider, which says
   * so in its own way. Optional so every other path is unchanged.
   */
  onRateLimit?: (info: { remaining: number; limit: number; resetAt: number | null }) => void;
  /**
   * Agent tool-call events for this turn (Agent provider only).
   *
   * Fired once, with the normalised events and the workspace path, when the
   * agent run finishes. The caller stores them on the assistant message so
   * the UI can render the Rynex-style tool cards above the final answer.
   * Optional so every other path is unchanged.
   */
  onAgentEvents?: (events: AgentEvent[], workspace?: string) => void;
}

/**
 * Normalise the broker's raw Codex JSONL events into the two shapes the UI
 * renders: the agent's thoughts and the commands it ran.
 *
 * The broker returns the Codex event stream (`thread.started`, `turn.started`,
 * `item.completed` with an `agent_message` or `command_execution` item, ...).
 * Thread/turn markers carry nothing to show, so they are dropped. A command
 * item keeps its command, aggregated output, exit code and status; an agent
 * message keeps its text. Anything unrecognised is ignored rather than
 * breaking the render — a partial card list is better than no answer.
 */
export function normalizeAgentEvents(raw: unknown): AgentEvent[] {
  if (!Array.isArray(raw)) return [];
  const out: AgentEvent[] = [];
  // Codex emits each item twice — once as `item.started` (no output yet)
  // and once as `item.completed` (with the output). Keep one card per item
  // id, with the completed version replacing the started one, so the same
  // command does not render twice (once "running", once "done").
  const byId = new Map<string, number>();
  for (const ev of raw) {
    const e = ev as Record<string, unknown> | null;
    if (!e || typeof e !== "object") continue;
    const item = e.item as Record<string, unknown> | null;
    if (!item || typeof item !== "object") continue;
    let next: AgentEvent | null = null;
    if (item.type === "agent_message" && typeof item.text === "string" && item.text.trim()) {
      next = { kind: "thought", text: item.text };
    } else if (item.type === "command_execution") {
      const command = typeof item.command === "string" ? item.command : "";
      if (!command.trim()) continue;
      next = {
        kind: "command",
        command,
        output: typeof item.aggregated_output === "string" ? item.aggregated_output : "",
        exitCode: typeof item.exit_code === "number" ? item.exit_code : null,
        status: typeof item.status === "string" ? item.status : "",
      };
    }
    if (!next) continue;
    const id = typeof item.id === "string" ? item.id : null;
    if (id && byId.has(id)) {
      out[byId.get(id)!] = next;
    } else {
      if (id) byId.set(id, out.length);
      out.push(next);
    }
  }
  return out;
}

export interface ChatRequest {
  settings: Settings;
  model: string;
  systemPrompt: string;
  messages: Message[];
  signal: AbortSignal;
  /** Set by streamChat for providers that authenticate with a session token. */
  authorization?: string;
  /**
   * Called by the browser loop when the broker holds a risky action for
   * approval (delete, deploy). The app shows the approval card and
   * resolves with the user's tap; the loop then approves or denies the
   * action at the broker and retries it once if approved.
   */
  onApproval?: (approval: { id: string; action: string; detail: string }) => Promise<boolean>;
}

/**
 * The broker held a risky action for approval (HTTP 428). Carries the
 * approval id the frontend shows on its card and sends back with the
 * retry once the user taps Setuju.
 */
export class ApprovalRequired extends Error {
  approvalId: string;
  action: string;
  detail: string;
  constructor(approvalId: string, action: string, detail: string) {
    super("approval_required");
    this.name = "ApprovalRequired";
    this.approvalId = approvalId;
    this.action = action;
    this.detail = detail;
  }
}

function providerFor(settings: Settings): ProviderConfig {
  return resolveProvider(settings);
}

function apiKeyFor(settings: Settings): string {
  return apiKeyForProvider(settings);
}

export interface AgentFile {
  path: string;
  name: string;
  size: number;
  mtime: number;
  isDir: boolean;
}

/**
 * The broker token the agent endpoints accept — the Agent key first, then
 * the active provider key, then the Custom key, exactly like streamAgent.
 * The Agent key must win: apiKeyFor returns a custom endpoint API key
 * (e.g. Yeta), which the broker rejects. The workspace panel uses this
 * for every provider, not just Agent: the files belong to the workspace,
 * not to one provider.
 */
export function agentToken(settings: Settings): string {
  return (settings.keys["agent"] ?? "").trim() || apiKeyFor(settings) || (settings.keys["custom"] ?? "").trim();
}

function agentFilesBase(): string {
  return PROVIDERS.agent.baseUrl.replace(/\/run$/, "");
}

async function agentFilesFetch(settings: Settings, suffix: string): Promise<any> {
  const token = agentToken(settings);
  if (!token) throw new Error("missing-token");
  const res = await fetch(`${agentFilesBase()}${suffix}`, {
    headers: { authorization: `Bearer ${token}` },
  });
  if (res.status === 401) throw new Error("unauthorized");
  if (res.status === 404) throw new Error("not-found");
  if (res.status === 413) throw new Error("too-large");
  if (res.status === 415) throw new Error("binary");
  if (!res.ok) throw new Error(`http-${res.status}`);
  const json = await res.json();
  if (!json.ok) throw new Error(json.error || "agent-files-failed");
  return json;
}

/** List the agent workspace files (broker GET /v1/agent/files). */
export async function listAgentFiles(settings: Settings): Promise<{
  workspace: string;
  files: AgentFile[];
}> {
  const json = await agentFilesFetch(settings, "/files");
  return { workspace: json.workspace ?? "", files: json.files ?? [] };
}

/** Read one workspace file (broker GET /v1/agent/file?path=). */
export async function readAgentFile(
  settings: Settings,
  path: string,
): Promise<{ path: string; size: number; content: string }> {
  const json = await agentFilesFetch(settings, `/file?path=${encodeURIComponent(path)}`);
  return { path: json.path, size: json.size, content: json.content ?? "" };
}

async function agentFilesPost(settings: Settings, suffix: string, body: unknown): Promise<any> {
  const token = agentToken(settings);
  if (!token) throw new Error("missing-token");
  const res = await fetch(`${agentFilesBase()}${suffix}`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (res.status === 401) throw new Error("unauthorized");
  if (res.status === 400) throw new Error((await res.json().catch(() => ({}))).error || "bad-request");
  if (res.status === 428) {
    const j = await res.json().catch(() => ({}));
    throw new ApprovalRequired(j.approvalId ?? "", j.action ?? "", j.detail ?? "");
  }
  if (res.status === 404) throw new Error("not-found");
  if (res.status === 413) throw new Error("too-large");
  if (!res.ok) throw new Error(`http-${res.status}`);
  const json = await res.json();
  if (!json.ok) throw new Error(json.error || "agent-files-failed");
  return json;
}

/** Create or overwrite a workspace file (broker POST /v1/agent/write). */
export async function writeAgentFile(
  settings: Settings,
  path: string,
  content: string,
): Promise<{ path: string; size: number }> {
  const json = await agentFilesPost(settings, "/write", { path, content });
  return { path: json.path, size: json.size };
}

/** Replace the first occurrence of oldText (broker POST /v1/agent/edit). */
export async function editAgentFile(
  settings: Settings,
  path: string,
  oldText: string,
  newText: string,
): Promise<{ path: string; size: number }> {
  const json = await agentFilesPost(settings, "/edit", { path, oldText, newText });
  return { path: json.path, size: json.size };
}

/** Delete a workspace file (broker POST /v1/agent/delete). Without an
 * approvalId the broker holds the request (428) — the caller shows the
 * approval card and retries with the id once the user taps Setuju. */
export async function deleteAgentFile(
  settings: Settings,
  path: string,
  approvalId?: string,
): Promise<{ path: string }> {
  const json = await agentFilesPost(
    settings,
    "/delete",
    approvalId ? { path, approvalId } : { path },
  );
  return { path: json.path };
}

/** Approve or deny a pending risky action (broker POST /v1/agent/approve).
 * A denial returns {ok:false, error:"approval_denied"} — it is a normal
 * answer, not a throw, so the caller can tell the model not to retry. */
export async function approveAgentAction(
  settings: Settings,
  approvalId: string,
  approved: boolean,
): Promise<{ ok: boolean; action?: string; detail?: string; error?: string }> {
  const token = agentToken(settings);
  if (!token) throw new Error("missing-token");
  const res = await fetch(`${agentFilesBase()}/approve`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ approvalId, approved }),
  });
  if (res.status === 401) throw new Error("unauthorized");
  if (!res.ok) throw new Error(`http-${res.status}`);
  return (await res.json()) as { ok: boolean; action?: string; detail?: string; error?: string };
}

/** Fetch a public URL server-side (broker POST /v1/agent/web_fetch). */
export async function webFetch(
  settings: Settings,
  url: string,
): Promise<{ url: string; status: number; contentType: string; text: string }> {
  const json = await agentFilesPost(settings, "/web_fetch", { url });
  return { url: json.url, status: json.status, contentType: json.contentType ?? "", text: json.text ?? "" };
}

/** List the MCP servers in the broker's Codex config (broker GET /v1/agent/mcp/servers). */
export async function listMcpServers(settings: Settings): Promise<McpServer[]> {
  const json = await agentFilesFetch(settings, "/mcp/servers");
  return (json.servers ?? []) as McpServer[];
}

/** Register an MCP server in the broker's Codex config (broker POST /v1/agent/mcp/servers). */
export async function addMcpServer(
  settings: Settings,
  server: { name: string; command: string; args: string[]; env?: Record<string, string> },
): Promise<{ name: string }> {
  const json = await agentFilesPost(settings, "/mcp/servers", server);
  return { name: json.name };
}

/** Start a deploy job (broker POST /v1/agent/deploy). Like delete, it
 * holds with a 428 until the caller retries with the approval id. */
export async function startDeploy(
  settings: Settings,
  message?: string,
  approvalId?: string,
): Promise<{ jobId: string; status: string }> {
  const json = await agentFilesPost(
    settings,
    "/deploy",
    approvalId ? { message: message ?? "", approvalId } : { message: message ?? "" },
  );
  return { jobId: json.jobId, status: json.status };
}

export interface DeployJob {
  id: string;
  status: "building" | "ready" | "error";
  message: string;
  steps: string[];
  url: string | null;
  detail: string;
  created: number;
  updated: number;
}

/** Poll a deploy job (broker GET /v1/agent/deploy?job=<id>). */
export async function getDeployStatus(settings: Settings, jobId: string): Promise<DeployJob> {
  const json = await agentFilesFetch(settings, `/deploy?job=${encodeURIComponent(jobId)}`);
  return json.job as DeployJob;
}

/**
 * The browser agent loop: any chat provider can create and edit files.
 *
 * The Agent provider runs its tool loop inside Codex on the VM. Every other
 * provider has no tools, so the browser runs the loop itself: it asks the
 * provider for one step at a time (a ```json tool call, or a final answer
 * as plain text), executes the call against the broker's file endpoints,
 * and feeds the result back as a user message. The loop reuses streamChat
 * for every step, so River/Xingchi auth, the anthropic protocol, model
 * mapping and reasoning effort all behave exactly like a normal chat.
 */
const LOOP_MAX_STEPS = 8;

const LOOP_SYSTEM = [
  "You are an agent with file tools in a workspace. Files are addressed by relative path (for example \"notes/todo.md\").",
  "",
  "Tools — use one at a time, one JSON block per reply:",
  "- {\"tool\":\"list_files\"} — list all workspace files",
  "- {\"tool\":\"read_file\",\"path\":\"...\"} — read a file (max 200 KB)",
  "- {\"tool\":\"write_file\",\"path\":\"...\",\"content\":\"...\"} — create or overwrite a file",
  "- {\"tool\":\"edit_file\",\"path\":\"...\",\"oldText\":\"...\",\"newText\":\"...\"} — replace the FIRST occurrence of oldText",
  "- {\"tool\":\"delete_file\",\"path\":\"...\"} — delete a file",
  "- {\"tool\":\"web_fetch\",\"url\":\"https://...\"} — fetch a public web page (returns up to ~4000 characters of text)",
  "- {\"tool\":\"deploy\",\"message\":\"...\"} — deploy the workspace to production (commit + push; Vercel auto-deploys)",
  "",
  "Rules:",
  "- To use a tool, reply with ONLY a ```json fenced block holding the tool call, optionally preceded by one short sentence saying what you are about to do.",
  "- After each tool result, either call the next tool or give your final answer as plain text (no JSON block).",
  "- Never invent file contents you have not read. Read a file before editing it.",
  "- Keep each file under 200 KB. Do not write binary content.",
  "- If a tool fails, read the error and either fix the call or explain it in your final answer.",
  "- Deleting a file or deploying asks the user for approval first. If the user declines, do not retry that action.",
].join("\n");

type LoopTool = {
  tool: "list_files" | "read_file" | "write_file" | "edit_file" | "delete_file" | "web_fetch" | "deploy";
  path?: string;
  content?: string;
  oldText?: string;
  newText?: string;
  url?: string;
  message?: string;
};

function parseLoopReply(text: string): { thought: string; tool: LoopTool | null } {
  const fences = [...text.matchAll(/```json\s*([\s\S]*?)```/g)];
  for (const m of fences) {
    try {
      const parsed = JSON.parse(m[1]);
      if (parsed && typeof parsed.tool === "string") {
        const before = text.slice(0, m.index ?? 0).trim();
        return { thought: before, tool: parsed as LoopTool };
      }
    } catch {
      // Not a tool call — keep looking at the next fence.
    }
  }
  const trimmed = text.trim();
  if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed.tool === "string") return { thought: "", tool: parsed as LoopTool };
    } catch {
      // Plain text that merely looks like JSON.
    }
  }
  // Plain text is the answer itself, not an empty thought.
  return { thought: trimmed, tool: null };
}

function toolResultText(tool: LoopTool, ok: boolean, detail: string): string {
  const target = tool.path ?? tool.url;
  const label = target ? `${tool.tool} (${target})` : tool.tool;
  return `Tool ${label}: ${ok ? "OK" : "FAILED"} — ${detail}`;
}

export async function runBrowserAgent(req: ChatRequest, h: StreamHandlers): Promise<void> {
  const settings = req.settings;
  // Fail fast on a missing or rejected broker token, before the model
  // spends any turns — and learn the workspace path for the file cards.
  let workspace = "";
  try {
    const listed = await listAgentFiles(settings);
    workspace = listed.workspace;
  } catch (err) {
    const m = err instanceof Error ? err.message : "";
    h.onError(
      m === "missing-token"
        ? "Add the broker token in Settings → Agent first."
        : m === "unauthorized"
          ? "The broker token was rejected. Paste it in Settings → Agent."
          : `Could not reach the workspace: ${m}`,
    );
    h.onDone("error");
    return;
  }

  const events: AgentEvent[] = [];
  // Hand the UI a fresh copy on every emit: MessageView is memoised, so
  // the same array reference would not re-render between steps and the
  // Thought/tool cards would only appear once the run ends.
  const emit = () => h.onAgentEvents?.([...events], workspace);

  /**
   * Run a risky tool call (delete, deploy) through the approval gate.
   *
   * The broker holds the first call with a 428 and an approval id; the
   * loop shows the approval card, waits for the user's tap, tells the
   * broker the verdict, and retries the call once with the id when
   * approved. A denial is not an error — it becomes a tool result that
   * tells the model the user declined and not to retry, so the loop
   * cannot spin on the same delete or deploy forever. Aborting the
   * turn while the card is open resolves the wait as a denial, and the
   * loop's own abort check at the top of the next step stops it.
   */
  async function runWithApproval<T>(fn: (approvalId?: string) => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (err) {
      if (!(err instanceof ApprovalRequired)) throw err;
      if (!req.onApproval) throw new Error("approval required but no approval handler");
      const approvalEvent: AgentEvent = {
        kind: "approval",
        id: err.approvalId,
        action: err.action,
        detail: err.detail,
        status: "pending",
      };
      events.push(approvalEvent);
      emit();
      const approved = await Promise.race([
        req.onApproval({ id: err.approvalId, action: err.action, detail: err.detail }),
        new Promise<boolean>((resolve) => {
          if (req.signal) {
            req.signal.addEventListener("abort", () => resolve(false), { once: true });
          }
        }),
      ]);
      approvalEvent.status = approved ? "approved" : "denied";
      emit();
      if (!approved) {
        await approveAgentAction(settings, err.approvalId, false).catch(() => {});
        if (req.signal?.aborted) throw new Error("aborted");
        throw new Error("USER_DECLINED");
      }
      await approveAgentAction(settings, err.approvalId, true);
      if (req.signal?.aborted) throw new Error("aborted");
      return await fn(err.approvalId);
    }
  }
  const system = [req.systemPrompt, LOOP_SYSTEM].filter((p) => p?.trim()).join("\n\n");
  const history: Message[] = [...req.messages];
  // An empty first reply is retried once (see the no-tool branch below).
  let emptyRetries = 0;

  for (let step = 0; step < LOOP_MAX_STEPS; step++) {
    if (req.signal?.aborted) {
      h.onDone("aborted");
      return;
    }
    let reply = "";
    let stepError: string | null = null;
    await streamChat(
      {
        settings: { ...settings, streaming: false },
        model: req.model,
        systemPrompt: system,
        messages: history,
        signal: req.signal,
      },
      {
        onDelta: (t) => {
          reply += t;
        },
        onUsage: (usage) => h.onUsage?.(usage),
        onError: (message) => {
          stepError = message;
        },
        onDone: () => {},
      },
    );
    if (stepError) {
      h.onError(stepError);
      h.onDone("error");
      return;
    }

    const { thought, tool } = parseLoopReply(reply);
    if (!tool) {
      if (!reply.trim()) {
        // The model said nothing: an empty reply is not a final answer.
        console.warn("[agent loop] empty reply from model", { step, maxSteps: LOOP_MAX_STEPS, emptyRetries });
        if (emptyRetries < 1) {
          emptyRetries += 1;
          // Ask once more instead of ending on an empty bubble.
          history.push({
            id: `loop-${step}-empty`,
            role: "user",
            content: "Your previous reply was empty. Please respond with text or a tool call.",
            createdAt: Date.now(),
            parentId: null,
          });
          continue;
        }
        h.onError("Model mengembalikan balasan kosong. Coba lagi.");
        h.onDone("error");
        return;
      }
      h.onDelta(reply);
      h.onDone("stop");
      return;
    }
    if (thought) {
      events.push({ kind: "thought", text: thought });
      emit();
    }
    // A fetch is its own card shape (URL, not a file path) and a deploy
    // is its own card too (job id + live status); every file tool shares
    // the file card. Both shapes carry status + detail, so the
    // completion code below works on either without a cast. Deploy
    // manages its own card inside its case (it polls for minutes), so
    // no generic card is created for it here.
    const toolEvent: AgentEvent | null =
      tool.tool === "deploy"
        ? null
        : tool.tool === "web_fetch"
          ? { kind: "fetch", url: tool.url ?? "", status: "running" }
          : {
              kind: "file",
              action: tool.tool.replace("_file", "") as "write" | "edit" | "delete" | "read" | "list",
              path: tool.path ?? "",
              status: "running",
            };
    if (toolEvent) {
      events.push(toolEvent);
      emit();
    }

    let ok = true;
    let detail = "";
    try {
      switch (tool.tool) {
        case "list_files": {
          const r = await listAgentFiles(settings);
          detail =
            r.files.length === 0
              ? "workspace is empty"
              : r.files.map((f) => `${f.path} (${f.size} B)`).join("\n");
          break;
        }
        case "read_file": {
          if (!tool.path) throw new Error("path is required");
          const r = await readAgentFile(settings, tool.path);
          detail = r.content.length > 4000 ? `${r.content.slice(0, 4000)}\n…(truncated)` : r.content;
          break;
        }
        case "write_file": {
          if (!tool.path || tool.content === undefined) throw new Error("path and content are required");
          const r = await writeAgentFile(settings, tool.path, tool.content);
          detail = `wrote ${r.size} bytes`;
          break;
        }
        case "edit_file": {
          if (!tool.path || tool.oldText === undefined || tool.newText === undefined)
            throw new Error("path, oldText and newText are required");
          const r = await editAgentFile(settings, tool.path, tool.oldText, tool.newText);
          detail = `edited, now ${r.size} bytes`;
          break;
        }
        case "delete_file": {
          if (!tool.path) throw new Error("path is required");
          await runWithApproval((approvalId) => deleteAgentFile(settings, tool.path!, approvalId));
          detail = "deleted";
          break;
        }
        case "web_fetch": {
          if (!tool.url) throw new Error("url is required");
          const r = await webFetch(settings, tool.url);
          const snippet = r.text.length > 4000 ? `${r.text.slice(0, 4000)}\n…(truncated)` : r.text;
          detail = `HTTP ${r.status}${r.contentType ? ` (${r.contentType})` : ""}\n${snippet}`;
          break;
        }
        case "deploy": {
          const started = await runWithApproval((approvalId) =>
            startDeploy(settings, tool.message, approvalId),
          );
          const deployEvent: AgentEvent = {
            kind: "deploy",
            jobId: started.jobId,
            status: "building",
          };
          events.push(deployEvent);
          emit();
          // Poll until the job lands or fails (max ~5 minutes, the
          // broker's own poll timeout). The card updates live.
          let job = await getDeployStatus(settings, started.jobId);
          for (let i = 0; i < 30 && job.status === "building"; i++) {
            if (req.signal?.aborted) throw new Error("aborted");
            await new Promise((r) => setTimeout(r, 10000));
            job = await getDeployStatus(settings, started.jobId);
            deployEvent.status = job.status;
            deployEvent.url = job.url ?? undefined;
            deployEvent.detail = job.steps.length > 0 ? job.steps.join("\n") : undefined;
            emit();
          }
          if (job.status === "ready") {
            detail = `deployed: ${job.url ?? ""}`;
          } else {
            deployEvent.status = "error";
            deployEvent.detail = job.detail || "deploy failed";
            emit();
            throw new Error(
              job.status === "error"
                ? job.detail || "deploy failed"
                : "deploy timed out — check the Vercel dashboard",
            );
          }
          break;
        }
        default:
          throw new Error(`unknown tool: ${(tool as LoopTool).tool}`);
      }
    } catch (err) {
      if (err instanceof Error && err.message === "USER_DECLINED") {
        // Not a failure: the user said no. Tell the model plainly so it
        // does not ask again or loop on the same action.
        ok = true;
        detail = "The user declined this action — do not retry it.";
      } else {
        ok = false;
        detail = err instanceof Error ? err.message : String(err);
      }
    }
    if (toolEvent) {
      toolEvent.status = ok ? "ok" : "error";
      toolEvent.detail = detail;
      emit();
    }
    history.push({
      id: `loop-${step}`,
      role: "user",
      content: toolResultText(tool, ok, detail),
      createdAt: Date.now(),
      parentId: null,
    });
  }
  h.onError(
    "The agent stopped after 8 steps without a final answer. Try a smaller task, or say which file to write.",
  );
  h.onDone("error");
}

/** Strip our own extra fields down to what each API expects. */
function toApiMessages(messages: Message[], provider: ProviderConfig, historyLimit: number) {
  const limit = historyLimit > 0 ? messages.slice(-historyLimit * 2) : messages;
  // Slim the outgoing copy (never the stored chat): old image data and the
  // bodies of big attachments/code blocks become stubs, so a long, heavy
  // conversation stays under the host's request-size limit. See payload.ts.
  return slimMessagesForSend(limit)
    .filter(
      (m) =>
        !m.error &&
        (m.content.trim().length > 0 || (m.attachments?.length ?? 0) > 0),
    )
    .map((m) => {
      if (provider.protocol === "anthropic") {
        const blocks: unknown[] = [];
        for (const a of m.attachments ?? []) {
          if (a.mime.startsWith("image/") && a.data) {
            blocks.push({
              type: "image",
              source: { type: "base64", media_type: a.mime, data: a.data },
            });
          } else if (a.text) {
            blocks.push({ type: "text", text: `<file name="${a.name}">\n${a.text}\n</file>` });
          }
        }
        blocks.push({ type: "text", text: m.content });
        return { role: m.role, content: blocks };
      }

      // OpenAI-compatible shape
      const images = (m.attachments ?? [])
        .filter((a) => a.mime.startsWith("image/") && a.data)
        .map((a) => ({ type: "image_url", image_url: { url: `data:${a.mime};base64,${a.data}` } }));
      const fileText = (m.attachments ?? [])
        .filter((a) => a.text)
        .map((a) => `<file name="${a.name}">\n${a.text}\n</file>`)
        .join("\n\n");
      const text = fileText ? `${fileText}\n\n${m.content}` : m.content;

      if (images.length) {
        return {
          role: m.role,
          content: [{ type: "text", text }, ...images],
        };
      }
      return { role: m.role, content: text };
    });
}

/**
 * What a status code means for the person reading it.
 *
 * A bare "HTTP 405" says nothing useful: it is not their fault, it does not say
 * what to do, and it looks like a bug in the app rather than an answer from the
 * server. Each entry states the likely cause and the next step.
 */
function explainStatus(status: number, statusText: string): string {
  const known: Record<number, string> = {
    400: "The provider rejected the request. Check the model name in Settings — a model that does not exist is the usual cause.",
    401: "That API key was not accepted. Open Settings and paste it again — keys are per provider, so make sure it matches the one selected.",
    402: "This account is out of credit with the provider. Top it up, or switch to another provider in Settings.",
    403: "The provider refused this request. The key may be missing a permission, or the model may not be enabled for it.",
    404: "The endpoint was not found. Check the base URL and the model name in Settings.",
    405: "The provider does not accept this kind of request at that address. If you are on a custom endpoint, check its base URL — it usually needs the full path (for example /v1/chat/completions).",
    413: "The conversation is too large for this model. Start a new chat, or lower the history limit in Settings.",
    422: "The provider could not use the request as sent. Try a different model, or send a shorter message.",
    429: "Too many requests, or the rate limit was hit. Wait a few seconds and try again.",
    500: "The provider had an internal error. This is on their side — try again in a moment.",
    502: "The provider's gateway failed. Try again in a moment.",
    503: "The provider is temporarily unavailable or overloaded. Try again shortly.",
    504: "The provider took too long to answer. Try again, or pick a faster model.",
  };
  if (known[status]) return known[status];
  if (status >= 500) return `The provider failed (${status} ${statusText}). Try again in a moment.`;
  return `The provider refused the request (${status} ${statusText}).`;
}

/**
 * Read the budget headers the proxy sends on every response.
 *
 * Absent headers are the normal case — a user's own key comes from a provider
 * that never sends them — so a missing value is "nothing to say", not zero. That
 * distinction matters: treating absent as 0 would show "0 of 60 left" to someone
 * on their own OpenAI key.
 */
function reportRateLimit(res: Response, h: StreamHandlers): void {
  if (!h.onRateLimit) return;
  const raw = res.headers.get("x-ratelimit-remaining");
  if (raw === null) return;
  const remaining = Number(raw);
  if (!Number.isFinite(remaining)) return;
  const limit = Number(res.headers.get("x-ratelimit-limit") ?? 0) || 0;
  const resetSeconds = Number(res.headers.get("x-ratelimit-reset") ?? 0);
  h.onRateLimit({
    remaining,
    limit,
    resetAt: Number.isFinite(resetSeconds) && resetSeconds > 0 ? resetSeconds * 1000 : null,
  });
}

async function readError(res: Response): Promise<string> {
  let body = "";
  try {
    body = await res.text();
  } catch {
    /* the body is optional; the status is the real information */
  }

  // A provider's own wording is usually the most specific thing available, so
  // it wins when there is any.
  let detail = "";
  let code = "";
  try {
    const json = JSON.parse(body);
    detail = String(json?.error?.message ?? json?.error ?? json?.message ?? "").trim();
    if (typeof json?.error === "object" && !json?.error?.message) detail = "";
    code = String(json?.code ?? "");
  } catch {
    detail = body.trim().slice(0, 300);
  }

  // The River proxy's own refusal already says what to do; a generic
  // "the key may be missing a permission" after it only confuses.
  if (code === "not_allowed" && detail) return detail;

  const explanation = explainStatus(res.status, res.statusText);
  // Some servers answer with the status and nothing else; do not print "405" as
  // if it were a message.
  if (!detail || /^d{3}(s|$)/.test(detail)) return explanation;
  return `${detail} — ${explanation}`;
}

/**
 * Split an SSE stream into event payloads.
 *
 * A consumer that stops early (the derailed-reply detector) needs the
 * connection actually closed, not just ignored: leaving it open lets the model
 * keep generating, and those tokens are billed whether or not anyone reads
 * them. The finally block cancels when the loop was left unfinished, and only
 * releases the lock when the stream ended on its own.
 */
async function* sseEvents(res: Response, signal: AbortSignal): AsyncGenerator<string> {
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let finished = false;
  try {
    while (true) {
      if (signal.aborted) return;
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let idx: number;
      while ((idx = buffer.indexOf("\n\n")) !== -1) {
        const chunk = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 2);
        for (const line of chunk.split("\n")) {
          const trimmed = line.trim();
          if (trimmed.startsWith("data:")) {
            yield trimmed.slice(5).trim();
          }
        }
      }
    }
    finished = true;
  } finally {
    if (finished) reader.releaseLock();
    else await reader.cancel().catch(() => {});
  }
}

/**
 * The Agent provider runs Codex on the tall-fox VM (workspace, file edits,
 * shell) through the broker's POST /v1/agent/run. It is not a
 * chat-completions endpoint: it takes one prompt string and returns the
 * agent's full result plus the tool events. No streaming — the agent runs
 * to completion, then the result arrives in one go. The user can abort
 * with the stop button while it runs.
 */
async function streamAgent(req: ChatRequest, h: StreamHandlers, key: string): Promise<void> {
  // The broker token is the Agent key. Fall back to the Custom key (same
  // value) so the user does not have to paste it twice.
  const token = key || (req.settings.keys["custom"] ?? "").trim();
  if (!token) {
    h.onError("Add the broker token in Settings → Agent first. It is the same token as the Custom endpoint.");
    h.onDone("error");
    return;
  }
  // Build one prompt from the system prompt + the visible history, with
  // role labels. Use the raw messages (not the slimmed API copy) so file
  // attachments reach the agent in full.
  const lines: string[] = [];
  if (req.systemPrompt) lines.push(`System: ${req.systemPrompt}`);
  for (const m of req.messages) {
    if (m.error) continue;
    const fileText = (m.attachments ?? [])
      .filter((a) => a.text)
      .map((a) => `<file name="${a.name}">\n${a.text}\n</file>`)
      .join("\n\n");
    const text = (m.content || "").trim();
    const body = fileText ? (text ? `${fileText}\n\n${text}` : fileText) : text;
    if (!body) continue;
    lines.push(`${m.role === "assistant" ? "Assistant" : "User"}: ${body}`);
  }
  const prompt = lines.join("\n\n");
  const provider = providerFor(req.settings);
  let res: Response;
  try {
    res = await fetch(provider.baseUrl, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ prompt, token, model: req.model }),
      signal: req.signal,
    });
  } catch (err) {
    if (req.signal.aborted) {
      h.onDone("aborted");
      return;
    }
    h.onError(
      `Network error reaching the agent.\nCheck your connection.\n\n${(err as Error).message}`,
    );
    return;
  }
  if (!res.ok) {
    h.onError(await readError(res));
    return;
  }
  let json: any;
  try {
    json = await res.json();
  } catch {
    h.onError("The agent returned something unreadable. Try again.");
    return;
  }
  if (!json.ok) {
    h.onError(json.error || "The agent failed.");
    return;
  }
  // Hand the tool-call events to the UI first, so the cards render above the
  // final answer — the order the agent actually did them in.
  h.onAgentEvents?.(
    normalizeAgentEvents(json.events),
    typeof json.workspace === "string" ? json.workspace : undefined,
  );
  h.onDelta(json.result || "");
  h.onDone("stop");
}

export async function streamChat(req: ChatRequest, h: StreamHandlers): Promise<void> {
  const provider = providerFor(req.settings);
  const key = apiKeyFor(req.settings);
  // The agent is not a chat-completions endpoint — handle it first and return.
  if (provider.id === "agent") {
    await streamAgent(req, h, key);
    return;
  }
  const messages = toApiMessages(req.messages, provider, req.settings.historyLimit);

  let url: string;
  let headers: Record<string, string>;
  let body: unknown;

  // The River proxy spends a real balance, so it refuses anonymous calls.
  // Send the signed-in user's token; if there is none, say so plainly instead
  // of letting the request look like a network failure.
  if (provider.id === "river") {
    const stored = loadSession();
    const session = stored ? await ensureFresh(stored) : null;
    if (!session || !session.access_token) {
      h.onError(
        "River runs on a shared test balance, so it needs an account. Use “Sign in” at the bottom of the sidebar, then send again.",
      );
      h.onDone("error");
      return;
    }
    req.authorization = "Bearer " + session.access_token;
  }

  // Xingchi is BYOK behind our proxy: the proxy verifies the signed-in user
  // (so it is not an open relay) and forwards the user's own Xingchi key.
  // Send the session token the same way River does; the key travels in its
  // own header further down. Refuse early without a key rather than spending
  // a rate-limit hit on a request that cannot succeed.
  if (provider.id === "xingchi") {
    const stored = loadSession();
    const session = stored ? await ensureFresh(stored) : null;
    if (!session || !session.access_token) {
      h.onError(
        "Xingchi uses your own API key, so it needs an account. Use “Sign in” at the bottom of the sidebar, then send again.",
      );
      h.onDone("error");
      return;
    }
    if (!key) {
      h.onError("Add your Xingchi API key in Settings → Xingchi first.");
      h.onDone("error");
      return;
    }
    req.authorization = "Bearer " + session.access_token;
  }

  if (provider.protocol === "anthropic") {
    url = `${provider.baseUrl.replace(/\/$/, "")}/v1/messages`;
    headers = {
      "content-type": "application/json",
      "anthropic-version": "2023-06-01",
      "anthropic-dangerous-direct-browser-access": "true",
    };
    if (key) headers["x-api-key"] = key;
    body = {
      model: req.model,
      max_tokens: req.settings.maxTokens,
      temperature: req.settings.temperature,
      stream: req.settings.streaming,
      system: req.systemPrompt || undefined,
      messages,
    };
  } else {
    const base = provider.baseUrl.replace(/\/$/, "");
    url = provider.exactPath ? base : `${base}/v1/chat/completions`;
    headers = { "content-type": "application/json" };
    if (key) headers.authorization = `Bearer ${key}`;
    if (req.authorization) headers.authorization = req.authorization;
    // The Xingchi key travels in its own header: Authorization already
    // carries the Supabase session token the proxy verifies, and the proxy
    // forwards this key to Xingchi. The two must never be confused.
    if (provider.id === "xingchi" && key) headers["x-xingchi-key"] = key;
    body = {
      model: modelForProvider(req.settings, req.model),
      temperature: req.settings.temperature,
      max_tokens: req.settings.maxTokens,
      stream: req.settings.streaming,
      stream_options: req.settings.streaming ? { include_usage: true } : undefined,
      /*
       * Only sent when the model declares support. An unsupported
       * reasoning_effort can make some providers reject the whole request, so
       * silence is safer than optimism.
       */
      reasoning_effort: req.settings.effort?.[req.model]
        ? effortValue(req.model, req.settings.effort[req.model]!)
        : undefined,
      messages: [
        ...(req.systemPrompt ? [{ role: "system", content: req.systemPrompt }] : []),
        ...messages,
      ],
    };
  }

  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: req.signal,
    });
  } catch (err) {
    if (req.signal.aborted) {
      h.onDone("aborted");
      return;
    }
    h.onError(
      `Network error reaching ${url}.\n${
        provider.id === "ollama"
          ? "Is Ollama running? Start it with `ollama serve` and allow CORS with OLLAMA_ORIGINS=*"
          : "Check the base URL, your connection, and any CORS restrictions."
      }\n\n${(err as Error).message}`,
    );
    return;
  }

  if (!res.ok) {
    /*
     * A 429 from the proxy carries the real wait in `retry-after`. The generic
     * copy used to say "wait a few seconds" while the server was saying "56
     * minutes", and the person reading it had no way to know which was true.
     * Report the server's number and keep the budget visible while doing it.
     */
    reportRateLimit(res, h);
    if (res.status === 429) {
      const seconds = Number(res.headers.get("retry-after") || 0);
      const wait =
        seconds > 0
          ? seconds < 90
            ? `Try again in ${seconds} seconds.`
            : `Try again in about ${Math.ceil(seconds / 60)} minutes.`
          : "Try again later.";
      /*
       * The body's own wording is more specific when it exists (the proxy names
       * the hourly limit), so prefer it and use the header only to fill the gap.
       */
      const detail = await readError(res);
      h.onError(detail || wait);
      return;
    }
    h.onError(await readError(res));
    return;
  }

  /* Success carries the budget too, so the counter can tick down as you chat. */
  reportRateLimit(res, h);

  // Non-streaming path
  if (!req.settings.streaming) {
    const json = await res.json();
    if (provider.protocol === "anthropic") {
      const text = (json.content ?? [])
        .filter((b: { type: string }) => b.type === "text")
        .map((b: { text: string }) => b.text)
        .join("");
      if (!text.trim()) {
        // A 200 with no text is an error, not an empty answer.
        console.warn("[nocturne] empty non-streaming reply from model", { model: req.model, protocol: "anthropic" });
        h.onError("Model mengembalikan balasan kosong. Coba lagi.");
        h.onDone("error");
      } else {
        h.onDelta(text);
        const usage: Usage = {
          inputTokens: json.usage?.input_tokens ?? 0,
          outputTokens: json.usage?.output_tokens ?? 0,
          costUsd: priceFor(req.model, json.usage?.input_tokens ?? 0, json.usage?.output_tokens ?? 0),
        };
        h.onUsage(usage);
        h.onDone(json.stop_reason);
      }
    } else {
      const choice = json.choices?.[0];
      const message = choice?.message ?? {};
      // content can be a string or a parts array; DeepSeek also answers
      // through reasoning_content, and some models answer with native tool
      // calls instead of text. Any of those beats an empty reply.
      const content = message.content;
      let text = "";
      if (typeof content === "string") text = content;
      else if (Array.isArray(content)) {
        text = content
          .map((part: { text?: string } | string) => (typeof part === "string" ? part : (part?.text ?? "")))
          .join("");
      }
      if (!text.trim() && typeof message.reasoning_content === "string") {
        text = message.reasoning_content;
      }
      if (!text.trim() && Array.isArray(message.tool_calls)) {
        const knownTools = ["list_files", "read_file", "write_file", "edit_file", "delete_file", "web_fetch", "deploy"];
        const fences = message.tool_calls
          .filter((call: { function?: { name?: string } }) => knownTools.includes(call?.function?.name ?? ""))
          .map((call: { function?: { name?: string; arguments?: string | Record<string, unknown> } }) => {
            let args: Record<string, unknown> = {};
            try {
              args = typeof call.function?.arguments === "string" ? JSON.parse(call.function.arguments) : (call.function?.arguments ?? {});
            } catch {
              args = {};
            }
            return "```json\n" + JSON.stringify({ tool: call.function?.name, ...args }) + "\n```";
          });
        if (fences.length > 0) text = fences.join("\n");
      }
      if (!text.trim()) {
        // No choices, no content, no reasoning, no usable tool call: this
        // is an error, not an empty answer.
        console.warn("[nocturne] empty non-streaming reply from model", { model: req.model, hasChoices: Array.isArray(json.choices) && json.choices.length > 0 });
        h.onError("Model mengembalikan balasan kosong. Coba lagi.");
        h.onDone("error");
      } else {
        h.onDelta(text);
        const usage: Usage = {
          inputTokens: json.usage?.prompt_tokens ?? 0,
          outputTokens: json.usage?.completion_tokens ?? 0,
          costUsd: priceFor(req.model, json.usage?.prompt_tokens ?? 0, json.usage?.completion_tokens ?? 0),
        };
        h.onUsage(usage);
        h.onDone(choice?.finish_reason);
      }
    }
    return;
  }

  // Streaming — the whole SSE read is guarded so an abort mid-stream
  // (or a body error) never escapes as an unhandled rejection.
  let inputTokens = 0;
  let outputTokens = 0;
  let stopReason: string | undefined;
  const finish = (reason?: string) => {
    h.onUsage({ inputTokens, outputTokens, costUsd: priceFor(req.model, inputTokens, outputTokens) });
    h.onDone(reason);
  };

  try {
    for await (const data of sseEvents(res, req.signal)) {
      if (req.signal.aborted) break;
      if (!data || data === "[DONE]") continue;
      let evt: Record<string, any>;
      try {
        evt = JSON.parse(data);
      } catch {
        continue;
      }

      if (provider.protocol === "anthropic") {
        switch (evt.type) {
          case "message_start":
            inputTokens = evt.message?.usage?.input_tokens ?? 0;
            break;
          case "content_block_delta":
            if (evt.delta?.type === "text_delta" && evt.delta.text) h.onDelta(evt.delta.text);
            break;
          case "message_delta":
            if (evt.usage?.output_tokens) outputTokens = evt.usage.output_tokens;
            if (evt.delta?.stop_reason) stopReason = evt.delta.stop_reason;
            break;
          case "error":
            h.onError(evt.error?.message ?? "Stream error");
            return;
        }
      } else {
        if (evt.usage) {
          inputTokens = evt.usage.prompt_tokens ?? inputTokens;
          outputTokens = evt.usage.completion_tokens ?? outputTokens;
        }
        const choice = evt.choices?.[0];
        const delta = choice?.delta?.content;
        if (typeof delta === "string" && delta) h.onDelta(delta);
        if (choice?.finish_reason) stopReason = choice.finish_reason;
        if (evt.error) {
          h.onError(evt.error.message ?? "Stream error");
          return;
        }
      }
    }
  } catch (err) {
    if (req.signal.aborted) {
      finish("aborted");
      return;
    }
    h.onError(`Stream interrupted: ${(err as Error).message}`);
    return;
  }

  finish(req.signal.aborted ? "aborted" : stopReason);
}

export async function listOllamaModels(baseUrl: string): Promise<string[]> {
  const res = await fetch(`${baseUrl.replace(/\/$/, "")}/api/tags`);
  if (!res.ok) throw new Error(explainStatus(res.status, res.statusText));
  const json = await res.json();
  return (json.models ?? []).map((m: { name: string }) => m.name);
}

/**
 * Ask an OpenAI-compatible endpoint for its model ids. Works for vLLM, LiteLLM,
 * OpenRouter and most gateways. A custom endpoint that does not expose
 * /v1/models is not an error worth blocking on, so callers treat a throw as
 * "list them by hand".
 */
export async function listOpenAiModels(baseUrl: string, key: string): Promise<string[]> {
  const url = `${baseUrl.replace(/\/$/, "")}/v1/models`;
  let res: Response;
  try {
    res = await fetch(url, {
      headers: key ? { authorization: `Bearer ${key}` } : undefined,
    });
  } catch {
    // Almost always CORS: the endpoint answered, the browser refused to hand
    // us the body. Say so, because "failed to fetch" sends people hunting for
    // a bug in their URL.
    throw new Error(
      "Could not reach this endpoint from the browser. It may not allow cross-origin (CORS) requests. Use a gateway that sends access-control-allow-origin, or a server you control.",
    );
  }
  if (!res.ok) throw new Error(explainStatus(res.status, res.statusText));
  const json = await res.json();
  const ids = (json.data ?? json.models ?? []) as { id?: string; name?: string }[];
  return ids.map((m) => m.id ?? m.name ?? "").filter(Boolean);
}
