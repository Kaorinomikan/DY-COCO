// 可可助手 · 安装向导
//
// 单文件、零第三方依赖：用 Windows 自带的 .NET Framework 4 编译运行，
// 所以只能写 C# 5 语法（不能用 $"..."、?. 、nameof、表达式体成员）。
// 出 exe 的脚本是 scripts/make-setup.py —— 改完本文件必须重跑它。
//
// 三屏：安装 → 照图装进浏览器 → 装好了。
// 浏览器规定「开发者模式 / 加载已解压 / 选文件夹」必须人手点，向导替不了，
// 所以第二屏是一张图 + 一句话 +【下一步】，商家照着图做。
//
// 环境变量（只给自动化测试用，商家不会设）：
//   DYC_TARGET   安装位置，默认 C:\DY-COCO
//   DYC_SILENT=1 不开窗口，装完即退：退出码 0 成功 / 1 失败（原因写 stderr）

using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Forms;

[assembly: AssemblyTitle("可可助手安装")]
[assembly: AssemblyDescription("可可助手 安装向导")]
[assembly: AssemblyProduct("可可助手")]

namespace CocoSetup
{
    static class Program
    {
        [DllImport("user32.dll")]
        private static extern bool SetProcessDPIAware();

        [DllImport("user32.dll")]
        public static extern bool DestroyIcon(IntPtr handle);

        public const string TargetDefault = @"C:\DY-COCO";
        public const string ShopUrl = "https://fxg.jinritemai.com/";

