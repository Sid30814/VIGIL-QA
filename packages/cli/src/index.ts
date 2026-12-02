#!/usr/bin/env node
// Shebang (`#!/usr/bin/env node`) lets Unix shells execute this file directly as a CLI binary via `node`.
// `commander` is a declarative CLI framework for parsing subcommands (`run`, `explore`, `gen`), flags, and `--help` output.
import { Command } from "commander";
// `chalk` wraps terminal strings in ANSI color codes (automatically disabling colors when piped to non-TTY files).
import chalk from "chalk";
// `dotenv` loads key=value pairs from `.env` in the current working directory into `process.env`.
import { config as loadEnv } from "dotenv";
import path from "node:path";
import {
  DEFAULT_CONFIG,
  SwarmGraph,
  writeRunArtifacts,
  inferProviderFromEnv,
  defaultModelFor,
  type AgentRole,
  type SwarmConfig,
} from "@vigilagent/core";

// Must run before `buildConfig` / `inferProviderFromEnv` so `.env` keys (`GEMINI_API_KEY`, etc.) are available in `process.env`.
loadEnv();

const program = new Command();

// Configures top-level CLI metadata displayed by `vigilagent --help` and `vigilagent --version`.
program
  .name("vigilagent")
  .description("An open-source swarm of AI agents that explore, test, and triage your app.")
  .version("0.1.0");

// `{ isDefault: true }` makes `vigilagent <url>` invoke `run` automatically even without typing the word `run`.
program
  .command("run", { isDefault: true })
  .description("Run the full swarm against a URL or OpenAPI spec")
  .argument("<target>", "URL to explore, or path/URL to an OpenAPI spec")
  .option("--openapi", "treat the target as an OpenAPI spec")
  .option("--both", "explore the web app AND the API")
  .option("--base-url <url>", "base URL for resolving relative links")
  // Custom coercion `(v) => parseInt(v, 10)` converts CLI string `"25"` into base-10 integer `25`.
  .option("--max-pages <n>", "max pages to explore", (v) => parseInt(v, 10))
  .option("--max-tests <n>", "max tests to generate", (v) => parseInt(v, 10))
  .option("--agents <list>", "comma-separated agent list", (v) => v.split(","))
  .option("--headed", "run browser in headed mode")
  .option("--serial", "run tests serially")
  .option("--offline", "use heuristic mock LLM (no API keys needed)")
  // Commander negatable `--no-dry-run` sets `opts.dryRun = false` (whereas omitting it leaves `opts.dryRun = true`).
  .option("--no-dry-run", "actually file issues to Jira/GitHub")
  .option("--out <dir>", "output directory", "./vigilagent-out")
  .option("--llm <provider>", "gemini | openai | anthropic | mock")
  .option("--model <name>", "model name")
  .action(async (target: string, opts) => {
    const config = buildConfig(target, opts);
    printBanner(config);

    // Streams live log entries from every agent to stdout as the graph executes.
    const graph = new SwarmGraph(config, {
      onLog: (e) => {
        const tag = colorForAgent(e.agent);
        const lvl =
          e.level === "error"
            ? chalk.red("x")
            : e.level === "warn"
              ? chalk.yellow("!")
              : chalk.green(".");
        console.log(`${lvl} ${tag} ${chalk.dim(e.message)}`);
      },
    });

    const t0 = Date.now();
    const state = await graph.run();
    const elapsed = ((Date.now() - t0) / 1000).toFixed(1);

    const artifacts = await writeRunArtifacts(state);

    printSummary(state, elapsed, artifacts);
    // Sets `process.exitCode` (instead of `process.exit`) so stdout/file buffers flush cleanly before Node exits.
    process.exitCode = state.phase === "failed" ? 1 : 0;
  });

// Subcommand `explore`: runs only `ExplorerAgent` and prints the discovered page inventory as JSON.
program
  .command("explore")
  .description("Only run the Explorer agent and dump discovered pages")
  .argument("<url>")
  .option("--max-pages <n>", "max pages", (v) => parseInt(v, 10))
  .action(async (url: string, opts) => {
    const config = buildConfig(url, { ...opts, agents: ["explorer"] });
    const graph = new SwarmGraph(config, {
      onLog: (e) => console.log(chalk.dim(`- ${e.agent} ${e.message}`)),
    });
    const state = await graph.run();
    console.log(
      JSON.stringify(
        state.pages.map((p) => ({
          url: p.url,
          title: p.title,
          role: p.role,
          elements: p.elements.length,
        })),
        null,
        2,
      ),
    );
  });

// Subcommand `gen`: runs `ExplorerAgent` + `TestGeneratorAgent` and writes `.spec.ts` files without executing them.
program
  .command("gen")
  .description("Explore + generate tests (no execution)")
  .argument("<url>")
  .action(async (url: string) => {
    const config = buildConfig(url, { agents: ["explorer", "test-generator"] });
    const graph = new SwarmGraph(config, {
      onLog: (e) => console.log(chalk.dim(`- ${e.agent} ${e.message}`)),
    });
    const state = await graph.run();
    await writeRunArtifacts(state);
    console.log(
      chalk.green(`generated ${state.tests.length} tests -> ${config.outputDir}/tests`),
    );
  });

