import { definePlugin, PluginKind, type Subject, type SubjectBackend, type SubjectCreateRequest, type SubjectListParams, type SubjectPatch, type SubjectStatus } from "@launchapp-dev/animus-plugin-sdk";

const NAME = "animus-subject-buildkite";
const VERSION = "0.1.0";
const SUBJECT_KIND = "buildkite.build";

interface Config {
  apiBaseUrl: string;
  webBaseUrl: string;
  token: string;
  org: string;
  pipeline: string;
  branch?: string;
  defaultCommit: string;
  query?: string;
}

interface BuildkiteCreator {
  id?: string;
  name?: string;
  email?: string;
  login?: string;
  avatar_url?: string;
  created_at?: string;
}

interface BuildkitePipeline {
  id?: string;
  slug?: string;
  name?: string;
  url?: string;
  web_url?: string;
}

interface BuildkiteJob {
  id?: string;
  type?: string;
  name?: string;
  step_key?: string;
  state?: string;
  web_url?: string;
  log_url?: string;
  raw_log_url?: string;
  exit_status?: number | null;
  soft_failed?: boolean;
}

interface BuildkiteBuild {
  id: string;
  graphql_id?: string;
  url?: string;
  web_url?: string;
  number: number;
  state?: string;
  blocked?: boolean;
  message?: string;
  commit?: string;
  branch?: string;
  tag?: string;
  env?: Record<string, unknown>;
  source?: string;
  creator?: BuildkiteCreator | null;
  jobs?: BuildkiteJob[];
  meta_data?: Record<string, unknown>;
  pull_request?: unknown;
  rebuilt_from?: unknown;
  pipeline?: BuildkitePipeline;
  cancel_reason?: string | null;
  created_at?: string;
  scheduled_at?: string;
  started_at?: string | null;
  finished_at?: string | null;
}

type ListResponse = BuildkiteBuild[];

function optionalEnv(name: string): string | undefined {
  const raw = process.env[name]?.trim();
  return raw === "" ? undefined : raw;
}

function normalizeApiBaseUrl(raw?: string): string {
  const value = (raw ?? "https://api.buildkite.com/v2").replace(/\/+$/, "");
  return /\/v2$/i.test(value) ? value : `${value}/v2`;
}

function normalizeWebBaseUrl(raw?: string): string {
  return (raw ?? "https://buildkite.com").replace(/\/+$/, "");
}

function readConfig(): Config {
  const token = optionalEnv("BUILDKITE_TOKEN");
  const org = optionalEnv("BUILDKITE_ORG");
  const pipeline = optionalEnv("BUILDKITE_PIPELINE");
  if (!token) throw new Error("BUILDKITE_TOKEN is required");
  if (!org) throw new Error("BUILDKITE_ORG is required");
  if (!pipeline) throw new Error("BUILDKITE_PIPELINE is required");
  return {
    apiBaseUrl: normalizeApiBaseUrl(optionalEnv("BUILDKITE_BASE_URL")),
    webBaseUrl: normalizeWebBaseUrl(optionalEnv("BUILDKITE_WEB_URL")),
    token,
    org,
    pipeline,
    branch: optionalEnv("BUILDKITE_BRANCH"),
    defaultCommit: optionalEnv("BUILDKITE_DEFAULT_COMMIT") ?? "HEAD",
    query: optionalEnv("BUILDKITE_QUERY"),
  };
}

function encodeSegment(value: string | number): string {
  return encodeURIComponent(String(value));
}

function buildsPath(config: Config): string {
  return `/organizations/${encodeSegment(config.org)}/pipelines/${encodeSegment(config.pipeline)}/builds`;
}

function buildId(number: number | string): string {
  return `${SUBJECT_KIND}:${number}`;
}

function parseBuildId(id: string): string {
  const raw = id.startsWith(`${SUBJECT_KIND}:`) ? id.slice(`${SUBJECT_KIND}:`.length) : id;
  const normalized = raw.replace(/^#/, "");
  if (/^\d+$/.test(normalized)) return normalized;
  throw new Error(`expected id '${SUBJECT_KIND}:<build-number>', got '${id}'`);
}

function toIso(value: string | null | undefined): string | undefined {
  if (!value) return undefined;
  const millis = Date.parse(value);
  return Number.isFinite(millis) ? new Date(millis).toISOString() : undefined;
}

function compact(body: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(body).filter(([, value]) => value !== undefined));
}

function objectValue(value: unknown): Record<string, unknown> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  return value as Record<string, unknown>;
}

function stringValue(value: unknown): string | undefined {
  if (typeof value === "string" && value.trim()) return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return undefined;
}

function booleanValue(value: unknown): boolean | undefined {
  return typeof value === "boolean" ? value : undefined;
}

