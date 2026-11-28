const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");

function run(command, args, cwd = root) {
  console.log(`> ${command} ${args.join(" ")}`);
  const result = spawnSync(command, args, {
    cwd,
    stdio: "inherit",
    shell: process.platform === "win32" && command === "npm.cmd",
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status);
}

const py = process.platform === "win32" ? "py" : "python3";
const venv = path.join(root, ".venv");

if (!fs.existsSync(venv)) {
  run(py, ["-m", "venv", ".venv"]);
}

const python = process.platform === "win32"
  ? path.join(venv, "Scripts", "python.exe")
  : path.join(venv, "bin", "python");

run(python, ["-m", "pip", "install", "--upgrade", "pip"]);
run(python, ["-m", "pip", "install", "-r", "backend/requirements.txt"]);

const npm = process.platform === "win32" ? "npm.cmd" : "npm";
run(npm, ["install"], root);
run(npm, ["install"], path.join(root, "frontend"));
run(python, ["backend/manage.py", "migrate", "--noinput"]);
