// Built locally with the Windows .NET Framework compiler. No downloads.
using System;
using System.Diagnostics;
using System.IO;
using System.ServiceProcess;
using System.Security.Cryptography;
using System.Collections.Generic;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;

public sealed class LuojianService : ServiceBase {
    public class Settings {
        public string Root, Node, DataDir, Host;
        public int Port, MaxClients, ProjectClients;
        public bool Lan;
    }
    private readonly string home = AppDomain.CurrentDomain.BaseDirectory;
    private readonly object sync = new object();
    private readonly ManualResetEvent started = new ManualResetEvent(false);
    private Process child;
    private volatile bool stopping, ready;

    public LuojianService() {
        ServiceName = "LuojianWorkspace";
        CanShutdown = true;
        AutoLog = false;
    }

    private void Log(string line) {
        if (String.IsNullOrEmpty(line)) return;
        try {
            lock (sync) {
                string file = Path.Combine(home, "logs", "service.log");
                if (File.Exists(file) && new FileInfo(file).Length > 4194304) {
                    File.Delete(file + ".1");
                    File.Move(file, file + ".1");
                }
                File.AppendAllText(file, DateTime.Now.ToString("s") + " " + line + Environment.NewLine, Encoding.UTF8);
            }
        } catch (IOException) { } catch (UnauthorizedAccessException) { }
    }

    private static void RequireReadable(string what, string file) {
        // File.Exists also returns false on access denied. Open with the actual
        // service token so that Windows supplies the path and reason.
        try {
            using (var stream = File.Open(file, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete)) {
                if (stream.Length == 0) throw new InvalidDataException("File is empty.");
            }
        } catch (Exception error) {
            throw new IOException("Cannot read " + what + " [" + file + "]: " + error.Message, error);
        }
    }

    private static void RequireStorage(string directory) {
        try {
            if ((File.GetAttributes(directory) & FileAttributes.Directory) == 0)
                throw new IOException("Expected a directory.");
            string probe = Path.Combine(directory, ".service-check-" + Guid.NewGuid().ToString("N") + ".tmp");
            using (var stream = new FileStream(probe, FileMode.CreateNew, FileAccess.Write, FileShare.None,
                                               4096, FileOptions.DeleteOnClose)) { }
        } catch (Exception error) {
            throw new IOException("Cannot access data directory for writing [" + directory + "]: " + error.Message, error);
        }
    }

    // LocalMachine DPAPI crosses the installer/service account boundary. Access
    // to the encrypted file is restricted to the service SID, admins and SYSTEM.
    private void ConfigureWps(ProcessStartInfo info) {
        string file = Path.Combine(home, "wps-login.dpapi");
        byte[] plain = null;
        try {
            byte[] ciphertext;
            try { ciphertext = File.ReadAllBytes(file); }
            catch (FileNotFoundException) { return; } // Preserve existing environment-based deployments.
            plain = ProtectedData.Unprotect(ciphertext, null, DataProtectionScope.LocalMachine);
            var values = new JavaScriptSerializer().Deserialize<Dictionary<string,string>>(Encoding.UTF8.GetString(plain));
            string[] required = { "APP_ID", "APP_SECRET", "REDIRECT_URI" };
            foreach (string key in required) {
                if (String.IsNullOrWhiteSpace(values[key])) throw new InvalidDataException();
                info.EnvironmentVariables["WENSHU_WPS_" + key] = values[key];
            }
            foreach (string key in new string[] { "DIRECTORY_COMPANY_ID", "DIRECTORY_ROOT_ID", "ENTERPRISE_CONTACTS", "DIRECTORY_MAILBOX" })
                if (values.ContainsKey(key)) info.EnvironmentVariables["WENSHU_WPS_" + key] = values[key];
        } catch (Exception) {
            // Do not log parser exceptions or fall back to a different app.
            info.EnvironmentVariables.Remove("WENSHU_WPS_APP_SECRET");
            Log("WPS disabled: cannot read the protected WPS settings. Run configure-wps.ps1 again.");
        } finally { if (plain != null) Array.Clear(plain, 0, plain.Length); }
    }

