import { describe, expect, it } from "vitest";
import { assigneeFromBuild, createPayload, labelsFromBuild, listParams, matchesFilters, nextCursor, normalizeApiBaseUrl, normalizeWebBaseUrl, parseBuildId, priorityFromBuild, statusFromBuild, subjectFromBuild, toIso } from "./index.js";

const config = {
  apiBaseUrl: "https://api.buildkite.com/v2",
  webBaseUrl: "https://buildkite.com",
  token: "token",
  org: "launchapp",
  pipeline: "animus",
  branch: "main",
  defaultCommit: "HEAD",
  query: "strict install",
};

const build = {
  id: "f62a1b4d-10f9-4790-bc1c-e2c3a0c80983",
  graphql_id: "graphql-build",
  url: "https://api.buildkite.com/v2/organizations/launchapp/pipelines/animus/builds/42",
  web_url: "https://buildkite.com/launchapp/animus/builds/42",
  number: 42,
  state: "running",
  blocked: false,
  message: "Strict install smoke test",
  commit: "abcdef1234567890",
  branch: "main",
  source: "api",
  creator: {
    name: "Sam",
    email: "sam@example.test",
  },
  jobs: [{ id: "job-1", name: "test", state: "running" }],
  meta_data: { release: "v0.1.0" },
  created_at: "2026-01-01T00:00:00Z",
  scheduled_at: "2026-01-01T00:00:00Z",
  started_at: "2026-01-01T00:01:00Z",
  finished_at: null,
  pipeline: { slug: "animus", name: "Animus" },
};

describe("Buildkite build subject mapping", () => {
  it("normalizes URLs and parses ids", () => {
    expect(normalizeApiBaseUrl()).toBe("https://api.buildkite.com/v2");
    expect(normalizeApiBaseUrl("https://buildkite.test/api")).toBe("https://buildkite.test/api/v2");
    expect(normalizeApiBaseUrl("https://buildkite.test/api/v2/")).toBe("https://buildkite.test/api/v2");
    expect(normalizeWebBaseUrl("https://buildkite.test/")).toBe("https://buildkite.test");
    expect(parseBuildId("buildkite.build:42")).toBe("42");
    expect(parseBuildId("#42")).toBe("42");
    expect(() => parseBuildId("buildkite.build:uuid")).toThrow(/expected id/);
  });

  it("maps statuses, labels, assignee, and priority", () => {
    expect(statusFromBuild(build)).toBe("in-progress");
    expect(statusFromBuild({ ...build, state: "scheduled" })).toBe("ready");
    expect(statusFromBuild({ ...build, state: "blocked", blocked: true })).toBe("blocked");
    expect(statusFromBuild({ ...build, state: "passed", finished_at: "2026-01-01T00:03:00Z" })).toBe("done");
    expect(statusFromBuild({ ...build, state: "failed", finished_at: "2026-01-01T00:03:00Z" })).toBe("cancelled");
    expect(labelsFromBuild(config, build)).toEqual(["animus", "Animus", "running", "main", "api", "Sam", "sam@example.test"]);
    expect(assigneeFromBuild(build)).toBe("sam@example.test");
    expect(priorityFromBuild(build)).toBe(3);
  });

  it("builds list and create payloads", () => {
    expect(listParams(config, { limit: 250, cursor: "2" })).toEqual({ page: "2", per_page: "100", branch: "main" });
    expect(createPayload(config, {
      kind: "buildkite.build",
      title: "Trigger release",
      description: "ignored",
      status: "ready",
      custom: {
        branch: "release",
        commit: "abc123",
        author_name: "Sam",
        author_email: "sam@example.test",
        env: { RELEASE: "true", COUNT: 2 },
        meta_data: { source: "animus" },
        ignore_pipeline_branch_filters: true,
      },
    })).toEqual({
      commit: "abc123",
      branch: "release",
      message: "Trigger release",
      author: { name: "Sam", email: "sam@example.test" },
      env: { RELEASE: "true", COUNT: "2" },
      meta_data: { source: "animus" },
      ignore_pipeline_branch_filters: true,
    });
  });

  it("applies filters, dates, and pagination", () => {
    expect(toIso("2026-01-01T00:00:00Z")).toBe("2026-01-01T00:00:00.000Z");
    expect(matchesFilters(config, build, { labels_all: ["Animus"], assignee: ["sam@example.test"] })).toBe(true);
    expect(matchesFilters(config, build, { labels_all: ["release"] })).toBe(false);
    expect(matchesFilters(config, build, { status: ["ready"] })).toBe(false);
    expect(matchesFilters(config, build, { updated_since: "2026-02-01T00:00:00.000Z" })).toBe(false);
    expect(nextCursor({ limit: 2, cursor: "4" }, [build, { ...build, number: 43 }])).toBe("5");
    expect(nextCursor({ limit: 2 }, [build])).toBeNull();
  });

  it("emits required Animus subject fields", () => {
    expect(subjectFromBuild(config, build)).toMatchObject({
      id: "buildkite.build:42",
      kind: "buildkite.build",
      title: "Build #42: Strict install smoke test",
      description: "main @ abcdef123456",
      assignee: "sam@example.test",
      native_status: "running",
      status: "in-progress",
      priority: 3,
      labels: ["animus", "Animus", "running", "main", "api", "Sam", "sam@example.test"],
      url: "https://buildkite.com/launchapp/animus/builds/42",
    });
  });
});
