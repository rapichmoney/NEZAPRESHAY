using System;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Windows.Forms;
using Microsoft.Win32;

internal static class Program
{
    [STAThread]
    private static int Main(string[] args)
    {
        Application.EnableVisualStyles();
        string runtime = null;
        string tempPayload = null;
        try
        {
            string app = FindMusic();
            if (app == null) throw new Exception("Не найдена установленная Яндекс Музыка. Установи официальный клиент и запусти НЕЗАПРЕЩАЙ ещё раз.");
            if (Array.IndexOf(args, "--uninstall") >= 0)
            {
                Integration.Uninstall(app);
                MessageBox.Show("Обычные ярлыки и ссылки Яндекс Музыки восстановлены. Перезапусти Музыку, чтобы отключить подмену.", "НЕЗАПРЕЩАЙ", MessageBoxButtons.OK, MessageBoxIcon.Information);
                return 0;
            }
            if (!Integration.IsInstalledExecutable)
            {
                Integration.CopyLauncher();
                var installed = new ProcessStartInfo(Integration.Exe, "--install" + DeepLinkArgument(args) + QaArgument(args)) { UseShellExecute = false, CreateNoWindow = true };
                Process.Start(installed);
                return 0;
            }
            if (Array.IndexOf(args, "--repair-only") >= 0) { Integration.Install(app); return 0; }
            if (FindDeepLink(args) == null && RestoreMusic(app))
            {
                if (Array.IndexOf(args, "--launch") < 0 || !Integration.IsInstalled) Integration.Install(app);
                return 0;
            }
            byte[] payload;
            using (var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("SongPatch.Payload"))
            using (var memory = new MemoryStream())
            {
                if (stream == null) throw new Exception("В EXE отсутствуют файлы модуля.");
                stream.CopyTo(memory); payload = memory.ToArray();
            }
            string digest;
            using (var sha = SHA256.Create()) digest = BitConverter.ToString(sha.ComputeHash(payload)).Replace("-", "").ToLowerInvariant();
            string baseDirectory = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "YandexMusicSongPatch", "launcher");
            Directory.CreateDirectory(baseDirectory);
            // Each run owns its extraction directory; concurrent launches never overwrite scripts.
            tempPayload = Path.Combine(baseDirectory, "run-" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(tempPayload);
            using (var memory = new MemoryStream(payload))
            using (var zip = new ZipArchive(memory, ZipArchiveMode.Read))
            {
                foreach (var entry in zip.Entries)
                {
                    string destination = Path.GetFullPath(Path.Combine(tempPayload, entry.FullName));
                    if (!destination.StartsWith(tempPayload + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase)) throw new Exception("Неверный путь в файлах модуля.");
                    if (entry.FullName.EndsWith("/")) continue;
                    Directory.CreateDirectory(Path.GetDirectoryName(destination));
                    entry.ExtractToFile(destination);
                }
            }
            string executable = Path.Combine(app, "Яндекс Музыка.exe");
            // Electron loads its DLLs beside the executable. The signed original stays untouched.
            runtime = Path.Combine(app, ".songpatch-runtime-" + Guid.NewGuid().ToString("N") + ".exe");
            File.Copy(executable, runtime);
            string deepLink = FindDeepLink(args);
            var start = new ProcessStartInfo(runtime, Quote(Path.Combine(tempPayload, "tools", "connect.cjs")) + " " + Quote(app) + (deepLink == null ? "" : " " + Quote("--deeplink=" + deepLink)) + QaArgument(args));
            start.UseShellExecute = false;
            start.CreateNoWindow = true;
            start.WorkingDirectory = app;
            start.RedirectStandardOutput = true;
            start.RedirectStandardError = true;
            start.StandardOutputEncoding = Encoding.UTF8;
            start.StandardErrorEncoding = Encoding.UTF8;
            start.EnvironmentVariables["ELECTRON_RUN_AS_NODE"] = "1";
            var output = new StringBuilder();
            var errors = new StringBuilder();
            int exitCode;
            using (var process = new Process())
            {
                process.StartInfo = start;
                process.OutputDataReceived += (sender, e) => { if (e.Data != null) output.AppendLine(e.Data); };
                process.ErrorDataReceived += (sender, e) => { if (e.Data != null) errors.AppendLine(e.Data); };
                process.Start(); process.BeginOutputReadLine(); process.BeginErrorReadLine();
                process.WaitForExit(); exitCode = process.ExitCode;
            }
            string log = "payload=" + digest + Environment.NewLine + "exit=" + exitCode + Environment.NewLine + output + errors;
            try { File.WriteAllText(Path.Combine(baseDirectory, "last-launch.txt"), log, Encoding.UTF8); } catch { }
            if (exitCode != 0) throw new Exception(errors.Length > 0 ? errors.ToString().Trim() : "Не удалось подключить подмену. Закрой Музыку и повтори запуск.");
            Integration.Install(app);
            Updater.TryUpdate();
            return 0;
        }
        catch (Exception error)
        {
            MessageBox.Show(error.Message, "НЕЗАПРЕЩАЙ — Яндекс Музыка", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
        finally
        {
            if (runtime != null) { try { File.Delete(runtime); } catch { } }
            if (tempPayload != null)
            {
                string allowed = Path.GetFullPath(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "YandexMusicSongPatch", "launcher"));
                string resolved = Path.GetFullPath(tempPayload);
                if (Path.GetDirectoryName(resolved).Equals(allowed, StringComparison.OrdinalIgnoreCase) && Path.GetFileName(resolved).StartsWith("run-", StringComparison.Ordinal))
                    try { Directory.Delete(resolved, true); } catch { }
            }
        }
    }
    [System.Runtime.InteropServices.DllImport("user32.dll")]
    private static extern bool ShowWindowAsync(IntPtr handle, int command);
    [System.Runtime.InteropServices.DllImport("user32.dll")]
    private static extern bool SetForegroundWindow(IntPtr handle);
    [System.Runtime.InteropServices.DllImport("user32.dll")]
    private static extern bool IsIconic(IntPtr handle);
    private delegate bool WindowVisitor(IntPtr hwnd, IntPtr param);
    [System.Runtime.InteropServices.DllImport("user32.dll")]
    private static extern bool EnumWindows(WindowVisitor visitor, IntPtr param);
    [System.Runtime.InteropServices.DllImport("user32.dll")]
    private static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
    [System.Runtime.InteropServices.DllImport("user32.dll", CharSet = System.Runtime.InteropServices.CharSet.Unicode)]
    private static extern int GetClassName(IntPtr hwnd, StringBuilder name, int length);
    private static bool RestoreMusic(string app)
    {
        string path = Path.Combine(app, "Яндекс Музыка.exe");
        var ids = new System.Collections.Generic.HashSet<uint>();
        foreach (var process in Process.GetProcessesByName(Path.GetFileNameWithoutExtension(path)))
        using (process)
        {
            try
            {
                if (String.Equals(process.MainModule.FileName, path, StringComparison.OrdinalIgnoreCase)) ids.Add((uint)process.Id);
            }
            catch (InvalidOperationException) {}
            catch (System.ComponentModel.Win32Exception) {}
        }
        if (ids.Count == 0) return false;
        bool found = false;
        EnumWindows(delegate(IntPtr handle, IntPtr unused) {
            uint pid;
            GetWindowThreadProcessId(handle, out pid);
            if (!ids.Contains(pid)) return true;
            var name = new StringBuilder(128);
            GetClassName(handle, name, name.Capacity);
            if (name.ToString() != "Chrome_WidgetWin_1") return true;
            ShowWindowAsync(handle, IsIconic(handle) ? 9 : 5);
            SetForegroundWindow(handle);
            found = true;
            return false;
        }, IntPtr.Zero);
        return found;
    }
    private static string Quote(string value) { return "\"" + value.Replace("\"", "\\\"") + "\""; }
    private static string FindDeepLink(string[] args)
    {
        foreach (var value in args) if (value.StartsWith("yandexmusic://", StringComparison.OrdinalIgnoreCase) && value.Length <= 4096 && value.IndexOfAny(new[] {'\r','\n','\0','"'}) < 0) return value;
        return null;
    }
    private static string DeepLinkArgument(string[] args) { string value = FindDeepLink(args); return value == null ? "" : " " + Quote(value); }
    private static string QaArgument(string[] args)
    {
        foreach (var value in args) if (value.StartsWith("--qa-port=", StringComparison.Ordinal)) { int port; if (int.TryParse(value.Substring(10), out port) && port >= 1024 && port <= 65535) return " --qa-port=" + port; }
        return "";
    }
    private static string FindMusic()
    {
        string standard = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", "YandexMusic");
        if (File.Exists(Path.Combine(standard, "Яндекс Музыка.exe"))) return standard;
        foreach (var hive in new[] { Registry.CurrentUser, Registry.LocalMachine })
        using (var uninstall = hive.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Uninstall"))
        {
            if (uninstall == null) continue;
            foreach (var name in uninstall.GetSubKeyNames())
            using (var key = uninstall.OpenSubKey(name))
            {
                string display = Convert.ToString(key.GetValue("DisplayName"));
                if (!display.Contains("Яндекс Музыка") && !display.Contains("Yandex Music")) continue;
                string location = Convert.ToString(key.GetValue("InstallLocation"));
                if (AllowedMusicDirectory(location) && File.Exists(Path.Combine(location, "Яндекс Музыка.exe"))) return location;
                string command = Convert.ToString(key.GetValue("UninstallString")).Trim('"');
                string candidate = Path.GetDirectoryName(command) ?? "";
                if (AllowedMusicDirectory(candidate) && File.Exists(Path.Combine(candidate, "Яндекс Музыка.exe"))) return candidate;
            }
        }
        return null;
    }
    private static bool AllowedMusicDirectory(string directory)
    {
        return !String.IsNullOrWhiteSpace(directory) && directory.IndexOf("WindowsApps", StringComparison.OrdinalIgnoreCase) < 0 && directory.IndexOf("A025C540.Yandex.Music", StringComparison.OrdinalIgnoreCase) < 0;
    }
}