        [STAThread]
        public static int Main()
        {
            try { SetProcessDPIAware(); } catch { }
            string target = Environment.GetEnvironmentVariable("DYC_TARGET");
            if (string.IsNullOrEmpty(target)) target = TargetDefault;
            try { target = Path.GetFullPath(target).TrimEnd('\\'); }
            catch
            {
                Console.Error.WriteLine("DYC_TARGET 不是合法路径：" + target);
                return 2;
            }

            if (Environment.GetEnvironmentVariable("DYC_SILENT") == "1")
            {
                string err = Installer.Run(target, null);
                if (err != null) { Console.Error.WriteLine(err); return 1; }
                Console.Out.WriteLine("OK " + VersionInfo.PayloadVersion + " " + Installer.LastFileCount);
                return 0;
            }

            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new MainForm(target));
            return 0;
        }
    }

    static class Installer
    {
        public static int LastFileCount;

        /// <summary>把内置资源读成独立位图。GDI+ 要求画的时候源流还开着，所以先复制一份再关流。</summary>
        public static Image LoadImage(string name)
        {
            using (MemoryStream ms = new MemoryStream(ReadResource(name)))
            using (Image raw = Image.FromStream(ms)) { return new Bitmap(raw); }
        }

        public static byte[] ReadResource(string name)
        {
            using (Stream s = Assembly.GetExecutingAssembly().GetManifestResourceStream(name))
            {
                if (s == null) throw new InvalidOperationException("安装包里缺少内置资源：" + name);
                byte[] buf = new byte[s.Length];
                int read = 0;
                while (read < buf.Length)
                {
                    int n = s.Read(buf, read, buf.Length - read);
                    if (n <= 0) break;
                    read += n;
                }
                if (read != buf.Length) throw new InvalidOperationException("内置资源没读完整：" + name);
                return buf;
            }
        }

        /// <summary>把内置的插件文件释放到 target。成功返回 null，失败返回一句给人看的原因。</summary>
        public static string Run(string target, Action<int, int, string> progress)
        {
            // 读包和写盘分成两段：先把整个文件包读进内存并关掉，再开始写盘。
            // （zip 一关就不能再取里面的文件，两段混着写必出错。）
            List<KeyValuePair<string, byte[]>> files = new List<KeyValuePair<string, byte[]>>();
            using (MemoryStream ms = new MemoryStream(ReadResource("payload.zip"), false))
            using (ZipArchive zip = new ZipArchive(ms, ZipArchiveMode.Read))
            {
                foreach (ZipArchiveEntry e in zip.Entries)
                {
                    if (e.FullName.EndsWith("/")) continue;
                    using (MemoryStream buf = new MemoryStream())
                    {
                        using (Stream src = e.Open()) src.CopyTo(buf);
                        files.Add(new KeyValuePair<string, byte[]>(e.FullName, buf.ToArray()));
                    }
                }
            }
            // manifest.json 最后落盘：中途失败时浏览器读到的仍是旧清单，不会半新半旧。
            files.Sort(delegate(KeyValuePair<string, byte[]> a, KeyValuePair<string, byte[]> b)
            {
                bool ma = a.Key == "manifest.json", mb = b.Key == "manifest.json";
                return ma == mb ? string.CompareOrdinal(a.Key, b.Key) : (ma ? 1 : -1);
            });

            string prefix = target.TrimEnd('\\') + "\\";
            int done = 0;
            foreach (KeyValuePair<string, byte[]> kv in files)
            {
                string rel = kv.Key.Replace('/', '\\');
                byte[] data = kv.Value;
                string dest = Path.GetFullPath(Path.Combine(target, rel));
                if (!dest.StartsWith(prefix, StringComparison.OrdinalIgnoreCase))
                    return "安装包里的文件路径不正常：" + rel;

                string dir = Path.GetDirectoryName(dest);
                string tmp = dest + ".tmp";
                try
                {
                    Directory.CreateDirectory(dir);
                    // 先写临时文件 → 读回逐字节核对 → 再覆盖正式文件。
                    // 核对不过就不覆盖，目标里不会留下半截文件。
                    File.WriteAllBytes(tmp, data);
                    byte[] back = File.ReadAllBytes(tmp);
                    bool same = back.Length == data.Length;
                    for (int i = 0; same && i < data.Length; i++) same = back[i] == data[i];
                    if (!same) { File.Delete(tmp); return "文件写入后核对不上，可能被安全软件改动：" + rel; }
                    File.Copy(tmp, dest, true);
                    File.Delete(tmp);
                }
                catch (Exception ex)
                {
                    try { File.Delete(tmp); } catch { }
                    return NoWrite(dir, rel, ex);
                }
                done++;
                if (progress != null) progress(done, files.Count, rel);
            }
            LastFileCount = done;

            // 末尾再对一次版本：目标里必须是这次要装的清单。
            string installed = ReadInstalledVersion(target);
            if (installed != VersionInfo.PayloadVersion)
                return "安装后清单版本对不上（应为 " + VersionInfo.PayloadVersion + "，实际 " + (installed ?? "读不到") + "），请重新安装。";
            return null;
        }

        private static string NoWrite(string dir, string rel, Exception ex)
        {
            if (ex is UnauthorizedAccessException || ex is IOException)
                return "写不进去「" + rel + "」。多半是安全软件拦了，或这个位置需要管理员权限。"
                     + "安全软件弹窗请点【允许】，然后点【重试】；还不行就点【以管理员身份重试】。";
            return "安装出错了：" + ex.Message;
        }

        public static string ReadInstalledVersion(string target)
        {
            try
            {
                string text = File.ReadAllText(Path.Combine(target, "manifest.json"), Encoding.UTF8);
                Match m = Regex.Match(text, "\"version\"\\s*:\\s*\"([^\"]+)\"");
                return m.Success ? m.Groups[1].Value : null;
            }
            catch { return null; }
        }

        /// <summary>按点分四段的版本号比大小：a&lt;b 返回负数，相等 0，a&gt;b 正数。</summary>
        public static int CompareVersion(string a, string b)
        {
            string[] pa = (a ?? "").Split('.');
            string[] pb = (b ?? "").Split('.');
            for (int i = 0; i < Math.Max(pa.Length, pb.Length); i++)
            {
                int x = i < pa.Length ? ParseNum(pa[i]) : 0;
                int y = i < pb.Length ? ParseNum(pb[i]) : 0;
                if (x != y) return x < y ? -1 : 1;
            }
            return 0;
        }

        private static int ParseNum(string s)
        {
            int n;
            return int.TryParse(s, out n) ? n : 0;
        }
    }

    sealed class Picture : Control
    {
        private Image image;
        public Picture()
        {
            SetStyle(ControlStyles.AllPaintingInWmPaint | ControlStyles.UserPaint
                   | ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw, true);
            BackColor = Color.White;
        }
        public Image Photo
        {
            get { return image; }
            set { image = value; Invalidate(); }
        }
        protected override void OnPaint(PaintEventArgs e)
        {
            e.Graphics.Clear(BackColor);
            Rectangle client = ClientRectangle;
            if (image != null && client.Width > 2 && client.Height > 2)
            {
                Rectangle box = new Rectangle(client.X + 1, client.Y + 1, client.Width - 2, client.Height - 2);
                double s = Math.Min((double)box.Width / image.Width, (double)box.Height / image.Height);
                int w = Math.Max(1, (int)Math.Round(image.Width * s));
                int h = Math.Max(1, (int)Math.Round(image.Height * s));
                Rectangle r = new Rectangle(box.X + (box.Width - w) / 2, box.Y + (box.Height - h) / 2, w, h);
                e.Graphics.InterpolationMode = InterpolationMode.HighQualityBicubic;
                e.Graphics.PixelOffsetMode = PixelOffsetMode.HighQuality;
                e.Graphics.DrawImage(image, r);
            }
            using (Pen pen = new Pen(Color.FromArgb(0xE4, 0xE5, 0xE8)))
            {
                if (DrawBorder) e.Graphics.DrawRectangle(pen, client.X, client.Y, client.Width - 1, client.Height - 1);
            }
        }
        private bool drawBorder = true;
        /// <summary>步骤图要一圈细边框；Logo 自带圆角底色，不要边框。</summary>
        public bool DrawBorder
        {
            get { return drawBorder; }
            set { drawBorder = value; Invalidate(); }
        }
    }

    /// <summary>绿色圆圈里的对勾。</summary>
    sealed class CheckMark : Control
    {
        public CheckMark()
        {
            SetStyle(ControlStyles.AllPaintingInWmPaint | ControlStyles.UserPaint
                   | ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw
                   | ControlStyles.SupportsTransparentBackColor, true);
            BackColor = Color.Transparent;
        }
        protected override void OnPaint(PaintEventArgs e)
        {
            Color ok = Color.FromArgb(0x2E, 0x7D, 0x52);
            Rectangle r = new Rectangle(1, 1, Width - 3, Height - 3);
            using (Pen pen = new Pen(ok, Math.Max(2f, Width / 22f)))
            {
                e.Graphics.SmoothingMode = SmoothingMode.AntiAlias;
                e.Graphics.DrawEllipse(pen, r);
                float u = Width / 24f;
                e.Graphics.DrawLine(pen, 7f * u, 12.5f * u, 10.5f * u, 16f * u);
                e.Graphics.DrawLine(pen, 10.5f * u, 16f * u, 17f * u, 8.5f * u);
            }
        }
    }

    sealed class MainForm : Form
    {
        private static readonly Color Ink = Color.FromArgb(0x1F, 0x23, 0x28);
        private static readonly Color Ink2 = Color.FromArgb(0x5B, 0x61, 0x69);
        private static readonly Color Ink3 = Color.FromArgb(0x8B, 0x91, 0x99);
        private static readonly Color Accent = Color.FromArgb(0x00, 0x75, 0xFF);
        private static readonly Color Line = Color.FromArgb(0xCF, 0xD2, 0xD6);
        private static readonly Color Risk = Color.FromArgb(0xB2, 0x3A, 0x2F);

        private readonly string target;
        private readonly float scale;
        private bool installing;

        private Panel screen1, screen2, screen3;
        private Label s1State, s1ProgressText, s1Hint;
        private Button s1Main, s1Admin;
        private ProgressBar s1Bar;
        private Label s2Counter, s2Title, s2Note, s2Path;
        private TextBox s2PathBox;
        private Picture s2Picture;
        private Button s2Prev, s2Next, s2Copy;
        private int step;

        public MainForm(string targetPath)
        {
            target = targetPath;
            scale = DeviceScale();
            Text = "可可助手 · 安装";
            FormBorderStyle = FormBorderStyle.FixedSingle;
            MaximizeBox = false;
            ShowInTaskbar = true;
            StartPosition = FormStartPosition.CenterScreen;
            Icon = LoadFormIcon();
            AutoScaleMode = AutoScaleMode.None;
            BackColor = Color.White;
            Font = new Font("Microsoft YaHei", 9f, FontStyle.Regular, GraphicsUnit.Point);

            BuildScreen1();
            BuildScreen2();
            BuildScreen3();
            ShowScreen(1);
        }

        private float DeviceScale()
        {
            // 先量本机缩放，再按它把所有尺寸换算成物理像素（高分屏不糊）。
            using (Graphics g = CreateGraphics()) { return g.DpiX / 96f; }
        }

        /// <summary>标题栏用可可助手自己的 Logo。exe 文件图标由 make-setup.py 的 /win32icon 负责；
        /// 这里不能内嵌 ico（会与 /win32icon 的标识符撞车），所以从 Logo 位图现场生成。</summary>
        private Icon LoadFormIcon()
        {
            try
            {
                using (Bitmap bmp = (Bitmap)Installer.LoadImage("logo.png"))
                {
                    IntPtr handle = bmp.GetHicon();
                    Icon icon = Icon.FromHandle(handle);
                    Icon copy = (Icon)icon.Clone();   // 复制一份独立的，原句柄可以放心销毁
                    Program.DestroyIcon(handle);
                    return copy;
                }
            }
            catch { return null; }
        }
        private int S(int v) { return (int)Math.Round(v * scale); }
        private Rectangle R(int x, int y, int w, int h) { return new Rectangle(S(x), S(y), S(w), S(h)); }
        private static Font F(float pt, FontStyle style)
        {
            return new Font("Microsoft YaHei", pt, style, GraphicsUnit.Point);
        }

        private static void StylePrimary(Button b)
        {
            b.FlatStyle = FlatStyle.Flat;
            b.FlatAppearance.BorderSize = 0;
            b.BackColor = Accent;
            b.ForeColor = Color.White;
            b.Font = F(10.5f, FontStyle.Bold);
            b.Cursor = Cursors.Hand;
            b.FlatAppearance.MouseOverBackColor = ControlPaint.Light(Accent, 0.12f);
            b.FlatAppearance.MouseDownBackColor = ControlPaint.Dark(Accent, 0.1f);
        }
        private static void StyleSecondary(Button b)
        {
            b.FlatStyle = FlatStyle.Flat;
            b.FlatAppearance.BorderSize = 1;
            b.FlatAppearance.BorderColor = Line;
            b.BackColor = Color.White;
            b.ForeColor = Ink;
            b.Font = F(10f, FontStyle.Regular);
            b.Cursor = Cursors.Hand;
            b.FlatAppearance.MouseOverBackColor = Color.FromArgb(0xF7, 0xF7, 0xF8);
            b.FlatAppearance.MouseDownBackColor = Color.FromArgb(0xEE, 0xF0, 0xF2);
        }
        private Label Label(string text, float pt, Color color, Rectangle bounds, FontStyle style)
        {
            Label l = new Label();
            l.Text = text;
            l.Font = F(pt, style);
            l.ForeColor = color;
            l.BackColor = Color.Transparent;
            l.Bounds = bounds;
            l.TextAlign = ContentAlignment.MiddleCenter;
            return l;
        }

        // ---------------- 第一屏：安装 ----------------
        private void BuildScreen1()
        {
            screen1 = new Panel();
            screen1.BackColor = Color.White;
            screen1.Size = R(0, 0, 560, 356).Size;

            Picture logo = new Picture();
            logo.DrawBorder = false;
            logo.Photo = Installer.LoadImage("logo.png");
            logo.Bounds = R(248, 34, 64, 64);
            logo.BackColor = Color.White;
            screen1.Controls.Add(logo);

            screen1.Controls.Add(Label("装到这台电脑", 15f, Ink, R(0, 112, 560, 30), FontStyle.Bold));
            screen1.Controls.Add(Label("位置：" + target, 10.5f, Ink2, R(0, 146, 560, 26), FontStyle.Regular));

            s1State = Label("", 10f, Ink2, R(0, 172, 560, 24), FontStyle.Regular);
            s1State.Visible = false;
            screen1.Controls.Add(s1State);

            s1Main = new Button();
            s1Main.Bounds = R(170, 204, 220, 42);
            s1Main.Text = MainButtonText();
            StylePrimary(s1Main);
            s1Main.Click += delegate { StartInstall(); };
            screen1.Controls.Add(s1Main);

            s1Admin = new Button();
            s1Admin.Text = "以管理员身份重试";
            s1Admin.Bounds = R(190, 254, 180, 30);
            StyleSecondary(s1Admin);
            s1Admin.Visible = false;
            s1Admin.Click += delegate { RunAsAdmin(); };
            screen1.Controls.Add(s1Admin);

            s1Bar = new ProgressBar();
            s1Bar.Bounds = R(180, 214, 200, 6);
            s1Bar.Minimum = 0;
            s1Bar.Maximum = 100;
            s1Bar.Visible = false;
            screen1.Controls.Add(s1Bar);

            s1ProgressText = Label("", 8.5f, Ink3, R(0, 254, 560, 22), FontStyle.Regular);
            s1ProgressText.Visible = false;
            screen1.Controls.Add(s1ProgressText);

            s1Hint = Label("不装后台程序 · 开机不自动运行 · 用完就可以关 · 插件版本 " + VersionInfo.PayloadVersion,
                9f, Ink3, R(0, 318, 560, 24), FontStyle.Regular);
            screen1.Controls.Add(s1Hint);

            string installed = Installer.ReadInstalledVersion(target);
            if (installed != null)
            {
                s1State.Text = "这台电脑已经装过 " + installed + "，这次会覆盖成最新版，设置不会丢。";
                s1State.ForeColor = Ink2;
                s1State.Visible = true;
            }
            Controls.Add(screen1);
        }

        private string MainButtonText()
        {
            string installed = Installer.ReadInstalledVersion(target);
            if (installed == null) return "安装";
            return Installer.CompareVersion(installed, VersionInfo.PayloadVersion) < 0
                ? "更新到 " + VersionInfo.PayloadVersion : "修复文件";
        }

        private void StartInstall()
        {
            if (installing) return;
            installing = true;
            ControlBox = false;
            s1Main.Enabled = false;
            s1Main.Text = "正在安装…";
            s1Admin.Visible = false;
            s1State.Visible = false;
            s1Bar.Visible = true;
            s1ProgressText.Visible = true;
            s1Bar.Value = 0;
            s1ProgressText.Text = "正在复制文件…";

            Thread t = new Thread(delegate()
            {
                string err = Installer.Run(target, delegate(int done, int total, string rel)
                {
                    try
                    {
                        BeginInvoke((MethodInvoker)delegate
                        {
                            int pct = (int)Math.Round(100.0 * done / Math.Max(1, total));
                            s1Bar.Value = Math.Min(100, pct);
                            s1ProgressText.Text = string.Format("已复制 {0} / {1}", done, total);
                        });
                    }
                    catch { }
                });
                try
                {
                    BeginInvoke((MethodInvoker)delegate { InstallDone(err); });
                }
                catch { }
            });
            t.IsBackground = true;
            t.Start();
        }

        private void InstallDone(string err)
        {
            installing = false;
            ControlBox = true;
            if (err != null)
            {
                s1Bar.Visible = false;
                s1ProgressText.Visible = false;
                s1Main.Text = "重试";
                s1Main.Enabled = true;
                s1Admin.Visible = true;
                s1State.Text = err;
                s1State.ForeColor = Risk;
                s1State.Visible = true;
                return;
            }
            ShowScreen(2);
        }

        private void RunAsAdmin()
        {
            try
            {
                ProcessStartInfo psi = new ProcessStartInfo(Application.ExecutablePath, "");
                psi.Verb = "runas";
                psi.UseShellExecute = true;
                Process.Start(psi);
                Close();
            }
            catch (Exception ex)
            {
                s1State.Text = "没能以管理员身份重新启动：" + ex.Message;
                s1State.ForeColor = Risk;
                s1State.Visible = true;
            }
        }

        // ---------------- 第二屏：照图装进浏览器 ----------------
        private static readonly string[] StepTitles =
        {
            "右键点浏览器右上角的扩展图标",
            "打开右上角的「开发者模式」开关",
            "点「加载已解压的扩展程序」，选择安装文件夹",
        };
        private static readonly string[] StepNotes =
        {
            "先打开你平时卖货用的浏览器，再照图做。下面以 360 极速浏览器为例。",
            "开关打开后，页面左上角会出现「加载已解压的扩展程序」按钮。",
            "弹出选文件夹的窗口后，点一下窗口里的文件夹输入位置，按 Ctrl+V，再回车。",
        };

        private void BuildScreen2()
        {
            screen2 = new Panel();
            screen2.BackColor = Color.White;
            // 路径区(508~570)与按钮行(582~622)各占一段，互不挨着；窗口加高到 640
            screen2.Size = R(0, 0, 560, 640).Size;

            s2Counter = Label("", 9.5f, Ink3, R(0, 14, 560, 22), FontStyle.Regular);
            s2Title = Label("", 12.5f, Ink, R(0, 36, 560, 30), FontStyle.Bold);
            s2Picture = new Picture();
            s2Picture.Bounds = R(40, 72, 480, 360);
            s2Note = Label("", 10.5f, Ink2, R(28, 444, 504, 56), FontStyle.Regular);
            s2PathBox = new TextBox();
            s2PathBox.ReadOnly = true;
            s2PathBox.BorderStyle = BorderStyle.FixedSingle;
            s2PathBox.BackColor = Color.FromArgb(0xF7, 0xF7, 0xF8);
            s2PathBox.ForeColor = Ink;
            s2PathBox.Font = F(10.5f, FontStyle.Regular);
            s2PathBox.Bounds = R(28, 508, 330, 34);
            s2PathBox.Text = target;
            s2Copy = new Button();
            s2Copy.Text = "复制安装位置";
            s2Copy.Bounds = R(372, 506, 160, 36);
            StyleSecondary(s2Copy);
            s2Copy.Click += delegate { CopyTarget(); };
            s2Path = Label("安装位置已复制好。弹出选文件夹的窗口后，按 Ctrl+V 再回车。",
                10f, Ink3, R(28, 546, 504, 24), FontStyle.Regular);

            s2Prev = new Button();
            s2Prev.Text = "上一步";
            s2Prev.Bounds = R(40, 582, 120, 40);
            StyleSecondary(s2Prev);
            s2Prev.Click += delegate { ShowStep(step - 1); };

            s2Next = new Button();
            s2Next.Bounds = R(380, 582, 140, 40);
            StylePrimary(s2Next);
            s2Next.Click += delegate
            {
                if (step >= StepTitles.Length) { ShowScreen(3); return; }
                ShowStep(step + 1);
            };

            screen2.Controls.AddRange(new Control[] { s2Counter, s2Title, s2Picture, s2Note, s2PathBox, s2Copy, s2Path, s2Prev, s2Next });
            Controls.Add(screen2);
            ShowStep(1);
        }

        private void ShowStep(int n)
        {
            if (n < 1 || n > StepTitles.Length) return;
            step = n;
            s2Counter.Text = string.Format("第 {0} 步 / 共 {1} 步", n, StepTitles.Length);
            // 标题里不拼安装路径：路径一长就截断，路径在下面框里本来就有
            s2Title.Text = StepTitles[n - 1];
            s2Note.Text = StepNotes[n - 1];
            s2Picture.Photo = Installer.LoadImage("step" + n + ".png");
            s2Prev.Visible = n > 1;
            s2Next.Text = n == StepTitles.Length ? "我装好了" : "下一步";
            // 第三步才需要粘贴安装位置：只在这一步把路径放进剪贴板，前两步不占剪贴板。
            bool needPath = n == StepTitles.Length;
            s2PathBox.Visible = needPath;
            s2Copy.Visible = needPath;
            s2Path.Visible = needPath;
            // 前两步没有路径框，说明文字下移到空白区正中，免得图和按钮之间空一大块
            s2Note.Bounds = needPath ? R(28, 444, 504, 56) : R(28, 468, 504, 56);
            if (needPath) CopyTarget();
        }

        private void CopyTarget()
        {
            try
            {
                Clipboard.SetText(target, TextDataFormat.UnicodeText);
                s2Path.Text = "安装位置已复制好。弹出选文件夹的窗口后，按 Ctrl+V 再回车。";
            }
            catch
            {
                s2Path.Text = "复制没成功（剪贴板正被别的程序占用）。请点【复制安装位置】再试。";
            }
        }

        // ---------------- 第三屏：装好了 ----------------
        private void BuildScreen3()
        {
            screen3 = new Panel();
            screen3.BackColor = Color.White;
            // 高度在末尾定（底部两段小字的位置定了才知道）
            CheckMark mark = new CheckMark();
            mark.Bounds = R(256, 36, 48, 48);
            screen3.Controls.Add(mark);

            screen3.Controls.Add(Label("装好了", 15f, Ink, R(0, 100, 560, 30), FontStyle.Bold));
            screen3.Controls.Add(Label("打开抖店后台的商品列表，页面左下角出现绿色小条「DY-COCO」，就说明装成功了。",
                10.5f, Ink2, R(28, 134, 504, 46), FontStyle.Regular));

            Button open = new Button();
            open.Text = "打开抖店看看";
            open.Bounds = R(170, 190, 220, 42);
            StylePrimary(open);
            open.Click += delegate
            {
                try { Process.Start(new ProcessStartInfo(Program.ShopUrl) { UseShellExecute = true }); }
                catch (Exception ex) { MessageBox.Show(this, "没能打开浏览器：" + ex.Message, "可可助手 · 安装"); }
            };
            screen3.Controls.Add(open);

            Button close = new Button();
            close.Text = "关闭";
            close.Bounds = R(200, 240, 160, 32);
            StyleSecondary(close);
            close.Click += delegate { Close(); };
            screen3.Controls.Add(close);

            // 两段小字各占一个标签：路径长时第一段会折成两行，不能和第二段共用一行位置
            Label foot1 = Label("别删、别移动、别改名 " + target + "。以后更新在插件里点，不用再跑这个向导。",
                9.5f, Ink3, R(20, 282, 520, 48), FontStyle.Regular);
            Label foot2 = Label("哪天页面上的按钮不见了：打开浏览器的扩展页，把右上角的开发者模式开关再打开。",
                9.5f, Ink3, R(20, 332, 520, 26), FontStyle.Regular);
            screen3.Controls.Add(foot1);
            screen3.Controls.Add(foot2);
            screen3.Size = R(0, 0, 560, 376).Size;
            Controls.Add(screen3);
        }

        private void ShowScreen(int n)
        {
            screen1.Visible = n == 1;
            screen2.Visible = n == 2;
            screen3.Visible = n == 3;
            // 不置顶：商家要来回对照浏览器，压在上面反而挡视线。
            // 要让开就点标题栏的横杠最小化（缩到任务栏，不进托盘）。
            Panel p = n == 1 ? screen1 : (n == 2 ? screen2 : screen3);
            ClientSize = p.Size;
            CenterOnScreen();
        }

        private void CenterOnScreen()
        {
            // 切屏会改窗口大小，跟着把窗口挪回屏幕正中（工作区内，不压任务栏）
            Rectangle work = Screen.FromControl(this).WorkingArea;
            Left = work.Left + Math.Max(0, (work.Width - Width) / 2);
            Top = work.Top + Math.Max(0, (work.Height - Height) / 2);
        }
    }
}
