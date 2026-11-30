// Rotor Lab 3D launcher: serves the embedded web app on 127.0.0.1 and opens the browser.
// Runs as a tray icon; no installation or Node.js required.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Reflection;
using System.Text;
using System.Threading;
using System.Windows.Forms;

static class RotorLab
{
    // Fixed port: browser storage (uploaded designs, calibrations) is tied to the address.
    const int BasePort = 5180;
    static int port;
    static readonly Assembly Asm = Assembly.GetExecutingAssembly();
    static readonly Dictionary<string, string> Mime = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase) {
        {".html", "text/html; charset=utf-8"}, {".js", "text/javascript; charset=utf-8"}, {".mjs", "text/javascript; charset=utf-8"},
        {".css", "text/css; charset=utf-8"}, {".svg", "image/svg+xml"}, {".json", "application/json"}, {".png", "image/png"},
        {".stl", "application/octet-stream"}, {".wav", "audio/wav"}, {".txt", "text/plain; charset=utf-8"}
    };

    [STAThread]
    static void Main()
    {
        bool fresh;
        using (var mutex = new Mutex(true, "RotorLab3D-Launcher", out fresh))
        {
            if (!fresh) { OpenWindow(ReadSavedPort(), ""); return; }
            TcpListener listener = null;
            for (int p = BasePort; p < BasePort + 10 && listener == null; p++)
            {
                try { listener = new TcpListener(IPAddress.Loopback, p); listener.Start(); port = p; }
                catch (SocketException) { listener = null; }
            }
            if (listener == null) { MessageBox.Show("5180–5189 포트를 모두 사용할 수 없습니다.", "Rotor Lab"); return; }
            SavePort(port);
            var server = new Thread(() => Serve(listener)) { IsBackground = true };
            server.Start();

            // Preferred: a standalone app window (Edge/Chrome --app, own profile). Closing it quits.
            var window = OpenWindow(port, "");
            if (window != null)
            {
                window.WaitForExit();
                listener.Stop();
                return;
            }

            // Fallback: no Chromium browser found -> default browser + tray icon.
            Application.EnableVisualStyles();
            var menu = new ContextMenuStrip();
            menu.Items.Add("3D 시뮬레이터 열기", null, (s, e) => OpenBrowser(port, ""));
            menu.Items.Add("상세 실험실 열기", null, (s, e) => OpenBrowser(port, "lab.html"));
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add("종료", null, (s, e) => Application.Exit());
            var tray = new NotifyIcon {
                Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath) ?? SystemIcons.Application,
                Text = "Rotor Lab 3D (127.0.0.1:" + port + ")", ContextMenuStrip = menu, Visible = true
            };
            tray.DoubleClick += (s, e) => OpenBrowser(port, "");
            if (port != BasePort)
                tray.ShowBalloonTip(6000, "Rotor Lab 3D", "5180 포트가 사용 중이라 " + port + " 포트로 열었습니다. 저장된 도안·보정은 주소별로 따로 보관됩니다.", ToolTipIcon.Warning);
            else
                tray.ShowBalloonTip(3000, "Rotor Lab 3D", "브라우저에서 시뮬레이터를 엽니다. 종료는 트레이 아이콘 우클릭.", ToolTipIcon.Info);
            OpenBrowser(port, "");
            Application.Run();
            tray.Visible = false;
            listener.Stop();
        }
    }

    static string PortFile { get { return Path.Combine(Path.GetTempPath(), "RotorLab3D.port"); } }
    static void SavePort(int p) { try { File.WriteAllText(PortFile, p.ToString()); } catch { } }
    static int ReadSavedPort() { try { return int.Parse(File.ReadAllText(PortFile)); } catch { return BasePort; } }
    static string FindAppBrowser()
    {
        var candidates = new List<string>();
        foreach (var exe in new[] { "msedge.exe", "chrome.exe" })
            foreach (var hive in new[] { Microsoft.Win32.Registry.LocalMachine, Microsoft.Win32.Registry.CurrentUser })
                try
                {
                    using (var k = hive.OpenSubKey(@"SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\" + exe))
                    {
                        var s = k == null ? null : k.GetValue("") as string; // csc 4.x = C# 5, no pattern matching
                        if (s != null) candidates.Add(s.Trim('"'));
                    }
                }
                catch { }
        foreach (var root in new[] { Environment.GetEnvironmentVariable("ProgramFiles(x86)"), Environment.GetEnvironmentVariable("ProgramFiles"), Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData) })
            if (!string.IsNullOrEmpty(root))
            {
                candidates.Add(Path.Combine(root, @"Microsoft\Edge\Application\msedge.exe"));
                candidates.Add(Path.Combine(root, @"Google\Chrome\Application\chrome.exe"));
            }
        foreach (var c in candidates) if (File.Exists(c)) return c;
        return null;
    }

    // Opens the app in its own chromeless window with a dedicated profile.
    // Returns the browser process to wait on, or null when it fell back to the default browser.
    static Process OpenWindow(int p, string path)
    {
        var browser = FindAppBrowser();
        if (browser == null) { OpenBrowser(p, path); return null; }
        var profile = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "RotorLab3D", "app-profile");
        Directory.CreateDirectory(profile);
        var area = Screen.PrimaryScreen.WorkingArea;
        int w = Math.Min(1680, area.Width - 40), h = Math.Min(1000, area.Height - 40);
        var args = "--app=\"http://127.0.0.1:" + p + "/" + path + "\" --user-data-dir=\"" + profile + "\"" +
                   " --window-size=" + w + "," + h + " --window-position=" + (area.Left + (area.Width - w) / 2) + "," + (area.Top + (area.Height - h) / 2) +
                   " --no-first-run --no-default-browser-check --disable-features=Translate,msEdgeSidebarV2 --disable-sync";
        try { return Process.Start(new ProcessStartInfo(browser, args) { UseShellExecute = false }); }
        catch { OpenBrowser(p, path); return null; }
    }

    static void OpenBrowser(int p, string path)
    {
        try { Process.Start("http://127.0.0.1:" + p + "/" + path); }
        catch (Exception ex) { MessageBox.Show("브라우저를 열지 못했습니다: " + ex.Message + "\n주소: http://127.0.0.1:" + p + "/", "Rotor Lab"); }
    }

    static void Serve(TcpListener listener)
    {
        while (true)
        {
            TcpClient client;
            try { client = listener.AcceptTcpClient(); } catch { return; }
            ThreadPool.QueueUserWorkItem(_ => Handle(client));
        }
    }

    static void Handle(TcpClient client)
    {
        using (client)
        {
            try
            {
                client.ReceiveTimeout = 10000;
                var stream = client.GetStream();
                var head = new StringBuilder();
                var buf = new byte[1];
                while (head.Length < 16384)
                {
                    if (stream.Read(buf, 0, 1) <= 0) return;
                    head.Append((char)buf[0]);
                    if (head.Length >= 4 && head.ToString(head.Length - 4, 4) == "\r\n\r\n") break;
                }
                var parts = head.ToString().Split(new[] { "\r\n" }, StringSplitOptions.None)[0].Split(' ');
                if (parts.Length < 2) return;
                string method = parts[0], target = parts[1];
                int q = target.IndexOfAny(new[] { '?', '#' });
                if (q >= 0) target = target.Substring(0, q);
                string path = Uri.UnescapeDataString(target).TrimStart('/');
                if (path == "") path = "index.html";
                if (path.Contains("..")) { Send(stream, 403, "text/plain", Encoding.UTF8.GetBytes("Forbidden"), method); return; }
                using (var res = Asm.GetManifestResourceStream("web/" + path.Replace('\\', '/')))
                {
                    if (res == null) { Send(stream, 404, "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("Not found"), method); return; }
                    var data = new byte[res.Length];
                    int read = 0;
                    while (read < data.Length) read += res.Read(data, read, data.Length - read);
                    string type;
                    if (!Mime.TryGetValue(Path.GetExtension(path), out type)) type = "application/octet-stream";
                    Send(stream, 200, type, data, method);
                }
            }
            catch { }
        }
    }

    static void Send(NetworkStream stream, int status, string type, byte[] body, string method)
    {
        string reason = status == 200 ? "OK" : status == 404 ? "Not Found" : "Forbidden";
        var header = "HTTP/1.1 " + status + " " + reason + "\r\nContent-Type: " + type + "\r\nContent-Length: " + body.Length +
                     "\r\nCache-Control: no-cache\r\nX-Content-Type-Options: nosniff\r\nConnection: close\r\n\r\n";
        var h = Encoding.ASCII.GetBytes(header);
        stream.Write(h, 0, h.Length);
        if (method != "HEAD") stream.Write(body, 0, body.Length);
        stream.Flush();
    }
}
