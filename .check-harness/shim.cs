using System;
using System.Diagnostics;
using System.IO;

class Program {
  static int Main(string[] args) {
    string exeDir = Path.GetDirectoryName(Process.GetCurrentProcess().MainModule.FileName);
    string exeName = Path.GetFileNameWithoutExtension(Process.GetCurrentProcess().MainModule.FileName);
    string nodeBin = Environment.GetEnvironmentVariable("CHECK_NODE_BIN") ?? "node.exe";
    string harnessDir = Environment.GetEnvironmentVariable("CHECK_HARNESS_DIR") ?? exeDir;
    string scriptName = "standin-" + exeName.ToLowerInvariant() + ".mjs";
    if (exeName.Equals("opencode", StringComparison.OrdinalIgnoreCase) ||
        exeName.Equals("devin", StringComparison.OrdinalIgnoreCase) ||
        exeName.Equals("muse", StringComparison.OrdinalIgnoreCase)) {
      scriptName = "standin-data-agent.mjs";
    }
    string scriptPath = Path.Combine(harnessDir, scriptName);
    var psi = new ProcessStartInfo();
    psi.FileName = nodeBin;
    psi.UseShellExecute = false;
    string quoted = "\"" + scriptPath + "\"";
    foreach (string a in args) {
      quoted += " \"" + a.Replace("\\", "\\\\").Replace("\"", "\\\"") + "\"";
    }
    psi.Arguments = quoted;
    psi.EnvironmentVariables["CHECK_AGENT_PID"] = Process.GetCurrentProcess().Id.ToString();
    psi.EnvironmentVariables["CHECK_AGENT_EXE"] = Process.GetCurrentProcess().MainModule.FileName;
    psi.EnvironmentVariables["CHECK_DATA_AGENT"] = exeName.ToLowerInvariant();
    using (var p = Process.Start(psi)) {
      p.WaitForExit();
      return p.ExitCode;
    }
  }
}
