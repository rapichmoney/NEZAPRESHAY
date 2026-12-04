using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Web.Script.Serialization;

internal static class Updater
{
    private const string Api = "https://api.github.com/repos/rapichmoney/YandexMusic-SongPatch/releases/latest";
    private static string Quote(string value) { return "'" + value.Replace("'", "''") + "'"; }
    private static byte[] Download(string url, int limit)
    {
        ServicePointManager.SecurityProtocol |= SecurityProtocolType.Tls12;
        var request = (HttpWebRequest)WebRequest.Create(url);
        request.UserAgent = "YandexMusic-SongPatch-Launcher";
        request.Timeout = 5000; request.ReadWriteTimeout = 10000;
        using (var response = (HttpWebResponse)request.GetResponse())
        using (var input = response.GetResponseStream())
        using (var output = new MemoryStream())
        {
            if (response.ContentLength > limit) throw new InvalidDataException("Update too large");
            byte[] buffer = new byte[16384]; int read;
            while ((read = input.Read(buffer, 0, buffer.Length)) > 0) { if (output.Length + read > limit) throw new InvalidDataException("Update too large"); output.Write(buffer, 0, read); }
            return output.ToArray();
        }
    }
    internal static bool TryUpdate()
    {
        if (Environment.GetEnvironmentVariable("YMSP_SKIP_UPDATE_ONCE") == "1") { Environment.SetEnvironmentVariable("YMSP_SKIP_UPDATE_ONCE", null); return false; }
        string directory = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "YandexMusicSongPatch", "launcher");
        string logPath = Path.Combine(directory, "last-update.txt");
        string candidate = null;
        try
        {
            Directory.CreateDirectory(directory);
            var json = new JavaScriptSerializer();
            var release = json.Deserialize<Dictionary<string, object>>(Encoding.UTF8.GetString(Download(Api, 1024 * 1024)));
            string tag = Convert.ToString(release["tag_name"]).TrimStart('v');
            Version latest;
            if (!Version.TryParse(tag, out latest)) return false;
            var current = Assembly.GetExecutingAssembly().GetName().Version;
            if (latest <= new Version(current.Major, current.Minor, current.Build)) { File.WriteAllText(logPath, "Current: " + current); return false; }
            Dictionary<string, object> asset = null;
            foreach (var item in (IEnumerable)release["assets"])
            {
                var entry = (Dictionary<string, object>)item;
                if (Convert.ToString(entry["name"]) == "YandexMusic-UNCENSORED.exe") { asset = entry; break; }
            }
            if (asset == null) return false;
            string url = Convert.ToString(asset["browser_download_url"]);
            string expected = Convert.ToString(asset["digest"]);
            string exactUrl = "https://github.com/rapichmoney/YandexMusic-SongPatch/releases/download/" + Convert.ToString(release["tag_name"]) + "/YandexMusic-UNCENSORED.exe";
            if (url != exactUrl || !System.Text.RegularExpressions.Regex.IsMatch(expected, "^sha256:[a-f0-9]{64}$")) throw new InvalidDataException("Invalid update source or checksum");
            byte[] bytes = Download(url, 16 * 1024 * 1024);
            string actual;
            using (var sha = SHA256.Create()) actual = "sha256:" + BitConverter.ToString(sha.ComputeHash(bytes)).Replace("-", "").ToLowerInvariant();
            if (actual != expected || bytes.Length < 4096 || bytes[0] != 77 || bytes[1] != 90) throw new InvalidDataException("Update verification failed");
            string executable = Assembly.GetExecutingAssembly().Location;
            candidate = executable + ".update-" + Guid.NewGuid().ToString("N") + ".exe";
            File.WriteAllBytes(candidate, bytes);
            if (FileVersionInfo.GetVersionInfo(candidate).FileVersion != latest.ToString(3) + ".0") throw new InvalidDataException("Unexpected update version");
            // Same-directory atomic replacement after this launcher exits. Music is not stopped.
            string script = "$ErrorActionPreference='Stop'; $p=" + Quote(executable) + "; $n=" + Quote(candidate) + "; $log=" + Quote(logPath) + "; try { Wait-Process -Id " + Process.GetCurrentProcess().Id + " -ErrorAction SilentlyContinue; if ([IO.Path]::GetDirectoryName([IO.Path]::GetFullPath($p)) -ne [IO.Path]::GetDirectoryName([IO.Path]::GetFullPath($n))) { throw 'Invalid update path' }; $b=$p+'.previous'; [IO.File]::Replace($n,$p,$b); try { Start-Process -FilePath $p -WindowStyle Hidden; Remove-Item -LiteralPath $b -ErrorAction SilentlyContinue; [IO.File]::WriteAllText($log,'Updated to " + tag + "') } catch { [IO.File]::Replace($b,$p,$null); throw } } catch { [IO.File]::WriteAllText($log,$_.Exception.Message); if(Test-Path -LiteralPath $n){Remove-Item -LiteralPath $n}; $env:YMSP_SKIP_UPDATE_ONCE='1'; Start-Process -FilePath $p -WindowStyle Hidden }";
            // Pass only the supported route parameters to the next version.
            var route = new System.Collections.Generic.List<string>();
            foreach (var value in Environment.GetCommandLineArgs()) if (value == "--launch" || value.StartsWith("--qa-port=", StringComparison.Ordinal) || value.StartsWith("yandexmusic://", StringComparison.OrdinalIgnoreCase)) route.Add("\"" + value.Replace("\"", "\\\"") + "\"");
            if (route.Count > 0) script = script.Replace("Start-Process -FilePath $p -WindowStyle Hidden", "Start-Process -FilePath $p -ArgumentList " + Quote(String.Join(" ", route)) + " -WindowStyle Hidden");
            string encoded = Convert.ToBase64String(Encoding.Unicode.GetBytes(script));
            Process.Start(new ProcessStartInfo("powershell.exe", "-NoProfile -NonInteractive -WindowStyle Hidden -EncodedCommand " + encoded) { UseShellExecute = false, CreateNoWindow = true });
            File.WriteAllText(logPath, "Verified update " + tag + "; replacing launcher");
            candidate = null;
            return true;
        }
        catch (Exception error) { try { File.WriteAllText(logPath, "Using current version: " + error.Message); } catch { } return false; }
        finally { if (candidate != null) { try { File.Delete(candidate); } catch { } } }
    }
}
