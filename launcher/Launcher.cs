using System;
using System.IO;
using System.Drawing;
using System.Diagnostics;
using System.Reflection;
using System.Runtime.Serialization.Json;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Windows.Forms;

[assembly: AssemblyTitle("Inishmore OS")]
[assembly: AssemblyProduct("Inishmore OS")]
[assembly: AssemblyCopyright("Copyright © Eric Kulbiej")]
[assembly: AssemblyVersion("1.2.1.0")]

[Serializable]
public class HostStatus {
    public string state, version, url, lan, database, history, message, checkedAt, running;
    public bool canCheck;
}

sealed class Launcher : Form {
    static readonly string Root = Path.GetDirectoryName(Assembly.GetExecutingAssembly().Location);
    readonly NotifyIcon tray = new NotifyIcon();
    readonly Process manager = new Process();
    readonly ToolStripMenuItem openItem, checkItem, stopItem;
    readonly Button open, check, stop;
    readonly Label status, version, address, lan, database, update, last;
    readonly LinkLabel log;
    readonly ToolTip tips = new ToolTip();
    readonly Color ink = Color.FromArgb(25,29,37), muted = Color.FromArgb(87,99,117);
    readonly Color blue = Color.FromArgb(8,101,216);
    readonly EventWaitHandle restore;
    string url, history, diagnostic;
    bool opened, quitting, failed, finished;
    readonly System.Windows.Forms.Timer pulse = new System.Windows.Forms.Timer();

    [STAThread]
    static void Main() {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        try {
            string key;
            using (var hash = SHA256.Create())
                key = BitConverter.ToString(hash.ComputeHash(Encoding.UTF8.GetBytes(Root.ToLowerInvariant()))).Replace("-", "");
            using (var mutex = new Mutex(false, "Local\\InishmoreOS-" + key))
            using (var signal = new EventWaitHandle(false, EventResetMode.AutoReset, "Local\\InishmoreOS-restore-" + key)) {
                bool owner;
                try { owner = mutex.WaitOne(0); } catch (AbandonedMutexException) { owner = true; }
                if (!owner) { signal.Set(); return; }
                try {
                    using (var gui = new Launcher(signal)) {
                        gui.RunHost();
                        Application.Run();
                    }
                } finally { mutex.ReleaseMutex(); }
            }
        } catch (Exception ex) { MessageBox.Show(ex.Message, "Inishmore OS", MessageBoxButtons.OK, MessageBoxIcon.Error); }
    }

    Label AddLabel(Control parent, string text, int x, int y, int w, int h, float size, Color colour, bool bold) {
        var label = new Label {Text=text, Bounds=new Rectangle(x,y,w,h), AutoEllipsis=true,
            TextAlign=ContentAlignment.MiddleLeft, BackColor=Color.Transparent, ForeColor=colour,
            Font=new Font("Segoe UI",size,bold ? FontStyle.Bold : FontStyle.Regular), UseMnemonic=false};
        parent.Controls.Add(label);
        return label;
    }

    Button ActionButton(string caption, int x, int width, bool primary, EventHandler click) {
        var b = new Button {Text=caption, Bounds=new Rectangle(x,412,width,36), FlatStyle=FlatStyle.Flat,
            BackColor=primary ? blue : Color.White, ForeColor=primary ? Color.White : ink, Cursor=Cursors.Hand};
        b.FlatAppearance.BorderColor = primary ? blue : Color.FromArgb(204,214,228);
        b.Click += click;
        Controls.Add(b);
        return b;
    }