function scalarRecord(value: unknown): Record<string, string> | undefined {
  const input = objectValue(value);
  if (!input) return undefined;
  const output: Record<string, string> = {};
  for (const [key, raw] of Object.entries(input)) {
    if (raw === null || raw === undefined) continue;
    if (typeof raw === "string" || typeof raw === "number" || typeof raw === "boolean") output[key] = String(raw);
  }
  return Object.keys(output).length > 0 ? output : undefined;
}

function authorPayload(custom: Record<string, unknown>): Record<string, string> | undefined {
  const author = objectValue(custom.author);
  const name = stringValue(author?.name) ?? stringValue(custom.author_name);
  const email = stringValue(author?.email) ?? stringValue(custom.author_email);
  return name && email ? { name, email } : undefined;
}

function createPayload(config: Config, params: SubjectCreateRequest): Record<string, unknown> {
  const custom = params.custom ?? {};
  return compact({
    commit: stringValue(custom.commit) ?? config.defaultCommit,
    branch: stringValue(custom.branch) ?? config.branch ?? "main",
    message: stringValue(custom.message) ?? params.title,
    author: authorPayload(custom),
    env: scalarRecord(custom.env),
    meta_data: objectValue(custom.meta_data),
    clean_checkout: booleanValue(custom.clean_checkout),
    ignore_pipeline_branch_filters: booleanValue(custom.ignore_pipeline_branch_filters),
    pull_request_id: stringValue(custom.pull_request_id),
    pull_request_base_branch: stringValue(custom.pull_request_base_branch),
    pull_request_repository: stringValue(custom.pull_request_repository),
    pull_request_labels: Array.isArray(custom.pull_request_labels) ? custom.pull_request_labels : undefined,
  });
}

function listParams(config: Config, params: SubjectListParams): Record<string, string | undefined> {
  const page = params.cursor && /^\d+$/.test(params.cursor) ? params.cursor : "1";
  return {
    page,
    per_page: String(Math.max(1, Math.min(params.limit ?? 100, 100))),
    branch: config.branch,
  };
}

function statusFromBuild(build: BuildkiteBuild): SubjectStatus {
  const state = (build.state ?? "").toLowerCase();
  if (build.blocked || state.includes("blocked")) return "blocked";
  if (["passed", "skipped"].includes(state)) return "done";
  if (["running", "failing", "assigned", "accepted"].includes(state)) return "in-progress";
  if (["creating", "scheduled", "pending", "waiting", "unblocked"].includes(state)) return "ready";
  if (["failed", "timed_out", "timing_out", "canceled", "cancelled", "canceling", "broken", "expired", "limited", "not_run", "waiting_failed", "unblocked_failed"].includes(state)) return "cancelled";
  return build.finished_at ? "done" : "ready";
}

function priorityFromBuild(build: BuildkiteBuild): number | undefined {
  const status = statusFromBuild(build);
  if (status === "blocked" || status === "cancelled") return 1;
  if (status === "in-progress") return 3;
  if (status === "done") return 5;
  return undefined;
}

function labelsFromBuild(config: Config, build: BuildkiteBuild): string[] {
  const labels = new Set<string>();
  for (const value of [
    config.pipeline,
    build.pipeline?.slug,
    build.pipeline?.name,
    build.state,
    build.branch,
    build.tag,
    build.source,
    build.creator?.name,
    build.creator?.email,
  ]) {
    if (value) labels.add(String(value));
  }
  const pullRequest = objectValue(build.pull_request);
  const prNumber = stringValue(pullRequest?.number) ?? stringValue(pullRequest?.id);
  if (prNumber) labels.add(`pr:${prNumber}`);
  return [...labels];
}

function assigneeFromBuild(build: BuildkiteBuild): string | undefined {
  return build.creator?.email ?? build.creator?.login ?? build.creator?.name;
}

function subjectUrl(config: Config, build: BuildkiteBuild): string {
  if (build.web_url) return build.web_url;
  return `${config.webBaseUrl}/${encodeSegment(config.org)}/${encodeSegment(config.pipeline)}/builds/${encodeSegment(build.number)}`;
}

function subjectFromBuild(config: Config, build: BuildkiteBuild): Subject {
  const created = toIso(build.created_at) ?? toIso(build.scheduled_at) ?? new Date().toISOString();
  const updated = toIso(build.finished_at) ?? toIso(build.started_at) ?? toIso(build.scheduled_at) ?? created;
  const commit = build.commit ? build.commit.slice(0, 12) : undefined;
  const title = build.message ? `Build #${build.number}: ${build.message}` : `Build #${build.number}`;
  return {
    id: buildId(build.number),
    kind: SUBJECT_KIND,
    title,
    description: [build.branch, commit].filter(Boolean).join(" @ ") || undefined,
    status: statusFromBuild(build),
    created_at: created,
    updated_at: updated,
    labels: labelsFromBuild(config, build),
    assignee: assigneeFromBuild(build),
    url: subjectUrl(config, build),
    native_status: build.state,
    priority: priorityFromBuild(build),
    custom: {
      buildkite_id: build.id,
      graphql_id: build.graphql_id,
      number: build.number,
      commit: build.commit,
      branch: build.branch,
      tag: build.tag,
      source: build.source,
      blocked: build.blocked,
      cancel_reason: build.cancel_reason,
      creator: build.creator,
      jobs: build.jobs,
      meta_data: build.meta_data,
      pull_request: build.pull_request,
      rebuilt_from: build.rebuilt_from,
      pipeline: build.pipeline,
      env: build.env,
      api_url: build.url,
    },
  };
}

