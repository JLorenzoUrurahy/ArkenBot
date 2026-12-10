import { describe, expect, it } from "vitest";

import {
  checkSentinelInstall, launchdPlist, sentinelCommand, sentinelLaunchdPlist, sentinelServicePlan, sentinelSystemdService, sentinelSystemdTimer,
  sentinelUnitCommand, serviceCommand, servicePlan, shippedSentinelCli, systemdUnit, unstableInstallWarning, type ServiceSpec,
} from "./service-unit.ts";

const spec: ServiceSpec = {
  node: "/usr/bin/node",
  script: "/usr/lib/node_modules/openarkenbot/cli.js",
  serveArgs: ["--port", "8799", "--data-dir", "/home/arken/.openarkenbot", "--domain", "arken.example.com", "--no-pair"],
  dataDir: "/home/arken/.openarkenbot",
  user: "arken",
  home: "/home/arken",
  bindsLowPorts: true,
  label: "agentada",
};

describe("service units", () => {
  it("runs the same serve command, with strip-types only for a checkout", () => {
    expect(serviceCommand(spec)).toEqual(["/usr/bin/node", "/usr/lib/node_modules/openarkenbot/cli.js", "serve", ...spec.serveArgs]);
    expect(serviceCommand({ ...spec, script: "/srv/OpenArkenBot/server/openarkenbot.ts" })[1]).toBe("--experimental-strip-types");
  });

  it("renders a systemd unit that restarts, runs as the user, and grants low ports only for --domain", () => {
    const unit = systemdUnit(spec);
    expect(unit).toContain("Description=OpenArkenBot (agentada)");
    expect(unit).toContain("User=arken");
    expect(unit).toContain("Environment=OMB_DATA_DIR=/home/arken/.openarkenbot");
    expect(unit).toContain("ExecStart=/usr/bin/node /usr/lib/node_modules/openarkenbot/cli.js serve --port 8799 --data-dir /home/arken/.openarkenbot --domain arken.example.com --no-pair");
    expect(unit).toContain("Restart=always");
    expect(unit).toContain("AmbientCapabilities=CAP_NET_BIND_SERVICE");
    expect(unit).toContain("WantedBy=multi-user.target");
    const local = systemdUnit({ ...spec, bindsLowPorts: false, serveArgs: ["--port", "8799", "--data-dir", "/home/arken/.openarkenbot"] });
    expect(local).not.toContain("CAP_NET_BIND_SERVICE");
    expect(systemdUnit({ ...spec, dataDir: "/home/arken/My Data", serveArgs: ["--data-dir", "/home/arken/My Data"] })).toContain('ExecStart=/usr/bin/node /usr/lib/node_modules/openarkenbot/cli.js serve --data-dir "/home/arken/My Data"');
  });

  it("renders a launchd agent that keeps the server alive and logs under the data dir", () => {
    const plist = launchdPlist({ ...spec, home: "/Users/arken", dataDir: "/Users/arken/.openarkenbot" });
    expect(plist).toContain("<string>com.openarkenbot.serve</string>");
    expect(plist).toContain("<string>/usr/bin/node</string>");
    expect(plist).toContain("<string>serve</string>");
    expect(plist).toContain("<string>arken.example.com</string>");
    expect(plist).toContain("<key>KeepAlive</key>");
    expect(plist).toContain("/Users/arken/.openarkenbot/logs/service.log");
    // ~/.local/bin is where the Claude Code native installer puts `claude` (and where `codex` and `tailscale` wrappers live)
    expect(plist).toContain("<string>/Users/arken/.local/bin:/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin</string>");
    expect(launchdPlist({ ...spec, serveArgs: ["--label", "a & b <c>"] })).toContain("<string>a &amp; b &lt;c&gt;</string>");
  });

  it("refuses to point a service at an npx cache, and knows where each platform's file goes", () => {
    expect(unstableInstallWarning("/home/arken/.npm/_npx/abc123/node_modules/openarkenbot/cli.js")).toMatch(/npm install -g openarkenbot/);
    expect(unstableInstallWarning("/usr/lib/node_modules/openarkenbot/cli.js")).toBeNull();
    const linux = servicePlan("linux", "/home/arken/.openarkenbot");
    expect(linux?.installed).toBe("/etc/systemd/system/openarkenbot.service");
    expect(linux?.activate.join("\n")).toContain("systemctl enable --now openarkenbot");
    const mac = servicePlan("darwin", "/Users/arken/.openarkenbot", "/Users/arken");
    expect(mac?.installed).toBe("/Users/arken/Library/LaunchAgents/com.openarkenbot.serve.plist");
    expect(mac?.activate.join("\n")).toContain("launchctl bootstrap gui/$(id -u)");
    expect(servicePlan("win32", "C:\\x")).toBeNull();
  });

  it("renders Sentinel as a launchd agent on an interval, under its own label, logging outside the data dir", () => {
    const out = "/Users/arken/Library/Application Support/openarkenbot-sentinel";
    const sentinel = { node: "/usr/bin/node", script: "/usr/lib/node_modules/openarkenbot/cli.js", dataDir: "/Users/arken/.openarkenbot", home: "/Users/arken", out };
    expect(sentinelCommand(sentinel)).toEqual(["/usr/bin/node", "/usr/lib/node_modules/openarkenbot/cli.js", "sentinel", "--once", "--data-dir", "/Users/arken/.openarkenbot", "--out", out]);
    expect(sentinelCommand({ ...sentinel, script: "/srv/OpenArkenBot/server/openarkenbot.ts" })[1]).toBe("--experimental-strip-types");
    const plist = sentinelLaunchdPlist(sentinel);
    expect(plist).toContain("<string>com.openarkenbot.sentinel</string>");
    expect(plist).toContain("<key>StartInterval</key>\n\t<integer>120</integer>");
    expect(plist).toContain("<string>sentinel</string>");
    expect(plist).not.toContain("KeepAlive");
    expect(plist).toContain(`<string>${out}/sentinel.log</string>`);
    expect(plist).not.toContain(".openarkenbot/logs");
    const mac = sentinelServicePlan("darwin", out, "/Users/arken");
    expect(mac?.files).toEqual([{ name: "com.openarkenbot.sentinel.plist", installed: "/Users/arken/Library/LaunchAgents/com.openarkenbot.sentinel.plist" }]);
    // a path with a space is one argument in the printed commands
    expect(mac?.activate[0]).toBe("mkdir -p /Users/arken/Library/LaunchAgents && cp '/Users/arken/Library/Application Support/openarkenbot-sentinel/com.openarkenbot.sentinel.plist' /Users/arken/Library/LaunchAgents/com.openarkenbot.sentinel.plist");
    expect(mac?.deactivate[0]).toBe("launchctl bootout gui/$(id -u)/com.openarkenbot.sentinel");
  });

  it("renders Sentinel as a systemd user timer, with no root", () => {
    const sentinel = { node: "/usr/bin/node", script: "/usr/lib/node_modules/openarkenbot/cli.js", dataDir: "/home/arken/My Data", home: "/home/arken", out: "/home/arken/.local/state/openarkenbot-sentinel" };
    const unit = sentinelSystemdService(sentinel);
    expect(unit).toContain("Type=oneshot");
    expect(unit).toContain('ExecStart=/usr/bin/node /usr/lib/node_modules/openarkenbot/cli.js sentinel --once --data-dir "/home/arken/My Data" --out /home/arken/.local/state/openarkenbot-sentinel');
    expect(unit).not.toContain("User=");
    expect(sentinelSystemdTimer()).toContain("OnUnitActiveSec=120s");
    expect(sentinelSystemdTimer()).toContain("WantedBy=timers.target");
    const linux = sentinelServicePlan("linux", sentinel.out, "/home/arken");
    expect(linux?.files.map((file) => file.installed)).toEqual(["/home/arken/.config/systemd/user/openarkenbot-sentinel.service", "/home/arken/.config/systemd/user/openarkenbot-sentinel.timer"]);
    expect(linux?.activate[0]).toContain("cp /home/arken/.local/state/openarkenbot-sentinel/openarkenbot-sentinel.service");
    expect(linux?.activate.join("\n")).toContain("systemctl --user enable --now openarkenbot-sentinel.timer");
    expect(linux?.activate.join("\n")).not.toContain("sudo");
    expect(sentinelServicePlan("win32", "C:\\x")).toBeNull();
  });

  it("finds the CLI the installed desktop app ships, and runs it as Node", () => {
    const app = "/Applications/OpenArkenBot.app/Contents";
    const present = new Set([`${app}/MacOS/OpenArkenBot`, `${app}/Resources/server/openarkenbot.js`]);
    expect(shippedSentinelCli("darwin", "/Users/arken", (path) => present.has(path))).toEqual({ node: `${app}/MacOS/OpenArkenBot`, script: `${app}/Resources/server/openarkenbot.js` });
    const user = "/Users/arken/Applications/OpenArkenBot.app/Contents";
    expect(shippedSentinelCli("darwin", "/Users/arken", (path) => path.startsWith(user))?.script).toBe(`${user}/Resources/server/openarkenbot.js`);
    expect(shippedSentinelCli("linux", "/home/arken", (path) => path.startsWith("/opt/OpenArkenBot/"))).toEqual({ node: "/opt/OpenArkenBot/openarkenbot", script: "/opt/OpenArkenBot/resources/server/openarkenbot.js" });
    // an app with its script missing, or one released before Sentinel, is no CLI for it
    expect(shippedSentinelCli("darwin", "/Users/arken", (path) => path.endsWith("MacOS/OpenArkenBot"))).toBeNull();
    expect(shippedSentinelCli("darwin", "/Users/arken", (path) => present.has(path), () => false)).toBeNull();
    expect(shippedSentinelCli("win32", "C:\\Users\\arken", () => true)).toBeNull();

    const spec = { node: `${app}/MacOS/OpenArkenBot`, script: `${app}/Resources/server/openarkenbot.js`, dataDir: "/Users/arken/.openarkenbot", home: "/Users/arken", out: "/tmp/s", electronRunAsNode: true };
    expect(sentinelLaunchdPlist(spec)).toContain("<key>ELECTRON_RUN_AS_NODE</key>\n\t\t<string>1</string>");
    expect(sentinelSystemdService(spec)).toContain("Environment=ELECTRON_RUN_AS_NODE=1");
    expect(sentinelLaunchdPlist({ ...spec, electronRunAsNode: false })).not.toContain("ELECTRON_RUN_AS_NODE");
  });

  it("keeps every path one quoted value in the systemd unit, and refuses one no unit can hold", () => {
    const spec = { node: "/usr/bin/node", script: "/srv/omb/cli.js", dataDir: "/home/arken/100% $HOME\\", home: "/home/my arken", out: "/home/my arken/.local/state/openarkenbot-sentinel" };
    const unit = sentinelSystemdService(spec);
    expect(unit).toContain('Environment="HOME=/home/my arken"');
    // % is no specifier, $ no variable, and the trailing backslash no continuation
    expect(unit).toContain('"/home/arken/100%% $$HOME\\\\"');
    expect(sentinelUnitCommand(unit)).toEqual({ node: "/usr/bin/node", script: "/srv/omb/cli.js" });
    expect(sentinelUnitCommand(sentinelSystemdService({ ...spec, script: "/srv/100% $x/cli.js" }))?.script).toBe("/srv/100% $x/cli.js");
    for (const bad of ["/home/arken\n[Service]\nExecStartPre=/bin/true", "/home/arken\r", "/home/\0arken"]) {
      expect(() => sentinelSystemdService({ ...spec, home: bad })).toThrow(/line break or NUL/);
      expect(() => sentinelLaunchdPlist({ ...spec, dataDir: bad })).toThrow(/line break or NUL/);
    }
  });

  it("reads back what an installed unit runs, and calls it stale when either path is gone", () => {
    const spec = { node: "/opt/node & co/bin/node", script: "/srv/omb/cli.js", dataDir: "/home/arken/My Data", home: "/home/arken", out: "/home/arken/.local/state/openarkenbot-sentinel" };
    expect(sentinelUnitCommand(sentinelLaunchdPlist(spec))).toEqual({ node: "/opt/node & co/bin/node", script: "/srv/omb/cli.js" });
    expect(sentinelUnitCommand(sentinelSystemdService(spec))).toEqual({ node: "/opt/node & co/bin/node", script: "/srv/omb/cli.js" });
    expect(sentinelUnitCommand("[Service]\nType=oneshot\n")).toBeNull();

    const unit = "/home/arken/.config/systemd/user/openarkenbot-sentinel.service";
    const timer = "/home/arken/.config/systemd/user/openarkenbot-sentinel.timer";
    const files = new Map([[unit, sentinelSystemdService(spec)]]);
    const fs = (present: string[]) => ({ exists: (path: string) => files.has(path) || present.includes(path), read: (path: string) => files.get(path)! });
    expect(checkSentinelInstall("linux", "/home/arken", fs([spec.node, spec.script, timer]))).toMatchObject({ status: "ok", unit });
    expect(checkSentinelInstall("linux", "/home/arken", fs([spec.node, timer]))).toMatchObject({ status: "stale", missing: ["/srv/omb/cli.js"] });
    // the service without its timer never runs
    expect(checkSentinelInstall("linux", "/home/arken", fs([spec.node, spec.script]))).toMatchObject({ status: "stale", missing: [timer] });
    expect(checkSentinelInstall("darwin", "/Users/arken", fs([]))).toEqual({ status: "not_installed", unit: "/Users/arken/Library/LaunchAgents/com.openarkenbot.sentinel.plist" });
    files.set(unit, "garbage");
    expect(checkSentinelInstall("linux", "/home/arken", fs([]))).toEqual({ status: "unreadable", unit });
    expect(checkSentinelInstall("win32", "C:\\Users\\arken", fs([]))).toEqual({ status: "unsupported" });
  });
});
