using System;
using System.IO;
using System.Diagnostics;
using System.Reflection;
using System.Text;
using System.Web.Script.Serialization;
using Microsoft.Win32;

internal static class Integration
{
    internal static readonly string Root = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "YandexMusicSongPatch", "installed");
    internal static readonly string Exe = Path.Combine(Root, "NEZAPRESHAY.exe");
    private static string Quote(string value) { return "'" + value.Replace("'", "''") + "'"; }
    internal static bool IsInstalled { get { return File.Exists(Path.Combine(Root, "integration.json")); } }
    internal static bool IsInstalledExecutable { get { return String.Equals(Path.GetFullPath(Assembly.GetExecutingAssembly().Location), Path.GetFullPath(Exe), StringComparison.OrdinalIgnoreCase); } }
    internal static void CopyLauncher()
    {
        Directory.CreateDirectory(Root);
        string source = Assembly.GetExecutingAssembly().Location;
        if (!IsInstalledExecutable)
        {
            if (!File.Exists(Exe) || !SameFile(source, Exe)) File.Copy(source, Exe, true);
        }
    }
    internal static void Install(string music)
    {
        Run(false, music);
    }
    internal static void Uninstall(string music) { Run(true, music); }
    private static bool SameFile(string first, string second)
    {
        using (var sha = System.Security.Cryptography.SHA256.Create())
        {
            byte[] a; byte[] b;
            using (var stream = File.OpenRead(first)) a = sha.ComputeHash(stream);
            using (var stream = File.OpenRead(second)) b = sha.ComputeHash(stream);
            return Convert.ToBase64String(a) == Convert.ToBase64String(b);
        }
    }
    private static void Run(bool uninstall, string music)
    {
        string script;
        using (var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("SongPatch.Integration"))
        using (var reader = new StreamReader(stream, Encoding.UTF8)) script = reader.ReadToEnd();
        string temporary = Path.Combine(Root, "integration-" + Guid.NewGuid().ToString("N") + ".ps1");
        File.WriteAllText(temporary, script, new UTF8Encoding(true));
        try
        {
            var start = new ProcessStartInfo("powershell.exe", "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File \"" + temporary + "\"" + (uninstall ? " -Remove" : ""));
            start.UseShellExecute = false; start.CreateNoWindow = true; start.RedirectStandardOutput = true; start.RedirectStandardError = true;
            start.EnvironmentVariables["YMSP_INSTALLED_EXE"] = Exe;
            start.EnvironmentVariables["YMSP_VERSION"] = Assembly.GetExecutingAssembly().GetName().Version.ToString(3);
            start.EnvironmentVariables["YMSP_OFFICIAL_EXE"] = Path.Combine(music, "Яндекс Музыка.exe");
            start.StandardOutputEncoding = Encoding.UTF8; start.StandardErrorEncoding = Encoding.UTF8;
            using (var process = Process.Start(start))
            {
                string output = process.StandardOutput.ReadToEnd(); string error = process.StandardError.ReadToEnd(); process.WaitForExit();
                File.WriteAllText(Path.Combine(Root, "last-integration.txt"), output + error, Encoding.UTF8);
                if (process.ExitCode != 0) throw new Exception("Не удалось настроить запуск Музыки. " + error);
            }
        }
        finally { File.Delete(temporary); }
    }
}
