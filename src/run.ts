import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { NefantarisError } from "./NefantarisError.js";

type SpawnPlan = { command: string; args: string[] };

export type ProcessRuntime = {
    execPath: string;
    versions: Partial<Record<string, string>>;
    env: NodeJS.ProcessEnv;
};

type ParentTie = {
    receivedSignal: () => NodeJS.Signals | undefined;
    release: () => void;
};

const npmCliEntries = { npm: "npm-cli.js", npx: "npx-cli.js" };

const electronAsNode = { ELECTRON_RUN_AS_NODE: "1" };

const forwardedSignals: NodeJS.Signals[] = ["SIGINT", "SIGTERM", "SIGHUP"];

type NpmCommand = keyof typeof npmCliEntries;

const isNpmCommand = (command: string): command is NpmCommand =>
    Object.hasOwn(npmCliEntries, command);

const npmCliDirs = (): string[] => {
    const npmExecPath = process.env.npm_execpath;
    const fromNpmExecPath = npmExecPath ? [dirname(npmExecPath)] : [];
    const besideNode = join(
        dirname(process.execPath),
        "node_modules",
        "npm",
        "bin"
    );
    return [...fromNpmExecPath, besideNode];
};

const locateNpmCli = (command: NpmCommand): string => {
    const entry = npmCliDirs()
        .map((dir) => join(dir, npmCliEntries[command]))
        .find((candidate) => existsSync(candidate));
    if (entry === undefined) {
        throw new NefantarisError(
            `Could not find ${command} next to ${process.execPath}`
        );
    }
    return entry;
};

const windowsSafe = (command: string, args: string[]): SpawnPlan => {
    if (process.platform !== "win32" || !isNpmCommand(command)) {
        return { command, args };
    }
    return {
        command: process.execPath,
        args: [locateNpmCli(command), ...args],
    };
};

export const childEnvironment = (
    command: string,
    overrides: Record<string, string> = {},
    runtime: ProcessRuntime = process
): NodeJS.ProcessEnv => {
    const isElectronBinary =
        runtime.versions.electron !== undefined && command === runtime.execPath;
    return {
        ...runtime.env,
        ...overrides,
        ...(isElectronBinary ? electronAsNode : {}),
    };
};

const tieToParent = (child: ChildProcess): ParentTie => {
    let received: NodeJS.Signals | undefined;
    const forward = (signal: NodeJS.Signals): void => {
        received = signal;
        child.kill(signal);
    };
    const stopChild = (): void => {
        child.kill();
    };
    for (const signal of forwardedSignals) {
        process.on(signal, forward);
    }
    process.on("exit", stopChild);
    return {
        receivedSignal: () => received,
        release: () => {
            for (const signal of forwardedSignals) {
                process.off(signal, forward);
            }
            process.off("exit", stopChild);
        },
    };
};

export const runCommand = (
    command: string,
    args: string[],
    cwd: string
): Promise<void> =>
    new Promise((resolvePromise, rejectPromise) => {
        const plan = windowsSafe(command, args);
        const child = spawn(plan.command, plan.args, {
            cwd,
            stdio: "inherit",
            env: childEnvironment(plan.command),
        });
        const tie = tieToParent(child);
        child.on("error", (error) => {
            tie.release();
            rejectPromise(error);
        });
        child.on("exit", (code, signal) => {
            tie.release();
            const received = tie.receivedSignal();
            if (received !== undefined) {
                process.kill(process.pid, received);
                return;
            }
            if (code === 0 || signal !== null) {
                resolvePromise();
                return;
            }
            rejectPromise(
                new NefantarisError(
                    `${command} ${args.join(" ")} failed with exit code ${String(code)}`
                )
            );
        });
    });

export type CapturedCommand = {
    exitCode: number;
    stdout: string;
    stderr: string;
};

const isMissingExecutable = (error: NodeJS.ErrnoException): boolean =>
    error.code === "ENOENT";

export const captureCommand = (
    command: string,
    args: string[],
    cwd: string,
    env: Record<string, string> = {}
): Promise<CapturedCommand> =>
    new Promise((resolvePromise, rejectPromise) => {
        const plan = windowsSafe(command, args);
        const child = spawn(plan.command, plan.args, {
            cwd,
            stdio: ["ignore", "pipe", "pipe"],
            env: childEnvironment(plan.command, env),
        });
        let stdout = "";
        let stderr = "";
        child.stdout.setEncoding("utf8");
        child.stderr.setEncoding("utf8");
        child.stdout.on("data", (chunk: string) => {
            stdout += chunk;
        });
        child.stderr.on("data", (chunk: string) => {
            stderr += chunk;
        });
        child.on("error", (error: NodeJS.ErrnoException) => {
            rejectPromise(
                isMissingExecutable(error)
                    ? new NefantarisError(
                          `${command} is not installed or not on PATH`
                      )
                    : error
            );
        });
        child.on("exit", (code) => {
            resolvePromise({ exitCode: code ?? 1, stdout, stderr });
        });
    });