function matchesFilters(config: Config, build: BuildkiteBuild, params: SubjectListParams): boolean {
  const subject = subjectFromBuild(config, build);
  if (config.query) {
    const needle = config.query.toLowerCase();
    const haystack = `${subject.title} ${subject.description ?? ""} ${(subject.labels ?? []).join(" ")}`.toLowerCase();
    if (!haystack.includes(needle)) return false;
  }
  if (params.status && params.status.length > 0 && !params.status.includes(subject.status)) return false;
  if (params.assignee && params.assignee.length > 0 && (!subject.assignee || !params.assignee.includes(subject.assignee))) return false;
  const labels = new Set(subject.labels ?? []);
  if (params.labels_all && !params.labels_all.every((label) => labels.has(label))) return false;
  if (params.labels_any && params.labels_any.length > 0 && !params.labels_any.some((label) => labels.has(label))) return false;
  if (params.updated_since && new Date(subject.updated_at) < new Date(params.updated_since)) return false;
  return true;
}

function nextCursor(params: SubjectListParams, result: ListResponse): string | null {
  const limit = Math.max(1, Math.min(params.limit ?? 100, 100));
  const page = params.cursor && /^\d+$/.test(params.cursor) ? Number(params.cursor) : 1;
  return result.length >= limit ? String(page + 1) : null;
}

function wantsCancel(patch: SubjectPatch): boolean {
  return patch.status === "cancelled" || patch.custom?.cancel === true;
}

function wantsRebuild(patch: SubjectPatch): boolean {
  return patch.custom?.rebuild === true;
}

function wantsRetryFailedJobs(patch: SubjectPatch): boolean {
  return patch.custom?.retry_failed_jobs === true;
}

class BuildkiteClient {
  constructor(private readonly config: Config) {}

