/**
 * Tests for runner-env.sh: the runner's Claude environment is the host's,
 * never that of the shell that launched it.
 *
 * Run with: npx tsx --test lib/runner-env.test.ts
 */

import { describe, it, before, after } from "node:test";
import assert from "node:assert";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";

const envScript = join(dirname(fileURLToPath(import.meta.url)), "..", "runner-env.sh");

describe("runner-env.sh", () => {
  let root: string;
  let caseNo = 0;

  before(() => {
    root = mkdtempSync(join(tmpdir(), "runner-env-test-"));
  });

  after(() => {
    rmSync(root, { recursive: true, force: true });
  });

  /** Source the script under a fabricated host and launching shell; return what the runner would see. */
  function resolve(host: {
    launchEnv?: Record<string, string>;
    bashrc?: string;
    container?: Record<string, string>;
  }): Record<string, string> {
    const home = join(root, `home-${caseNo++}`);
    mkdirSync(home);
    if (host.bashrc !== undefined) writeFileSync(join(home, ".bashrc"), host.bashrc);
    const environ = join(home, "pid1-environ");
    writeFileSync(
      environ,
      Object.entries(host.container ?? {}).map(([k, v]) => `${k}=${v}\0`).join("")
    );
    const out = execFileSync("bash", ["-c", `. "${envScript}"; env -0`], {
      env: {
        PATH: process.env.PATH ?? "",
        HOME: home,
        RUNNER_ENV_HOST_ENVIRON: environ,
        ...host.launchEnv,
      },
      encoding: "utf-8",
      // Node's default stdin pipe is a socket, and bash reads ~/.bashrc by
      // itself when its stdin is one, before the script under test runs.
      stdio: ["ignore", "pipe", "pipe"],
    });
    return Object.fromEntries(
      out.split("\0").filter(Boolean).map((entry) => {
        const eq = entry.indexOf("=");
        return [entry.slice(0, eq), entry.slice(eq + 1)];
      })
    );
  }

  it("drops an agent session's variables so they never reach the jobs the runner spawns", () => {
    const env = resolve({
      launchEnv: {
        CLAUDECODE: "1",
        CLAUDE_CODE_SESSION_ID: "launching-session",
        CLAUDE_CODE_CHILD_SESSION: "1",
        WORKFLOW_THREAD_ID: "launching-thread",
      },
    });
    assert.strictEqual(env.CLAUDECODE, undefined);
    assert.strictEqual(env.CLAUDE_CODE_SESSION_ID, undefined);
    assert.strictEqual(env.CLAUDE_CODE_CHILD_SESSION, undefined);
    assert.strictEqual(env.WORKFLOW_THREAD_ID, undefined);
  });

  it("recovers the login from the profile when the launching shell was stripped of it", () => {
    const env = resolve({
      // Export above the guard: a non-interactive source stops at the return.
      bashrc: 'export CLAUDE_CODE_OAUTH_TOKEN="from-profile"\ncase $- in *i*) ;; *) return;; esac\nexport CLAUDE_CODE_OAUTH_TOKEN="below-guard"\n',
    });
    assert.strictEqual(env.CLAUDE_CODE_OAUTH_TOKEN, "from-profile");
  });

  it("recovers the login and host settings from the container when the profile has none", () => {
    const env = resolve({
      container: { CLAUDE_CODE_OAUTH_TOKEN: "from-container", CLAUDE_CONFIG_DIR: "/host/claude", OTHER: "x" },
    });
    assert.strictEqual(env.CLAUDE_CODE_OAUTH_TOKEN, "from-container");
    assert.strictEqual(env.CLAUDE_CONFIG_DIR, "/host/claude");
  });

  it("prefers the profile over the container, and an explicit token on the launching shell over both", () => {
    const host = {
      bashrc: 'export CLAUDE_CODE_OAUTH_TOKEN="from-profile"\n',
      container: { CLAUDE_CODE_OAUTH_TOKEN: "from-container" },
    };
    assert.strictEqual(resolve(host).CLAUDE_CODE_OAUTH_TOKEN, "from-profile");
    assert.strictEqual(
      resolve({ ...host, launchEnv: { CLAUDE_CODE_OAUTH_TOKEN: "explicit" } }).CLAUDE_CODE_OAUTH_TOKEN,
      "explicit"
    );
  });
});