    Launcher(EventWaitHandle signal) {
        restore = signal;
        Text = "Inishmore OS";
        Font = new Font("Segoe UI",10);
        AutoScaleDimensions = new SizeF(96,96);
        AutoScaleMode = AutoScaleMode.Dpi;
        ClientSize = new Size(660,500);
        StartPosition = FormStartPosition.CenterScreen;
        FormBorderStyle = FormBorderStyle.FixedSingle;
        MaximizeBox = false;
        BackColor = Color.FromArgb(246,247,249);
        var assembly = Assembly.GetExecutingAssembly();
        Icon = new Icon(assembly.GetManifestResourceStream("Inishmore.ico"),32,32);
        var hero = new Panel {Bounds=new Rectangle(0,0,660,164),
            BackgroundImage=Image.FromStream(assembly.GetManifestResourceStream("Vessel.png")),
            BackgroundImageLayout=ImageLayout.Stretch};
        Controls.Add(hero);
        hero.Controls.Add(new PictureBox {Image=Icon.ToBitmap(), Bounds=new Rectangle(24,22,28,28), SizeMode=PictureBoxSizeMode.Zoom});
        AddLabel(hero,"INISHMORE OS",59,23,186,26,10,blue,true);
        AddLabel(hero,"Isle of Inishmore",22,51,275,44,19,ink,true);
        AddLabel(hero,"Dover  ·  Calais",24,95,196,26,11,muted,false);

        status = AddLabel(this,"Starting host…",23,175,250,34,14,ink,true);
        version = AddLabel(this,"",277,176,359,32,10,muted,false);
        version.TextAlign = ContentAlignment.MiddleRight;
        var card = new Panel {Bounds=new Rectangle(24,219,612,118),BackColor=Color.White};
        Controls.Add(card);
        string[] names = {"This computer","Onboard LAN","Database"};
        var fields = new Label[3];
        for (int i=0; i<3; i++) {
            AddLabel(card,names[i],14,8+i*34,136,32,10,muted,false);
            fields[i] = AddLabel(card,"—",150,8+i*34,448,32,10,ink,false);
        }
        address = fields[0]; lan = fields[1]; database = fields[2];
        update = AddLabel(this,"Opening the database…",24,345,612,28,10,ink,true);
        last = AddLabel(this,"",24,372,380,24,9,muted,false);
        log = new LinkLabel {Text="View update log",Bounds=new Rectangle(516,372,127,24),
            TextAlign=ContentAlignment.MiddleLeft, LinkColor=blue, Visible=false};
        log.LinkClicked += delegate { if (File.Exists(history)) Launch(history); };
        Controls.Add(log);
        stop = ActionButton("Stop host",24,108,false,delegate { Quit(); });
        check = ActionButton("Check for updates",280,172,false,delegate { CheckNow(); });
        open = ActionButton("Open dashboard",462,174,true,delegate { Open(); });
        AddLabel(this,"Copyright © Eric Kulbiej",24,458,400,28,9,muted,false);

        var menu = new ContextMenuStrip();
        openItem = new ToolStripMenuItem("Open dashboard",null,delegate { Open(); });
        checkItem = new ToolStripMenuItem("Check for updates now",null,delegate { CheckNow(); });
        stopItem = new ToolStripMenuItem("Stop host",null,delegate { Quit(); });
        menu.Items.Add(openItem);
        menu.Items.Add("Show host window",null,delegate { Reveal(); });
        menu.Items.Add(checkItem);
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add(stopItem);
        openItem.Enabled = open.Enabled = checkItem.Enabled = check.Enabled = false;
        tray.ContextMenuStrip = menu;
        tray.Icon = Icon;
        tray.Text = "Inishmore OS";
        tray.DoubleClick += delegate { Reveal(); };
        tray.Visible = true;
        Resize += delegate { if (WindowState == FormWindowState.Minimized) Hide(); };
        FormClosing += delegate(object sender, FormClosingEventArgs e) {
            if (!quitting && e.CloseReason == CloseReason.UserClosing) {
                e.Cancel = true;
                if (failed || finished) Quit(); else Hide();
            }
        };
        pulse.Interval = 200;
        pulse.Tick += delegate { if (restore.WaitOne(0)) { Reveal(); if (Environment.GetEnvironmentVariable("INISHMORE_NO_BROWSER") != "1") Open(); } };
        pulse.Start();
    }

