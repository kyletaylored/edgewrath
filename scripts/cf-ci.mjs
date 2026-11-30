#!/usr/bin/env node
// Workers Builds wrapper: runs one build or deploy command and reports it to Datadog CI Visibility.
//
//   node ../../scripts/cf-ci.mjs <service> <step> [--final] -- <command...>
//
// Each Worker's package.json has cf:build / cf:deploy / cf:preview scripts that call this, and the Workers Builds
// settings (see "Workers Builds" in CLAUDE.md) run those scripts. One Cloudflare build is one Datadog pipeline
// (`<service> deploy` on main, `<service> preview` elsewhere) with one job and a step per command. The build and
// deploy commands run as separate processes in the same container, so the pipeline id and start time are kept in a
// temp file between them. `--final` marks the last command, which closes the job and pipeline; a failing command
// closes them as errors whether or not it is final. A successful production deploy also sends a DORA deployment.
//
// Needs DD_API_KEY in the Worker's build variables (DD_SITE defaults to datadoghq.com). Without it the command
// still runs and nothing is reported. Reporting never fails a build: only the wrapped command's exit code counts.
// No dependencies: Workers Builds runs this before or without the workspace's own packages.

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const PRODUCTION_BRANCH = "main";

const argv = process.argv.slice(2);
const sep = argv.indexOf("--");
const [service, stepName] = argv;
const final = argv.slice(0, sep).includes("--final");
const command = sep >= 0 ? argv.slice(sep + 1).join(" ") : "";
if (!service || !stepName || !command) {
  console.error("usage: cf-ci.mjs <service> <step> [--final] -- <command...>");
  process.exit(2);
}

const DD_KEY = process.env.DD_API_KEY;
const DD_SITE = process.env.DD_SITE ?? process.env.DATADOG_SITE ?? "datadoghq.com";

const git = gitInfo();
const production = git.branch === PRODUCTION_BRANCH;
const pipelineName = `${service} ${production ? "deploy" : "preview"}`;
// Workers Builds has no build-URL variable, and the API rejects events without a valid url.
const url = `${git.repository_url}/commit/${git.sha}`;

const stateFile = join(tmpdir(), `edgewrath-ci-${service}-${git.sha.slice(0, 12)}.json`);
const state = loadState();
const jobId = `${state.pipelineId}-job`;
const jobName = production ? "deploy" : "preview";

if (state.steps === 0) {
  await send({
    level: "pipeline",
    unique_id: state.pipelineId,
    name: pipelineName,
    status: "running",
    start: state.start,
    url,
    partial_retry: false,
    git,
  });
}

const stepStart = new Date().toISOString();
console.log(`[cf-ci] ${service} ${stepName}: ${command}`);
const result = spawnSync(command, { stdio: "inherit", shell: true, env: { ...process.env, NO_COLOR: "1" } });
const code = result.status ?? 1;
const stepEnd = new Date().toISOString();
const status = code === 0 ? "success" : "error";
const error =
  code === 0
    ? undefined
    : { domain: "user", type: "CommandFailed", message: `${stepName} exited with ${code}: ${command}` };

state.steps += 1;
saveState();

await send({
  level: "step",
  id: `${state.pipelineId}-${state.steps}-${stepName}`,
  name: stepName,
  pipeline_unique_id: state.pipelineId,
  pipeline_name: pipelineName,
  job_id: jobId,
  job_name: jobName,
  status,
  start: stepStart,
  end: stepEnd,
  url,
  ...(error && { error }),
});

if (code !== 0 || final) {
  const end = new Date().toISOString();
  await send({
    level: "job",
    id: jobId,
    name: jobName,
    pipeline_unique_id: state.pipelineId,
    pipeline_name: pipelineName,
    status,
    start: state.start,
    end,
    url,
    ...(error && { error }),
  });
  await send({
    level: "pipeline",
    unique_id: state.pipelineId,
    name: pipelineName,
    status,
    start: state.start,
    end,
    url,
    partial_retry: false,
    git,
    ...(error && { error }),
  });
  if (code === 0 && production) await doraDeployment(state.start, end);
  rmSync(stateFile, { force: true });
}

process.exit(code);

// ── helpers ──────────────────────────────────────────────────────────────────

function gitInfo() {
  const g = (...args) => spawnSync("git", args, { encoding: "utf8" }).stdout?.trim() ?? "";
  const sha = process.env.WORKERS_CI_COMMIT_SHA || g("rev-parse", "HEAD");
  return {
    repository_url: cleanRepositoryUrl(g("remote", "get-url", "origin")),
    sha,
    // Builds check out a detached HEAD, so the branch only comes from Cloudflare's variable.
    branch: process.env.WORKERS_CI_BRANCH || g("rev-parse", "--abbrev-ref", "HEAD"),
    author_email: g("log", "-1", "--format=%ae", sha),
    author_name: g("log", "-1", "--format=%an", sha),
    message: g("log", "-1", "--format=%s", sha),
  };
}

/** Workers Builds clones with an installation token in the URL: drop any user:password before reporting it. */
function cleanRepositoryUrl(raw) {
  let out = raw.replace(/^git@github\.com:/, "https://github.com/");
  try {
    const u = new URL(out);
    u.username = "";
    u.password = "";
    out = u.toString();
  } catch {
    out = out.replace(/\/\/[^/@]*@/, "//");
  }
  return out.replace(/\/$/, "").replace(/\.git$/, "");
}

function loadState() {
  if (existsSync(stateFile)) {
    try {
      return JSON.parse(readFileSync(stateFile, "utf8"));
    } catch {}
  }
  const start = new Date().toISOString();
  // Unique per build: a retried build of the same commit is a new pipeline run.
  return { pipelineId: `${service}-${git.sha.slice(0, 12)}-${Date.parse(start)}`, start, steps: 0 };
}

function saveState() {
  writeFileSync(stateFile, JSON.stringify(state));
}

async function post(path, body) {
  if (!DD_KEY) return;
  try {
    const res = await fetch(`https://api.${DD_SITE}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "DD-API-KEY": DD_KEY },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) console.error(`[cf-ci] ${path} rejected (${res.status}): ${(await res.text()).slice(0, 500)}`);
  } catch (err) {
    console.error(`[cf-ci] ${path} failed: ${err.message}`);
  }
}

function send(resource) {
  return post("/api/v2/ci/pipeline", {
    data: { type: "cipipeline_resource_request", attributes: { provider_name: "cloudflare-workers", resource } },
  });
}

function doraDeployment(start, end) {
  const ns = (iso) => Date.parse(iso) * 1_000_000;
  return post("/api/v2/dora/deployment", {
    data: {
      attributes: {
        service,
        env: "production",
        started_at: ns(start),
        finished_at: ns(end),
        git: { commit_sha: git.sha, repository_url: git.repository_url },
      },
    },
  });
}