// `program.parseAsync(process.argv)` parses CLI arguments and awaits async `.action()` handlers, catching fatal top-level rejections.
program.parseAsync(process.argv).catch((err) => {
  console.error(chalk.red("fatal:"), err);
  process.exit(1);
});

function buildConfig(target: string, opts: any): SwarmConfig {
  const agents: AgentRole[] = opts.agents ? (opts.agents as AgentRole[]) : DEFAULT_CONFIG.agents;
  const targetKind = opts.openapi ? "openapi" : opts.both ? "both" : "web";
  const provider =
    (opts.llm as SwarmConfig["llm"]["provider"]) ?? inferProviderFromEnv();

  return {
    ...DEFAULT_CONFIG,
    target,
    targetKind,
    baseUrl: opts.baseUrl ?? (targetKind === "openapi" ? undefined : target),
    maxPages: opts.maxPages ?? DEFAULT_CONFIG.maxPages,
    maxTests: opts.maxTests ?? DEFAULT_CONFIG.maxTests,
    agents,
    headless: !opts.headed,
    serial: Boolean(opts.serial),
    dryRun: opts.dryRun !== false,
    // `path.resolve(...)` turns a relative `--out ./dir` into an absolute path for reliable artifact links.
    outputDir: path.resolve(opts.out ?? DEFAULT_CONFIG.outputDir),
    llm: {
      ...DEFAULT_CONFIG.llm,
      provider,
      model: opts.model ?? defaultModelFor(provider),
      offline: Boolean(opts.offline),
    },
    memory: {
      ...DEFAULT_CONFIG.memory,
      qdrantUrl: process.env.QDRANT_URL,
      // Uses embedded memory unless `QDRANT_URL` is explicitly set in the environment.
      embedded: !process.env.QDRANT_URL,
    },
  };
}

function colorForAgent(agent: string): string {
  const colors: Record<string, (s: string) => string> = {
    explorer: chalk.cyan,
    "test-generator": chalk.magenta,
    executor: chalk.blue,
    triage: chalk.yellow,
    security: chalk.red,
    performance: chalk.green,
    reporter: chalk.white,
  };
  const fn = colors[agent] ?? chalk.gray;
  return fn(`[${agent}]`.padEnd(18));
}

function printBanner(config: SwarmConfig): void {
  console.log("");
  console.log(chalk.bold.cyan("  +---------------------------------------------+"));
  console.log(chalk.bold.cyan("  |  VIGILAGENT  -  Autonomous QA Swarm         |"));
  console.log(chalk.bold.cyan("  +---------------------------------------------+"));
  console.log(`  target   ${chalk.underline(config.target)}`);
  console.log(`  kind     ${config.targetKind}`);
  console.log(`  agents   ${config.agents.join(", ")}`);
  console.log(
    `  llm      ${config.llm.provider}${config.llm.offline ? chalk.dim(" (offline)") : ""} - ${config.llm.model}`,
  );
  console.log(`  memory   ${config.memory.embedded ? "embedded" : config.memory.qdrantUrl}`);
  console.log(`  dry-run  ${config.dryRun}`);
  console.log("");
}

// `Awaited<ReturnType<SwarmGraph["run"]>>` unwraps the resolved type of `SwarmGraph.run()` (`SwarmState`) directly from its method signature.
function printSummary(
  state: Awaited<ReturnType<SwarmGraph["run"]>>,
  elapsed: string,
  artifacts: { reportPath: string; testFiles: string[] },
): void {
  const passed = state.results.filter((r) => r.status === "passed").length;
  const failed = state.results.filter((r) => r.status === "failed").length;
  const bugs = state.bugs.length;

  console.log("");
  console.log(chalk.bold("  -- run summary ------------------------------"));
  console.log(`  duration          ${elapsed}s`);
  console.log(`  pages explored    ${state.pages.length}`);
  console.log(`  api endpoints     ${state.apiEndpoints.length}`);
  console.log(`  tests generated   ${state.tests.length}`);
  console.log(`  tests executed    ${state.results.length}`);
  console.log(`  passed            ${chalk.green(String(passed))}`);
  console.log(`  failed            ${failed ? chalk.red(String(failed)) : "0"}`);
  console.log(`  bugs filed        ${bugs ? chalk.red(String(bugs)) : "0"}`);
  console.log(`  security findings ${state.securityFindings.length}`);
  console.log(`  coverage gaps     ${state.coverageGaps.length}`);
  console.log(`  llm calls         ${state.usage.llmCalls} (${state.usage.tokens} tokens)`);
  console.log("");
  console.log(chalk.bold("  artifacts"));
  console.log(`    report  ${artifacts.reportPath}`);
  console.log(
    `    tests   ${artifacts.testFiles.length} file(s) in ${state.config.outputDir}/tests`,
  );
  console.log("");

  if (bugs > 0) {
    console.log(chalk.bold.red(`  ${bugs} bug(s) found - see the report for evidence.`));
  }
}