    private void Launch() {
        Settings s = new JavaScriptSerializer().Deserialize<Settings>(
            File.ReadAllText(Path.Combine(home, "service.json"), Encoding.UTF8));
        RequireReadable("Node.js executable", s.Node);
        RequireReadable("server entry", Path.Combine(s.Root,"server","index.js"));
        RequireReadable("package metadata", Path.Combine(s.Root,"package.json"));
        RequireReadable("ws dependency", Path.Combine(s.Root,"node_modules","ws","index.js"));
        RequireStorage(s.DataDir);
        var info = new ProcessStartInfo {
            FileName = s.Node, WorkingDirectory = s.Root, UseShellExecute = false, CreateNoWindow = true,
            Arguments = "server/index.js --no-local-https-setup --service" + (s.Lan ? " --lan" : ""),
            RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true,
            StandardOutputEncoding = Encoding.UTF8, StandardErrorEncoding = Encoding.UTF8
        };
        info.EnvironmentVariables["DATA_DIR"] = s.DataDir;
        info.EnvironmentVariables["HOST"] = s.Host;
        info.EnvironmentVariables["PORT"] = s.Port.ToString();
        info.EnvironmentVariables["WENSHU_MAX_CLIENTS"] = s.MaxClients.ToString();
        info.EnvironmentVariables["WENSHU_PROJECT_CLIENTS"] = s.ProjectClients.ToString();
        if (String.IsNullOrEmpty(info.EnvironmentVariables["UV_THREADPOOL_SIZE"]))
            info.EnvironmentVariables["UV_THREADPOOL_SIZE"] = "16";
        ConfigureWps(info);
        child = new Process { StartInfo = info, EnableRaisingEvents = true };
        child.OutputDataReceived += (sender, e) => {
            if (e.Data == "LUOJIAN_READY") { ready = true; started.Set(); }
            else Log(e.Data);
        };
        child.ErrorDataReceived += (sender, e) => Log(e.Data);
        child.Exited += (sender, e) => {
            started.Set();
            if (ready && !stopping) {
                Log("Unexpected server exit. Handing recovery to Windows.");
                Environment.Exit(1);
            }
        };
        try {
            if (!child.Start()) throw new InvalidOperationException("No process was started.");
        } catch (Exception error) {
            throw new InvalidOperationException("Cannot launch Node.js [" + s.Node + "] in [" + s.Root + "]: " + error.Message, error);
        }
        child.BeginOutputReadLine();
        child.BeginErrorReadLine();
        if (!started.WaitOne(90000) || !ready || child.HasExited) {
            StopServer();
            throw new InvalidOperationException("Server did not reach listening state. Check service.log.");
        }
        Log("Server listening, child PID " + child.Id);
    }

    protected override void OnStart(string[] args) {
        RequestAdditionalTime(100000);
        try { Launch(); } catch (Exception error) { Log(error.Message); throw; }
    }
    private void StopServer() {
        stopping = true;
        if (child == null) return;
        try {
            if (!child.HasExited) {
                try { child.StandardInput.Close(); } catch (IOException) {}
                if (!child.WaitForExit(40000)) {
                    Log("Timed out draining requests; terminating this service child.");
                    child.Kill();
                }
            }
            child.WaitForExit();
            Log("Server stopped, exit code " + child.ExitCode);
        } finally { child.Dispose(); child = null; }
    }
    protected override void OnStop() { RequestAdditionalTime(50000); StopServer(); }
    protected override void OnShutdown() { StopServer(); }
    public static void Main(string[] args) {
        var service = new LuojianService();
        if (args.Length == 1 && args[0] == "--probe") {
            try { service.Launch(); service.StopServer(); }
            catch (Exception error) {
                service.Log(error.Message);
                Console.Error.WriteLine(error.Message);
                Environment.ExitCode = 1;
            }
        } else ServiceBase.Run(service);
    }
}
