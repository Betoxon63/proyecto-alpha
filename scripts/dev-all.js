const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const backend = path.join(root, "backend");
const frontend = path.join(root, "frontend");

const windowsPython = path.join(root, ".venv", "Scripts", "python.exe");
const unixPython = path.join(root, ".venv", "bin", "python");
const python = fs.existsSync(windowsPython)
  ? windowsPython
  : fs.existsSync(unixPython)
    ? unixPython
    : process.platform === "win32"
      ? "py"
      : "python3";

const npmCommand = process.platform === "win32" ? "npm.cmd" : "npm";
const children = [];

function start(name, command, args, cwd) {
  const child = spawn(command, args, {
    cwd,
    env: { ...process.env, DEBUG: process.env.DEBUG || "True" },
    stdio: "inherit",
    shell: process.platform === "win32" && command === npmCommand,
  });

  children.push(child);

  child.on("error", (error) => {
    console.error(`[${name}] No se pudo iniciar: ${error.message}`);
  });

  child.on("exit", (code, signal) => {
    if (signal !== "SIGTERM" && code !== 0) {
      console.error(`[${name}] Finalizó con código ${code}`);
    }
  });

  return child;
}

console.log("Iniciando backend y frontend...");

start("BACKEND", python, ["manage.py", "runserver", "127.0.0.1:8000"], backend);
start("FRONTEND", npmCommand, ["run", "dev"], frontend);

function stopAll() {
  for (const child of children) {
    if (!child.killed) child.kill("SIGTERM");
  }
}

process.on("SIGINT", () => {
  stopAll();
  process.exit(0);
});

process.on("SIGTERM", () => {
  stopAll();
  process.exit(0);
});
