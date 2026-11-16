---
name: orca-factory
description: >-
  Super-factory capability modules through Orca's CLI: images, cards, charts,
  documents, speech, music, subtitles, ASR, video editing and rendering,
  profiles, assets, templates, planning, trends, RSS/news, publishing
  preparation and analytics. Use when a task needs one of these operations,
  when a workflow or skill names a factory operation, or when asked what the
  factory can do. The same operations serve every Agent system, workshop and
  workflow.
---

# Orca factory

`ORCA` is a placeholder for the executable you resolved in the stub; substitute it before running.

Factory operations run inside the Studio host with its configured tools, credentials and
workspace boundaries. Call them through `ORCA factory`; never run the bundled Python modules
directly and never pass keys, endpoints or executables in the input.

## Find the operation

```bash
ORCA factory operations --json
ORCA factory operations --prefix video. --json
```

Each entry has `operation`, `access` (`read` or `write`) and the host method. Names are
`<namespace>.<action>`, for example `charts.render`, `tts.run`, `asr.run`, `image.resize`,
`profiles.list`.

## Call it

Write the request to a JSON file in the workspace, then call:

```bash
ORCA factory call --input request.json --json
ORCA factory call --operation charts.render --input chart-fields.json --json
```

The request object carries `operation` plus its fields, for example
`{"operation":"charts.render","inputPath":"chart.json","outputPath":"outputs/chart.png"}`.
With `--operation`, the file may omit `operation`.

- The workspace is the current directory unless `--workspace <path>` is given. Paths inside
  the input are workspace-relative; outputs never overwrite existing files.
- When a workflow or task hands you a request file, pass that file unchanged with `--input`.
  Do not retype, re-encode or "fix" a provided request.
- `--input -` reads the JSON object from stdin. Omit `--input` for operations without fields.

## Results

On success the command prints the module result: `module`, `workspace`, `sourceHashes` and
`value`, where `value` holds the operation result with real output paths and production
records. On failure it prints `{ok: false, code, error}` and exits non-zero:
report it as a failure, keep the original inputs, and do not retry in a loop or substitute
an invented result. A schema rejection names the invalid field; correct only that field.

Long operations (video, speech, music) can take minutes; wait for the command to finish.
Missing host tools or credentials are reported as failures; tell the user what is missing.

## Python environment

Factory modules run in a Python environment that Studio manages per host:

```bash
ORCA factory runtime status --json
```

`ready` or `override` means modules can run. When it reports `missing` or `failed`, tell the
user; install only when they ask, because it downloads several hundred megabytes:
`ORCA factory runtime install --json`.
