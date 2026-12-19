// Cầu nối giữa tiện ích BKE Sửa Tài Liệu và Claude Code, Codex (ChatGPT) nguyên bản có trên máy.
// Bấm đúp: tự cài cho tài khoản Windows này. Trình duyệt gọi: nhận đúng một việc, chạy chương trình của AI, trả kết quả.
// Chỉ làm được bốn việc cố định bên dưới; AI luôn chạy với mọi công cụ bị tắt, trong một thư mục tạm riêng.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Win32;

[assembly: AssemblyTitle("Cầu nối BKE với AI")]
[assembly: AssemblyProduct("BKE Sửa Tài Liệu")]
[assembly: AssemblyVersion("0.1.0.0")]

static class CauNoi
{
    const string Ten = "vn.bke.cau_noi", Goc = "chrome-extension://jkdgepnedhlfeacfjddeahjablfghfib/";
    static readonly string[] TrinhDuyet = { @"Software\Google\Chrome", @"Software\Microsoft\Edge", @"Software\Chromium" };
    static string ThuMuc { get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "BKE Cau Noi"); } }

    [STAThread]
    static int Main(string[] a)
    {
        if (a.Length > 0 && a[0].StartsWith("chrome-extension://")) return a[0] == Goc ? PhucVu() : 1;
        bool im = Array.IndexOf(a, "--im") >= 0, go = Array.IndexOf(a, "--go") >= 0;
        try
        {
            string noi = go ? Go() : Cai();
            if (!im) MessageBox.Show(noi, "Cầu nối BKE", MessageBoxButtons.OK, MessageBoxIcon.Information);
            return 0;
        }
        catch (Exception e)
        {
            if (!im) MessageBox.Show("Chưa làm được: " + e.Message, "Cầu nối BKE", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }

    static string Cai()
    {
        Directory.CreateDirectory(ThuMuc);
        string toi = Assembly.GetExecutingAssembly().Location, dich = Path.Combine(ThuMuc, "Cau-noi-AI.exe"), khai = Path.Combine(ThuMuc, Ten + ".json");
        if (!string.Equals(toi, dich, StringComparison.OrdinalIgnoreCase)) File.Copy(toi, dich, true);
        var d = new Dictionary<string, object> { { "name", Ten }, { "description", "Cau noi BKE voi AI" }, { "path", dich }, { "type", "stdio" }, { "allowed_origins", new[] { Goc } } };
        File.WriteAllText(khai, new JavaScriptSerializer().Serialize(d), new UTF8Encoding(false));
        foreach (string b in TrinhDuyet) using (RegistryKey k = Registry.CurrentUser.CreateSubKey(b + @"\NativeMessagingHosts\" + Ten)) k.SetValue("", khai);
        return "Đã cài xong cầu nối.\n\n" + (TimClaude() == null && TimCodex() == null ? "Nhưng máy này chưa có Codex (để dùng ChatGPT) hay Claude Code. Trợ lý AI sẽ chỉ chỗ tải." : "Hãy quay lại trình duyệt, mở Trợ lý AI và chọn AI bạn muốn dùng.") + "\n\nMuốn gỡ: chạy file Go-cau-noi.cmd.";
    }

    static string Go()
    {
        foreach (string b in TrinhDuyet) Registry.CurrentUser.DeleteSubKeyTree(b + @"\NativeMessagingHosts\" + Ten, false);
        foreach (string f in new[] { Ten + ".json", "Cau-noi-Claude.exe", "Cau-noi-AI.exe" }) { string p = Path.Combine(ThuMuc, f); if (File.Exists(p)) File.Delete(p); }
        if (Directory.Exists(ThuMuc) && Directory.GetFileSystemEntries(ThuMuc).Length == 0) Directory.Delete(ThuMuc);
        return "Đã gỡ cầu nối. Codex, Claude Code và tài khoản của bạn vẫn giữ nguyên.";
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