  async request<T>(path: string, init: RequestInit = {}, params: Record<string, string | undefined> = {}): Promise<T> {
    const url = new URL(`${this.config.apiBaseUrl}${path}`);
    for (const [key, value] of Object.entries(params)) if (value !== undefined) url.searchParams.set(key, value);
    const headers = new Headers(init.headers);
    headers.set("Authorization", `Bearer ${this.config.token}`);
    headers.set("Accept", "application/json");
    if (init.body !== undefined && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
    const response = await fetch(url, { ...init, headers });
    const text = await response.text();
    if (!response.ok) throw new Error(`Buildkite API ${response.status} ${response.statusText}: ${text.slice(0, 500)}`);
    if (!text) return undefined as T;
    return JSON.parse(text) as T;
  }

  async list(params: SubjectListParams): Promise<ListResponse> {
    return this.request<ListResponse>(buildsPath(this.config), {}, listParams(this.config, params));
  }

  async get(number: string): Promise<BuildkiteBuild> {
    return this.request<BuildkiteBuild>(`${buildsPath(this.config)}/${encodeSegment(number)}`);
  }

  async create(params: SubjectCreateRequest): Promise<BuildkiteBuild> {
    return this.request<BuildkiteBuild>(buildsPath(this.config), {
      method: "POST",
      body: JSON.stringify(createPayload(this.config, params)),
    });
  }

  async cancel(number: string): Promise<BuildkiteBuild> {
    return this.request<BuildkiteBuild>(`${buildsPath(this.config)}/${encodeSegment(number)}/cancel`, { method: "PUT" });
  }

  async rebuild(number: string): Promise<BuildkiteBuild> {
    return this.request<BuildkiteBuild>(`${buildsPath(this.config)}/${encodeSegment(number)}/rebuild`, { method: "PUT" });
  }

  async retryFailedJobs(number: string, states?: string): Promise<BuildkiteBuild> {
    const body = states ? { states } : undefined;
    return this.request<BuildkiteBuild>(`${buildsPath(this.config)}/${encodeSegment(number)}/retry_failed_jobs`, {
      method: "PUT",
      body: body ? JSON.stringify(body) : undefined,
    });
  }

  async update(id: string, patch: SubjectPatch): Promise<BuildkiteBuild> {
    const number = parseBuildId(id);
    if (wantsCancel(patch)) return this.cancel(number);
    if (wantsRebuild(patch)) return this.rebuild(number);
    if (wantsRetryFailedJobs(patch)) return this.retryFailedJobs(number, stringValue(patch.custom?.retry_states));
    return this.get(number);
  }
}

function buildBackend(): SubjectBackend {
  let cached: { client: BuildkiteClient; config: Config } | null = null;
  const runtime = (): { client: BuildkiteClient; config: Config } => {
    if (!cached) {
      const config = readConfig();
      cached = { client: new BuildkiteClient(config), config };
    }
    return cached;
  };
  return {
    async list(params) {
      const { client, config } = runtime();
      const result = await client.list(params);
      const builds = result.filter((build) => matchesFilters(config, build, params));
      return {
        subjects: builds.map((build) => subjectFromBuild(config, build)),
        next_cursor: nextCursor(params, result),
        fetched_at: new Date().toISOString(),
      };
    },
    async get(params) {
      const { client, config } = runtime();
      return subjectFromBuild(config, await client.get(parseBuildId(params.id)));
    },
    async create(params) {
      const { client, config } = runtime();
      return subjectFromBuild(config, await client.create(params));
    },
    async update(params) {
      const { client, config } = runtime();
      return subjectFromBuild(config, await client.update(params.id, params.patch));
    },
    async status(params) {
      const { client, config } = runtime();
      const number = parseBuildId(params.id);
      const build = params.status === "cancelled" ? await client.cancel(number) : await client.get(number);
      return subjectFromBuild(config, build);
    },
    schema() {
      return {
        kinds: [SUBJECT_KIND],
        status_values: ["ready", "in-progress", "blocked", "done", "cancelled"],
        supports_watch: false,
        supports_create: true,
        supports_pagination: true,
        native_status_values: ["creating", "scheduled", "running", "failing", "passed", "failed", "blocked", "canceling", "canceled", "skipped", "not_run"],
        status_dispatch_hints: [
          { native_status: "scheduled", status: "ready" },
          { native_status: "running", status: "in-progress" },
          { native_status: "blocked", status: "blocked" },
          { native_status: "passed", status: "done" },
          { native_status: "canceled", status: "cancelled" },
          { native_status: "failed", status: "cancelled" },
        ],
        custom_fields: ["buildkite_id", "graphql_id", "number", "commit", "branch", "tag", "source", "blocked", "cancel_reason", "creator", "jobs", "meta_data", "pull_request", "rebuilt_from", "pipeline", "env", "api_url"],
      };
    },
    async health() {
      try {
        const { client } = runtime();
        await client.list({ limit: 1 });
        return { status: "healthy", uptime_ms: null, memory_usage_bytes: null, last_error: null };
      } catch (err) {
        return { status: "unhealthy", uptime_ms: null, memory_usage_bytes: null, last_error: String(err) };
      }
    },
  };
}

export { BuildkiteClient, assigneeFromBuild, createPayload, labelsFromBuild, listParams, matchesFilters, nextCursor, normalizeApiBaseUrl, normalizeWebBaseUrl, parseBuildId, priorityFromBuild, statusFromBuild, subjectFromBuild, toIso };

const plugin = definePlugin({
  kind: PluginKind.SubjectBackend,
  name: NAME,
  version: VERSION,
  description: "Buildkite builds subject backend plugin for Animus",
  subject_kinds: [SUBJECT_KIND],
  env_required: [
    { name: "BUILDKITE_TOKEN", description: "Buildkite REST API token with read_builds and optional write_builds scope.", required: true, sensitive: true },
    { name: "BUILDKITE_ORG", description: "Buildkite organization slug.", required: true },
    { name: "BUILDKITE_PIPELINE", description: "Buildkite pipeline slug.", required: true },
    { name: "BUILDKITE_BASE_URL", description: "Optional Buildkite API v2 base URL. Defaults to https://api.buildkite.com/v2.", required: false },
    { name: "BUILDKITE_WEB_URL", description: "Optional Buildkite web base URL used when API responses omit web_url.", required: false },
    { name: "BUILDKITE_BRANCH", description: "Optional branch filter for list calls and default branch for create calls.", required: false },
    { name: "BUILDKITE_DEFAULT_COMMIT", description: "Optional default commit for create calls. Defaults to HEAD.", required: false },
    { name: "BUILDKITE_QUERY", description: "Optional local text query applied to list calls.", required: false },
  ],
  impl: buildBackend(),
});

function isDirectRun(): boolean {
  const entry = process.argv[1] ?? "";
  return entry.endsWith("index.cjs") || entry.endsWith("index.js") || entry.endsWith(NAME);
}

if (isDirectRun()) {
  plugin.run().catch((err) => {
    process.stderr.write(`[${NAME}] fatal: ${String(err)}\n`);
    process.exit(1);
  });
}
