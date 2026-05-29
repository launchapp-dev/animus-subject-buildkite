# animus-subject-buildkite

Buildkite build subject backend for Animus.

## Install

```bash
animus plugin install launchapp-dev/animus-subject-buildkite --signature-policy strict
```

## Configuration

Required environment:

- `BUILDKITE_TOKEN`
- `BUILDKITE_ORG`
- `BUILDKITE_PIPELINE`

Optional environment:

- `BUILDKITE_BASE_URL` defaults to `https://api.buildkite.com/v2`.
- `BUILDKITE_WEB_URL` is used to derive URLs when API responses omit `web_url`.
- `BUILDKITE_BRANCH` filters list calls and is the default branch for create calls.
- `BUILDKITE_DEFAULT_COMMIT` defaults to `HEAD` for create calls.
- `BUILDKITE_QUERY` applies a local text query to list calls.

## Subject Kind

This plugin serves `buildkite.build` subjects. Subject ids are shaped as:

```text
buildkite.build:42
```

The plugin lists, reads, triggers, rebuilds, and cancels Buildkite builds.
Build metadata, branch, commit, source, pipeline data, creator data, pull
request data, and jobs are preserved in `custom`.