    void Reveal() { Show(); WindowState=FormWindowState.Normal; Activate(); }
    void Launch(string target) {
        try { Process.Start(new ProcessStartInfo(target) {UseShellExecute=true}); }
        catch (Exception e) { Reveal(); MessageBox.Show(this,e.Message,Text); }
    }
    void Open() { if (open.Enabled) Launch(url); }
    void CheckNow() {
        Reveal();
        if (!check.Enabled) return;
        checkItem.Enabled = check.Enabled = false;
        try { manager.StandardInput.WriteLine("check"); } catch (IOException) { Error("Host disconnected."); }
    }
    void Quit() {
        if (quitting) return;
        quitting = true;
        tray.Visible = false;
        try { manager.StandardInput.Close(); } catch (IOException) {}
        if (!manager.WaitForExit(7000)) manager.Kill();
        Application.ExitThread();
    }
    void Error(string text) {
        failed = true;
        status.Text = "Host unavailable";
        status.ForeColor = Color.Firebrick;
        stop.Text = stopItem.Text = "Close";
        update.Text = text;
        tips.SetToolTip(update,text);
        open.Enabled = openItem.Enabled = check.Enabled = checkItem.Enabled = false;
        Reveal();
    }
    void Receive(string line) {
        HostStatus info;
        try {
            var json = new DataContractJsonSerializer(typeof(HostStatus));
            using (var stream = new MemoryStream(Encoding.UTF8.GetBytes(line)))
                info = (HostStatus)json.ReadObject(stream);
        } catch (Exception ex) { Error(ex.Message); return; }
        if (info.state == "error") { Error(info.message); return; }
        status.Text = info.state == "existing" ? "Already running" :
            info.state == "restarting" ? "Restarting host…" : "Host running";
        status.ForeColor = Color.FromArgb(17,117,78);
        version.Text = "Version " + info.version + (String.IsNullOrEmpty(info.running) ? "" : "   ·   "+info.running.Substring(0,8));
        url = info.url;
        Uri uri;
        openItem.Enabled = open.Enabled = Uri.TryCreate(url,UriKind.Absolute,out uri) && uri.Scheme=="http";
        checkItem.Enabled = check.Enabled = info.canCheck;
        address.Text = url;
        lan.Text = String.IsNullOrEmpty(info.lan) ? "Local access only" : info.lan;
        database.Text = info.database;
        tips.SetToolTip(database,info.database);
        tips.SetToolTip(lan,lan.Text);
        update.Text = info.message;
        history = info.history;
        log.Visible = File.Exists(history);
        DateTime time;
        last.Text = DateTime.TryParse(info.checkedAt,out time) ? "Last check   "+time.ToLocalTime().ToString("dd MMM yyyy   HH:mm:ss") : "";
        if (!opened && open.Enabled) {
            opened = true;
            if (Environment.GetEnvironmentVariable("INISHMORE_NO_BROWSER") != "1") Open();
        }
        if (info.state == "existing") { stop.Text = stopItem.Text = "Close"; Reveal(); }
    }

    void RunHost() {
        IntPtr unused = Handle;
        string node = Environment.GetEnvironmentVariable("INISHMORE_LAUNCHER_NODE");
        if (String.IsNullOrEmpty(node)) node = Path.Combine(Root,"runtime","node.exe");
        manager.StartInfo = new ProcessStartInfo(node,"\""+Path.Combine(Root,"scripts","tray-host.cjs")+"\"") {
            WorkingDirectory=Root, CreateNoWindow=true, UseShellExecute=false, RedirectStandardInput=true,
            RedirectStandardOutput=true, RedirectStandardError=true, StandardOutputEncoding=Encoding.UTF8,
            StandardErrorEncoding=Encoding.UTF8
        };
        manager.OutputDataReceived += delegate(object sender, DataReceivedEventArgs e) {
            if (quitting) return;
            BeginInvoke((Action)delegate {
                if (e.Data!=null) Receive(e.Data);
                else { finished=true; if (!failed && !quitting) Error(diagnostic ?? "The host closed."); }
            });
        };
        manager.ErrorDataReceived += delegate(object sender, DataReceivedEventArgs e) { if (e.Data!=null && (diagnostic == null || e.Data.StartsWith("Error:"))) diagnostic=e.Data; };
        manager.Start();
        manager.BeginOutputReadLine();
        manager.BeginErrorReadLine();
    }
    protected override void Dispose(bool disposing) {
        if (disposing) { pulse.Dispose(); tray.Dispose(); manager.Dispose(); tips.Dispose(); }
        base.Dispose(disposing);
    }
}
