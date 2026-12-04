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
            if (Updater.TryUpdate()) return 0;
            string app = FindMusic();
            if (app == null) throw new Exception("Не найдена установленная Яндекс Музыка. Установи официальный клиент и запусти UNCENSORED ещё раз.");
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
            var start = new ProcessStartInfo(runtime, Quote(Path.Combine(tempPayload, "tools", "connect.cjs")) + " " + Quote(app));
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
            return 0;
        }
        catch (Exception error)
        {
            MessageBox.Show(error.Message, "UNCENSORED — Яндекс Музыка", MessageBoxButtons.OK, MessageBoxIcon.Error);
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
    private static string Quote(string value) { return "\"" + value.Replace("\"", "\\\"") + "\""; }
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
                if (File.Exists(Path.Combine(location, "Яндекс Музыка.exe"))) return location;
                string command = Convert.ToString(key.GetValue("UninstallString")).Trim('"');
                if (File.Exists(Path.Combine(Path.GetDirectoryName(command) ?? "", "Яндекс Музыка.exe"))) return Path.GetDirectoryName(command);
            }
        }
        return null;
    }
}
