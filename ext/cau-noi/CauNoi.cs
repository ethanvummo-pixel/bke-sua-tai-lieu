// Cầu nối giữa tiện ích BKE Sửa Tài Liệu và Claude Code, Codex (ChatGPT) nguyên bản có trên máy.
// Bấm đúp: đặt tiện ích và cầu nối vào máy cho tài khoản Windows này. Trình duyệt gọi: nhận đúng một việc, chạy chương trình của AI, trả kết quả.
// Chỉ làm được năm việc cố định bên dưới; AI luôn chạy với mọi công cụ bị tắt, trong một thư mục tạm riêng.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Win32;

[assembly: AssemblyTitle("Cài BKE Sửa Tài Liệu cho trình duyệt")]
[assembly: AssemblyProduct("BKE Sửa Tài Liệu")]
[assembly: AssemblyVersion("0.1.0.0")]

static class CauNoi
{
    const string Ten = "vn.bke.cau_noi", Goc = "chrome-extension://jkdgepnedhlfeacfjddeahjablfghfib/";
    static readonly string[] TrinhDuyet = { @"Software\Google\Chrome", @"Software\Microsoft\Edge", @"Software\Chromium" };

    [STAThread]
    static int Main(string[] a)
    {
        if (a.Length > 0 && a[0].StartsWith("chrome-extension://")) return a[0] == Goc ? PhucVu() : 1;
        int noi = Array.IndexOf(a, "--noi");
        if (noi >= 0 && noi + 1 < a.Length) thuMuc = Path.GetFullPath(a[noi + 1]);
        bool im = Array.IndexOf(a, "--im") >= 0;
        try
        {
            if (Array.IndexOf(a, "--go") >= 0) Go(); else Cai();
            if (im) return 0;
            Application.EnableVisualStyles();
            Application.Run(new CuaSo());
            return 0;
        }
        catch (Exception e)
        {
            if (!im) MessageBox.Show("Chưa cài được: " + e.Message + "\n\nHãy đóng trình duyệt rồi bấm đúp file này lần nữa.", "BKE Sửa Tài Liệu", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }

    static string thuMuc = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "BKE Cau Noi");
    internal static string TienIch { get { return Path.Combine(thuMuc, "Tien-ich"); } }

    // Đặt tiện ích và cầu nối vào chỗ cố định, khai báo cho trình duyệt. Chạy lại lần nữa là cập nhật
    static void Cai()
    {
        Directory.CreateDirectory(thuMuc);
        string toi = Assembly.GetExecutingAssembly().Location, dich = Path.Combine(thuMuc, "Cau-noi-AI.exe"), khai = Path.Combine(thuMuc, Ten + ".json"), moi = TienIch + ".moi", cu = TienIch + ".cu";
        if (!string.Equals(toi, dich, StringComparison.OrdinalIgnoreCase))
        {
            // Cầu nối cũ có thể đang chạy: Windows cho đổi tên chứ không cho ghi đè
            string bo = dich + "." + DateTime.Now.Ticks + ".cu";
            if (File.Exists(dich)) File.Move(dich, bo);
            File.Copy(toi, dich);
            foreach (string f in Directory.GetFiles(thuMuc, "*.cu")) try { File.Delete(f); } catch (Exception) { }
        }
        // Giải nén trọn vẹn ra chỗ mới rồi mới thay bản cũ
        Xoa(moi); Xoa(cu);
        using (Stream s = Assembly.GetExecutingAssembly().GetManifestResourceStream("tien-ich.zip"))
        using (var z = new ZipArchive(s)) z.ExtractToDirectory(moi);
        if (Directory.Exists(TienIch)) Directory.Move(TienIch, cu);
        Directory.Move(moi, TienIch);
        Xoa(cu);
        var d = new Dictionary<string, object> { { "name", Ten }, { "description", "Cau noi BKE voi AI" }, { "path", dich }, { "type", "stdio" }, { "allowed_origins", new[] { Goc } } };
        File.WriteAllText(khai, new JavaScriptSerializer().Serialize(d), new UTF8Encoding(false));
        foreach (string b in TrinhDuyet) using (RegistryKey k = Registry.CurrentUser.CreateSubKey(b + @"\NativeMessagingHosts\" + Ten)) k.SetValue("", khai);
    }
    static void Xoa(string d) { if (Directory.Exists(d)) Directory.Delete(d, true); }

    internal static void Go()
    {
        foreach (string b in TrinhDuyet) Registry.CurrentUser.DeleteSubKeyTree(b + @"\NativeMessagingHosts\" + Ten, false);
        Xoa(TienIch);
        foreach (string f in new[] { Ten + ".json", "Cau-noi-Claude.exe", "Cau-noi-AI.exe" }) { string p = Path.Combine(thuMuc, f); if (File.Exists(p)) File.Delete(p); }
        if (Directory.Exists(thuMuc) && Directory.GetFileSystemEntries(thuMuc).Length == 0) Directory.Delete(thuMuc);
    }

    // ---- Mở trang tiện ích ----
    // Chrome không nhận địa chỉ chrome:// từ chương trình khác, nên làm đúng như người dùng: dán vào thanh địa chỉ rồi nhấn Enter.
    // Chỉ gõ phím khi cửa sổ trình duyệt vừa mở đang ở trước mặt; không chắc thì thôi, để người dùng tự dán
    delegate bool XemCuaSo(IntPtr h, IntPtr l);
    [DllImport("user32.dll")] static extern bool EnumWindows(XemCuaSo f, IntPtr l);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
    [DllImport("user32.dll")] static extern bool AllowSetForegroundWindow(int pid);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);

    static string TieuDe(IntPtr h) { var s = new StringBuilder(300); GetWindowText(h, s, s.Capacity); return s.ToString(); }
    static string ChuongTrinh(IntPtr h)
    {
        uint pid;
        GetWindowThreadProcessId(h, out pid);
        try { using (Process p = Process.GetProcessById((int)pid)) return p.ProcessName; } catch (Exception) { return ""; }
    }
    static void Cho(int ms) { for (int t = 0; t < ms; t += 20) { Application.DoEvents(); Thread.Sleep(20); } }

    internal static void Chep(string t) { for (int i = 0; i < 5; i++) try { Clipboard.SetText(t); return; } catch (Exception) { Thread.Sleep(80); } }

    internal static bool MoTrang(string exe, string thamSo, string diaChi)
    {
        string ten = Path.GetFileNameWithoutExtension(exe);
        Func<List<IntPtr>> cuaSo = () =>
        {
            var l = new List<IntPtr>();
            EnumWindows((h, x) => { if (IsWindowVisible(h) && TieuDe(h) != "" && string.Equals(ChuongTrinh(h), ten, StringComparison.OrdinalIgnoreCase)) l.Add(h); return true; }, IntPtr.Zero);
            return l;
        };
        List<IntPtr> cu = cuaSo();
        LyDo = "";
        Chep(diaChi);
        AllowSetForegroundWindow(-1); // cho trình duyệt được đưa cửa sổ của nó lên trước
        using (Process.Start(exe, thamSo)) { }
        IntPtr moi = IntPtr.Zero;
        for (int t = 0; t < 15000 && moi == IntPtr.Zero; t += 100) { Cho(100); moi = cuaSo().Find(h => !cu.Contains(h)); }
        if (moi == IntPtr.Zero) { LyDo = "không thấy cửa sổ mới"; return false; }
        // Cửa sổ mới có khi nằm phía sau: đưa lên trước, rồi đợi tiêu đề đứng yên, tức là đã sẵn sàng nhận phím
        string truoc = null;
        for (int t = 0, yen = 0; t < 8000 && yen < 400; t += 100)
        {
            if (GetForegroundWindow() != moi) SetForegroundWindow(moi);
            Cho(100);
            string d = TieuDe(moi);
            yen = GetForegroundWindow() == moi && d != "" && d == truoc ? yen + 100 : 0;
            truoc = d;
        }
        for (int lan = 0; lan < 3; lan++)
        {
            foreach (string phim in new[] { "^l", "^v", "{ENTER}" })
            {
                if (GetForegroundWindow() != moi) { SetForegroundWindow(moi); Cho(150); }
                if (GetForegroundWindow() != moi) { LyDo = "cửa sổ khác đang ở trước: " + ChuongTrinh(GetForegroundWindow()); return false; }
                SendKeys.SendWait(phim);
                Cho(150);
            }
            for (int t = 0; t < 2500; t += 100) { if (TieuDe(moi) != truoc) return true; Cho(100); }
        }
        LyDo = "đã dán nhưng trang không đổi";
        return false;
    }
    internal static string LyDo = "";

    internal static string TimTrinhDuyet(out string ten)
    {
        foreach (var x in new[] { new[] { "chrome.exe", "Chrome" }, new[] { "msedge.exe", "Edge" } })
            foreach (RegistryKey goc in new[] { Registry.CurrentUser, Registry.LocalMachine })
                using (RegistryKey k = goc.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\App Paths\" + x[0]))
                {
                    string f = k == null ? null : k.GetValue("") as string;
                    if (f != null && File.Exists(f.Trim('"'))) { ten = x[1]; return f.Trim('"'); }
                }
        ten = "Chrome";
        return null;
    }

    static string Bien(string t) { return Environment.GetEnvironmentVariable(t) ?? ""; }
    static string TimClaude() { return Tim("claude.exe", Path.Combine(Bien("USERPROFILE"), @".local\bin")); }
    static string TimCodex()
    {
        string npm = Path.Combine(Bien("APPDATA"), @"npm\node_modules\@openai"), cuoi = @"vendor\x86_64-pc-windows-msvc\bin";
        return Tim("codex.exe", Path.Combine(Bien("LOCALAPPDATA"), @"Programs\OpenAI\Codex\bin"), Path.Combine(npm, @"codex\node_modules\@openai\codex-win32-x64", cuoi), Path.Combine(npm, "codex-win32-x64", cuoi), Path.Combine(npm, "codex", cuoi));
    }

    static string Tim(string ten, params string[] truoc)
    {
        var noi = new List<string>(truoc);
        noi.AddRange(Bien("PATH").Split(';'));
        foreach (string d in noi)
        {
            try { string f = Path.Combine(d.Trim().Trim('"'), ten); if (Path.IsPathRooted(f) && File.Exists(f)) return f; } catch (ArgumentException) { }
        }
        return null;
    }

    // ---- Nói chuyện với trình duyệt: 4 byte độ dài rồi tới JSON ----
    static byte[] DocDu(Stream s, int n)
    {
        var b = new byte[n];
        for (int i = 0; i < n;) { int k = s.Read(b, i, n - i); if (k <= 0) return null; i += k; }
        return b;
    }

    static void Tra(Dictionary<string, object> r)
    {
        byte[] b = new UTF8Encoding(false).GetBytes(new JavaScriptSerializer { MaxJsonLength = int.MaxValue }.Serialize(r));
        if (b.Length > 1000000) { Tra(new Dictionary<string, object> { { "loi", "loi" } }); return; }
        using (Stream o = Console.OpenStandardOutput()) { o.Write(BitConverter.GetBytes(b.Length), 0, 4); o.Write(b, 0, b.Length); o.Flush(); }
    }

    static Process dang;
    static string tam;
    static void Don(string d)
    {
        for (int i = 0; d != null && i < 10; i++) { try { if (Directory.Exists(d)) Directory.Delete(d, true); return; } catch (Exception) { Thread.Sleep(100); } }
    }
    static int PhucVu()
    {
        Stream vao = Console.OpenStandardInput();
        byte[] dau = DocDu(vao, 4);
        if (dau == null) return 0;
        int dai = BitConverter.ToInt32(dau, 0);
        if (dai <= 0 || dai > 8000000) return 1;
        byte[] than = DocDu(vao, dai);
        if (than == null) return 0;
        var m = new JavaScriptSerializer { MaxJsonLength = int.MaxValue }.Deserialize<Dictionary<string, object>>(Encoding.UTF8.GetString(than));
        // Tiện ích ngắt kết nối (bấm Dừng, đóng trang) thì dừng Claude luôn
        var canh = new Thread(() => { try { while (vao.ReadByte() >= 0) { } } catch (IOException) { } Giet(); Don(tam); Environment.Exit(0); }) { IsBackground = true };
        canh.Start();
        Tra(Lam(m));
        return 0;
    }

    static string Lay(Dictionary<string, object> m, string k) { object v; return m.TryGetValue(k, out v) ? v as string ?? "" : ""; }

    static Dictionary<string, object> Lam(Dictionary<string, object> m)
    {
        string viec = Lay(m, "viec");
        if (viec == "co-khong") return new Dictionary<string, object> { { "claude", TimClaude() != null }, { "chatgpt", TimCodex() != null } };
        bool gpt = Lay(m, "ai") == "chatgpt";
        string exe = gpt ? TimCodex() : TimClaude();
        if (viec == "cai") return exe != null ? Duoc() : CaiAI(gpt);
        if (exe == null) return new Dictionary<string, object> { { "loi", "chua-cai" } };
        switch (viec)
        {
            case "trang-thai": return Chay(exe, gpt ? new[] { "login", "status" } : new[] { "auth", "status", "--json" }, "", 30);
            case "dang-nhap": return Chay(exe, gpt ? new[] { "login" } : new[] { "auth", "login" }, "", 600);
            case "viet":
                if (gpt) return Chay(exe, ThamSoCodex(), Lay(m, "chu"), 240, Lay(m, "quy_tac"), Lay(m, "khuon"));
                return Chay(exe, new[] { "-p", "--safe-mode", "--tools", "", "--strict-mcp-config", "--no-session-persistence", "--output-format", "json", "--json-schema", Lay(m, "khuon"), "--system-prompt", Lay(m, "quy_tac") }, Lay(m, "chu"), 240);
            default: return new Dictionary<string, object> { { "loi", "loi" } };
        }
    }

    static Dictionary<string, object> Duoc() { return new Dictionary<string, object> { { "code", 0 }, { "out", "" }, { "err", "" } }; }
    // Chạy đúng lệnh cài mà OpenAI và Anthropic công bố; trình cài của họ tự kiểm tra file tải về
    static Dictionary<string, object> CaiAI(bool gpt)
    {
        Environment.SetEnvironmentVariable("CODEX_NON_INTERACTIVE", "1");
        string lenh = "[Net.ServicePointManager]::SecurityProtocol = 'Tls12'; irm " + (gpt ? "https://chatgpt.com/codex/install.ps1" : "https://claude.ai/install.ps1") + " | iex";
        var r = Chay(Path.Combine(Environment.SystemDirectory, @"WindowsPowerShell\v1.0\powershell.exe"), new[] { "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", lenh }, "", 1200);
        if (r.ContainsKey("loi")) return r;
        return (gpt ? TimCodex() : TimClaude()) != null ? Duoc() : new Dictionary<string, object> { { "loi", "chua-cai-duoc" } };
    }

    static string[] ThamSoCodex()
    {
        var a = new List<string> { "exec", "--ignore-user-config", "--ignore-rules", "--ephemeral", "--skip-git-repo-check", "-s", "read-only", "--json", "--color", "never", "--output-schema", "{tep}/khuon.json" };
        var c = new List<string> { "model_instructions_file=\"{tep}/quy-tac.md\"", "web_search=\"disabled\"", "model_reasoning_effort=\"low\"", "project_doc_max_bytes=0", "skills.bundled.enabled=false", "skills.include_instructions=false" };
        foreach (string t in "shell_tool unified_exec code_mode_host apps plugins remote_plugin browser_use browser_use_external in_app_browser computer_use image_generation view_image multi_agent hooks goals tool_suggest skill_mcp_dependency_install workspace_dependencies sleep_tool".Split(' ')) c.Add("features." + t + "=false");
        foreach (string x in c) { a.Add("-c"); a.Add(x); }
        a.Add("-");
        return a.ToArray();
    }

    // Bọc tham số đúng luật của Windows để dấu nháy, gạch chéo không bị hiểu sai
    static string Boc(string s)
    {
        var b = new StringBuilder("\"");
        int cheo = 0;
        foreach (char c in s)
        {
            if (c == '\\') { cheo++; continue; }
            b.Append('\\', c == '"' ? cheo * 2 + 1 : cheo).Append(c);
            cheo = 0;
        }
        return b.Append('\\', cheo * 2).Append('"').ToString();
    }

    static void Giet()
    {
        Process p = dang;
        if (p == null) return;
        try
        {
            if (p.HasExited) return;
            using (Process t = Process.Start(new ProcessStartInfo("taskkill.exe", "/PID " + p.Id + " /T /F") { UseShellExecute = false, CreateNoWindow = true })) t.WaitForExit(5000);
            if (!p.HasExited) p.Kill();
        }
        catch (Exception) { }
    }

    static Dictionary<string, object> Chay(string exe, string[] thamSo, string chu, int giay, string quyTac = null, string khuon = null)
    {
        string trong = Path.Combine(Path.GetTempPath(), "bke-ai-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(trong);
        tam = trong;
        if (quyTac != null) { File.WriteAllText(Path.Combine(trong, "quy-tac.md"), quyTac, new UTF8Encoding(false)); File.WriteAllText(Path.Combine(trong, "khuon.json"), khuon, new UTF8Encoding(false)); }
        thamSo = Array.ConvertAll(thamSo, s => s.Replace("{tep}", trong.Replace('\\', '/')));
        try
        {
            var i = new ProcessStartInfo(exe, string.Join(" ", Array.ConvertAll(thamSo, Boc))) { UseShellExecute = false, CreateNoWindow = true, WorkingDirectory = trong, RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true };
            using (Process p = Process.Start(i))
            {
                dang = p;
                var ra = new MemoryStream(); var loi = new MemoryStream();
                Task t1 = p.StandardOutput.BaseStream.CopyToAsync(ra), t2 = p.StandardError.BaseStream.CopyToAsync(loi);
                byte[] b = new UTF8Encoding(false).GetBytes(chu);
                try { p.StandardInput.BaseStream.Write(b, 0, b.Length); p.StandardInput.BaseStream.Close(); } catch (IOException) { }
                if (!p.WaitForExit(giay * 1000)) { Giet(); return new Dictionary<string, object> { { "loi", "cham" } }; }
                Task.WaitAll(new[] { t1, t2 }, 5000);
                string e = Encoding.UTF8.GetString(loi.ToArray());
                return new Dictionary<string, object> { { "code", p.ExitCode }, { "out", Encoding.UTF8.GetString(ra.ToArray()) }, { "err", e.Length > 2000 ? e.Substring(0, 2000) : e } };
            }
        }
        finally { Don(trong); }
    }
}

// Cửa sổ chỉ ba bước còn lại trong trình duyệt. Windows và Chrome không cho chương trình khác làm thay
class CuaSo : Form
{
    readonly Font to = new Font("Segoe UI", 12f), dam = new Font("Segoe UI", 12f, FontStyle.Bold);
    readonly Color xanh = Color.FromArgb(11, 93, 87);
    int y;
    float k;

    int P(int v) { return (int)(v * k); }
    Label Chu(string t, Font f, int x, int rong, Color mau)
    {
        var l = new Label { Text = t, Font = f, Left = P(x), Top = y, MaximumSize = new Size(P(rong), 0), AutoSize = true, ForeColor = mau };
        Controls.Add(l);
        return l;
    }
    Button Nut(string t, int x, int rong, bool chinh, EventHandler viec)
    {
        var b = new Button { Text = t, Font = new Font("Segoe UI", 11f, chinh ? FontStyle.Bold : FontStyle.Regular), Left = P(x), Top = y, Width = P(rong), Height = P(40), FlatStyle = FlatStyle.Flat, BackColor = chinh ? xanh : Color.White, ForeColor = chinh ? Color.White : Color.Black };
        b.FlatAppearance.BorderColor = chinh ? xanh : Color.Silver;
        b.Click += viec;
        Controls.Add(b);
        return b;
    }
    void Buoc(string so, string t) { Chu(so, dam, 28, 30, xanh); y = Chu(t, to, 58, 520, Color.Black).Bottom + P(8); }
    void Hinh(string ten, int rong, int cao)
    {
        using (Stream s = Assembly.GetExecutingAssembly().GetManifestResourceStream(ten))
            Controls.Add(new PictureBox { Image = new Bitmap(s), SizeMode = PictureBoxSizeMode.Zoom, BorderStyle = ten == "buoc-2.png" ? BorderStyle.FixedSingle : BorderStyle.None, Left = P(58), Top = y, Size = new Size(P(rong), P(cao)) });
        y += P(cao + 14);
    }

    public CuaSo()
    {
        using (Graphics g = CreateGraphics()) k = g.DpiX / 96f;
        string ten, exe = CauNoi.TimTrinhDuyet(out ten);
        Text = "BKE Sửa Tài Liệu"; BackColor = Color.White; FormBorderStyle = FormBorderStyle.FixedSingle; MaximizeBox = false; StartPosition = FormStartPosition.CenterScreen;
        Icon = Icon.ExtractAssociatedIcon(Assembly.GetExecutingAssembly().Location);
        y = P(22);
        y = Chu("Đã cài xong phần trên máy", new Font("Segoe UI", 18f, FontStyle.Bold), 26, 560, xanh).Bottom + P(4);
        y = Chu("Đã từng cài tiện ích bằng file này thì chỉ cần đóng cửa sổ, bấm lại biểu tượng BKE trên " + ten + ". Cài lần đầu thì làm thêm ba bước:", to, 28, 560, Color.DimGray).Bottom + P(16);
        Buoc("1", "Bấm nút dưới đây và chờ vài giây, trang Tiện ích của " + ten + " sẽ tự hiện ra.");
        Button m = null;
        Label bao = null;
        m = Nut("Mở trang Tiện ích", 58, 200, true, (s, e) =>
        {
            m.Enabled = false; m.Text = "Đang mở..."; bao.Text = "";
            // Nằm gọn ở góc để còn đọc được hai bước sau
            Rectangle r = Screen.FromControl(this).WorkingArea;
            Location = new Point(r.Right - Width - P(12), r.Bottom - Height - P(12)); TopMost = true;
            bool duoc = exe != null && CauNoi.MoTrang(exe, "--new-window", ten == "Edge" ? "edge://extensions" : "chrome://extensions");
            if (duoc) CauNoi.Chep(CauNoi.TienIch);
            bao.Text = duoc ? "Đã mở. Làm tiếp bước 2." : exe == null ? "Máy chưa có Chrome hoặc Edge." : "Nhấn Ctrl + V vào thanh địa chỉ rồi Enter.\n(" + CauNoi.LyDo + ")";
            m.Enabled = true; m.Text = "Mở trang Tiện ích";
        });
        y += P(10); bao = Chu("", new Font("Segoe UI", 10.5f), 270, 330, xanh); y += P(44);
        Buoc("2", "Nhìn lên góc trên bên phải màn hình, bật \"Chế độ dành cho nhà phát triển\" (Developer mode) như hình:");
        Hinh("buoc-2.png", 318, 56);
        Buoc("3", "Bấm \"Tải tiện ích đã giải nén\" (Load unpacked) ở góc trên bên trái:");
        Hinh("buoc-3a.png", 454, 48);
        y = Chu("Trong hộp hiện ra, nhấn Ctrl + V vào ô Thư mục (Folder), rồi bấm Chọn thư mục (Select Folder):", to, 58, 520, Color.Black).Bottom + P(8);
        Hinh("buoc-3b.png", 454, 48);
        y += P(4);
        Button c = null;
        c = Nut("Chép lại đường dẫn", 28, 190, false, (s, e) => { CauNoi.Chep(CauNoi.TienIch); c.Text = "Đã chép"; });
        Nut("Xong", 388, 100, false, (s, e) => Close());
        Nut("Gỡ bỏ", 498, 90, false, (s, e) =>
        {
            if (MessageBox.Show(this, "Gỡ BKE Sửa Tài Liệu khỏi trình duyệt trên máy này? Tài liệu của bạn không bị ảnh hưởng.", Text, MessageBoxButtons.YesNo, MessageBoxIcon.Question) != DialogResult.Yes) return;
            try { CauNoi.Go(); Close(); } catch (Exception x) { MessageBox.Show(this, "Chưa gỡ được: " + x.Message + "\nHãy đóng trình duyệt rồi thử lại.", Text); }
        });
        // Màn hình thấp thì cho cuộn, nút không bao giờ nằm ngoài màn hình
        int cao = y + P(60), toiDa = Screen.PrimaryScreen.WorkingArea.Height - P(48);
        ClientSize = new Size(P(612) + (cao > toiDa ? SystemInformation.VerticalScrollBarWidth : 0), Math.Min(cao, toiDa));
        AutoScroll = cao > toiDa;
    }
}
