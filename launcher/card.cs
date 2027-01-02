using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Windows.Forms;
using Timer=System.Windows.Forms.Timer;

class Work {
    public string threadId,title,project,tool,from,to,kind;
    public long? since,at;
    public bool mine,unread;
}
class Day { public string day; public long tokens,count; public double cost; }
class Meter { // 按量计费的 AI：没有额度，看花了多少
    public string unit,page;
    public Day[] days={};
    public Day month=new Day();
    public long unpriced;
    public bool Priced { get { return unit!=null && (unpriced<month.count || month.count==0); } }
}
class Detail {
    public string provider,model,folder;
    public string last {get;set;}
    public Work[] tasks={},recent={};
    public Day[] days={};
}
class Reply { public bool done {get;set;} public string message; public int? windows {get;set;} }
class Draft {
    public string text="",status="",thread,title;
    public bool chosen,sending;
    public int revision;
    public DateTime until;
}

class Block {
    public Rectangle box;
    public string kind,text,id,action;
    public Color color;
    public int number;
    public Point Center { get { return new Point(box.Left+box.Width/2,box.Top+box.Height/2); } }
}

class LayoutCard {
    public readonly List<Block> parts=new List<Block>();
    public Size size;
    public double scale;
    public static readonly Color Bg=Color.FromArgb(38,38,36),Fg=Color.FromArgb(236,235,230),
        Dim=Color.FromArgb(168,166,157),Field=Color.FromArgb(51,51,48),Red=Color.FromArgb(255,107,99);
    public Color accent;
    public Work candidate,previous;
    public Day[] days;
    Meter paid;
    double Height(Day d) { return paid!=null && paid.Priced?d.cost:d.tokens; }
    public int U(int x) { return (int)Math.Round(x*scale); }
    Block Add(string kind,int x,int y,int w,int h,string text,Color color,string action=null,string id=null) {
        var b=new Block{kind=kind,box=Rectangle.FromLTRB(U(x),U(y),U(x+w),U(y+h)),text=text,color=color,action=action,id=id};
        parts.Add(b); return b;
    }
    public Block Hit(Point p) { return parts.FirstOrDefault(b=>b.box.Contains(p)); }
    static string Title(string s) { return String.IsNullOrWhiteSpace(s)?L.T("未命名会话"):s.Replace('\n',' ').Replace('\r',' '); }
    static string Age(long? at,bool ago=false) {
        if(!at.HasValue) return "";
        long mins=Math.Max(0,(Now()-at.Value)/60000);
        int m=(int)mins,h=m/60,d=m/1440;
        if(m<1) return L.T("刚刚");
        if(ago) return m<60?L.T("{0} 分钟前",m):h<24?L.T("{0} 小时前",h):L.T("{0} 天前",d);
        return m<60?L.T("{0} 分钟",m):h<24?L.T("{0} 小时",h):L.T("{0} 天",d);
    }
    static long Now() { return (DateTime.UtcNow.Ticks-621355968000000000L)/10000; }
    static Color Tint(int rgb) { return Color.FromArgb(255,Color.FromArgb(rgb)); }
    static string Name(string id,Drop[] drops) { var d=drops.FirstOrDefault(a=>a.id==id); return d!=null?d.name:id=="claude"?"Claude":id=="codex"?"GPT":id=="antigravity"?"Gemini":id; }
    static readonly Font Bold=new Font("Microsoft YaHei UI",26,FontStyle.Bold,GraphicsUnit.Pixel);
    static int Wide(string s,int most) { // 按 13 号粗体量，26 号量完减半
        return Math.Min(most,TextRenderer.MeasureText(s,Bold,Size.Empty,TextFormatFlags.NoPadding|TextFormatFlags.NoPrefix).Width/2+8);
    }
    static Meter Of(State s,Drop d) {
        Meter m;
        return d.hour==null && d.week==null && s.meters!=null && s.meters.TryGetValue(d.id,out m)?m:null;
    }
    static string Spent(Meter m,Day d) {
        if(!m.Priced) return Amount(d.tokens);
        return d.cost>0 && d.cost<.01?L.T("不到 {0}",m.unit+"0.01"):m.unit+d.cost.ToString(d.cost<100?"0.00":"0");
    }
    static string Left(Quota q) { return q==null?"—":q.Left+"%"; }
    void Ring(Quota q,int x,int y,int diameter) {
        int n=q==null?-1:q.Left;
        Add("ring",x,y,diameter,diameter,Left(q),n<0?Dim:n<=5?Red:n<=15?Color.FromArgb(249,184,78):accent).number=n;
    }
    static string Reset(Quota q) {
        if(q==null || !(q.resetsAt>0) || q.Expired || q.Reset==DateTime.MaxValue) return L.T("暂无时间");
        int days=(q.Reset.Date-DateTime.Today).Days;
        return days>0?L.T("{0} 天后重置#drops",days):L.T("{0} 重置#drops",q.Reset.ToString("HH:mm"));
    }
    public static Work Default(Detail info) {
        return info.tasks.FirstOrDefault()??info.recent.FirstOrDefault(r=>r.at>=Now()-1800000);
    }
    public LayoutCard(State s,Drop[] drops,Drop d,bool tip,double z,Draft draft,int lines) {
        scale=z;
        int y=10;
        if(d==null) {
            int column=drops.Take(6).Max(a=>Wide(a.name,112));
            foreach(var row in drops.Take(6)) {
                accent=Tint(row.color);
                var task=s.running.FirstOrDefault(i=>i.provider==row.id);
                Add("dot",14,y,14,48,"",accent,"select",row.id);
                Add("bold",32,y,column,48,row.name,Fg,"select",row.id);
                Add("text",32+column,y,202-column,48,task==null?L.T("空闲"):Title(task.title),task==null?Dim:Fg,"select",row.id);
                var bill=Of(s,row);
                if(bill!=null) {
                    Add("right",238,y+6,82,18,L.T("今天"),Dim);
                    Add("right",238,y+24,82,18,bill.days.Length==0?"—":Spent(bill,bill.days.Last()),Fg);
                } else { if(row.hour!=null||row.week==null) Ring(row.hour,240,y+6,36); if(row.week!=null||row.hour==null) Ring(row.week,282,y+6,36); }
                foreach(var b in parts.Skip(parts.Count-2)) { b.action="select"; b.id=row.id; }
                y+=50;
            }
            size=new Size(U(336),U(y+8)); return;
        }
        accent=Tint(d.color);
        if(s.offline) {
            Add("center",16,22,304,32,L.T("GluB 未运行"),Fg);
            Add("button",106,66,124,34,L.T("打开 GluB"),accent,"hub");
            size=new Size(U(336),U(124)); return;
        }
        var info=s.detail!=null && s.detail.provider==d.id?s.detail:new Detail {
            tasks=s.running.Where(i=>i.provider==d.id).Select(i=>new Work{title=i.title,threadId=i.threadId}).ToArray()
        };
        var meter=Of(s,d);
        days=meter!=null?meter.days:info.days;
        paid=meter;
        Add(info.tasks.Length>0?"pulse":"dot",14,10,14,28,"",accent);
        int name=Wide(d.name,150); // 型号紧跟在名字后面
        Add("bold",32,10,name,28,d.name,Fg);
        Add("small",32+name,10,252-name,28,info.model==null?null:info.model.Substring(info.model.LastIndexOf('/')+1),Dim);
        Add("plus",292,9,28,28,"＋",Fg,"new");
        y=44;
        if(info.tasks.Length==0) {
            var last=info.recent.FirstOrDefault();
            Add("text",16,y,304,27,last==null?L.T("空闲"):last.kind=="done"?L.T("空闲 · {0}完成",Age(last.at,true)):L.T("空闲 · {0}对话过",Age(last.at,true)),Dim);
            y+=28;
        }
        foreach(var t in info.tasks.Take(tip?1:2)) {
            int w=t.mine&&!tip?270:304;
            Add("bold",16,y,w,21,Title(t.title),Fg,"open",t.threadId);
            var meta=new List<string>();
            if(t.from!=null) meta.Add(L.T("协助 {0}",Name(t.from,drops)));
            if(t.to!=null) meta.Add(L.T("等待 {0}",Name(t.to,drops)));
            if(!String.IsNullOrEmpty(t.project)) meta.Add(t.project);
            if(t.since.HasValue) meta.Add(Age(t.since));
            if(t.tool!=null) meta.Add(L.T(t.tool));
            int offset=0;
            if(t.from!=null) {
                var peer=drops.FirstOrDefault(a=>a.id==t.from);
                Add("dot",16,y+21,14,20,"",peer==null?Dim:Tint(peer.color),"open",t.threadId); offset=14;
            }
            Add("small",16+offset,y+21,w-offset,20,String.Join(" · ",meta),Dim,"open",t.threadId);
            if(t.mine&&!tip) Add("stop",288,y+4,32,32,"■",Red,"stop",t.threadId);
            y+=44;
        }
        if(tip) {
            if(meter!=null) Add("small",16,y,304,30,(meter.Priced?L.T("今日预估 {0}",days.Length==0?"—":Spent(meter,days.Last())):L.T("今日已用 {0}",days.Length==0?"—":Spent(meter,days.Last())))+"　·　"+L.T("本月 {0}",Spent(meter,meter.month)),Dim);
            else Add("small",16,y,304,30,String.Join("　·　",new[]{d.hour==null&&d.week!=null?null:L.T("5 小时剩余 {0}",Left(d.hour)),d.week==null&&d.hour!=null?null:L.T("每周剩余 {0}",Left(d.week))}.Where(x=>x!=null)),Dim);
            size=new Size(U(336),U(y+8+30)); return;
        }
        y+=4;
        if(meter!=null) {
            Add("small",16,y,156,18,meter.Priced?L.T("今日预估花费"):L.T("今日已用"),Dim);
            Add("big",16,y+18,156,32,days.Length==0?"—":Spent(meter,days.Last()),Fg);
            Add("small",16,y+50,156,18,L.T("本月 {0}",Spent(meter,meter.month))+" · "+L.T("{0} 次",(int)meter.month.count),Dim);
            if(meter.page!=null) Add("small",16,y+68,156,18,L.T("查看账单余额"),accent,"page",meter.page);
        } else for(int i=0;i<2;i++) {
            var q=i==0?d.hour:d.week;
            bool one=(d.hour==null)!=(d.week==null); // 有的套餐只有每周额度（比如 GPT Pro），没有的那个不画
            if(one&&q==null) continue;
            int x=one?51:10+82*i;
            Add("center",x,y,82,18,i==0?L.T("5 小时"):L.T("每周"),Dim);
            Ring(q,x+18,y+19,46);
            Add("center",x,y+66,82,20,Reset(q),Dim);
        }
        for(int i=0;i<days.Length;i++) Add("bar",182+i*20,y+5,20,55,"",i==6?accent:Dim).number=i;
        Add("usage",176,y+64,156,22,L.T("暂无用量"),Dim);
        y+=92;
        foreach(var r in info.recent.Take(3)) {
            Add("dot",14,y,14,27,"",r.kind=="error"?Red:r.unread?accent:Color.Transparent,"open",r.threadId);
            Add("text",30,y,212,27,Title(r.title),Fg,"open",r.threadId);
            Add("right",244,y,76,27,Age(r.at,true),Dim,"open",r.threadId);
            y+=27;
        }
        y=Math.Max(158,y+6);
        int height=12+20*lines;
        candidate=Default(info);
        previous=candidate??info.recent.FirstOrDefault(r=>r.threadId==info.last);
        var target=draft.chosen?(draft.thread==null?null:new Work{title=draft.title,threadId=draft.thread}):candidate;
        var tag=Add("tag",14,y,96,height,draft.status!=""?draft.status:target==null?info.folder==null?L.T("新建会话"):L.T("新建：{0}",Path.GetFileName(info.folder.TrimEnd('\\','/'))):L.T("继续：{0}",Title(target.title)),accent,"toggle");
        tag.id=target==null?null:target.threadId;
        Add("input",110,y,212,height,draft.text==""?L.T("给 {0} 发消息…",d.name):draft.text,Dim,"edit");
        size=new Size(U(336),U(y+height+12));
    }
    public static Point Place(Rectangle anchor,Size size,Rectangle area,Rectangle[] others,int gap) {
        int x=anchor.Left+(anchor.Width-size.Width)/2,y=anchor.Top+(anchor.Height-size.Height)/2;
        var choices=new[]{new Point(x,anchor.Bottom+gap),new Point(x,anchor.Top-size.Height-gap),
            new Point(anchor.Right+gap,y),new Point(anchor.Left-size.Width-gap,y)};
        return choices.Select(p=>new Rectangle(Math.Max(area.Left,Math.Min(area.Right-size.Width,p.X)),
            Math.Max(area.Top,Math.Min(area.Bottom-size.Height,p.Y)),size.Width,size.Height))
            .OrderBy(r=>r.IntersectsWith(anchor)).ThenBy(r=>others.Count(o=>o.IntersectsWith(r))).First().Location;
    }
    static string Amount(long n) { return n>=1000000?(n/1000000.0).ToString("0.#")+"M":n>=1000?(n/1000.0).ToString("0.#")+"K":n.ToString(); }
    public void Draw(Graphics g,Block hot,bool editing,double pulse) {
        g.SmoothingMode=SmoothingMode.AntiAlias;
        g.Clear(Bg);
        using(var glow=new LinearGradientBrush(new Rectangle(0,0,size.Width,U(76)),Color.FromArgb(36,accent),Color.FromArgb(0,accent),90f))
            g.FillRectangle(glow,0,0,size.Width,U(75));
        using(var normal=new Font("Microsoft YaHei UI",13*(float)scale,FontStyle.Regular,GraphicsUnit.Pixel))
        using(var small=new Font(normal.Name,12*(float)scale,FontStyle.Regular,GraphicsUnit.Pixel))
        using(var bold=new Font(normal,FontStyle.Bold))
        using(var big=new Font(normal.Name,22*(float)scale,FontStyle.Bold,GraphicsUnit.Pixel))
        foreach(var b in parts) {
            var r=b.box;
            var color=b.color;
            string label=b.text;
            bool center=false;
            var font=b.kind=="bold"?bold:b.kind=="big"?big:b.kind=="text"||b.kind=="input"?normal:small;
            using(var brush=new SolidBrush(color)) {
                if(b.kind=="dot"||b.kind=="pulse") {
                    int radius=U(4);
                    if(b.kind=="pulse") brush.Color=Color.FromArgb((int)(185+70*pulse),color);
                    g.FillEllipse(brush,b.Center.X-radius,b.Center.Y-radius,2*radius,2*radius); continue;
                }
                if(b.kind=="bar") {
                    int h=(int)((r.Height-U(4))*Math.Sqrt(Height(days[b.number])/Math.Max(1e-9,days.Max(a=>Height(a)))));
                    if(hot!=b && b.number!=6) brush.Color=Color.FromArgb(110,color);
                    g.FillRectangle(brush,r.X+U(4),r.Bottom-h-U(2),U(12),h+U(2)); continue;
                }
                if(b.kind=="usage" && days.Length>0) {
                    int i=hot!=null&&hot.kind=="bar"?hot.number:days.Length-1;
                    var day=days[i];
                    label=(i==6?L.T("今天"):day.day.Substring(5))+" "+(paid!=null && paid.Priced?Spent(paid,day)+" · "+Amount(day.tokens):Amount(day.tokens)+" · "+L.T("{0} 次",(int)day.count));
                }
                if(b.kind=="ring") {
                    var arc=Rectangle.Inflate(r,-U(3),-U(3));
                    using(var pen=new Pen(Field,U(3))) {
                        g.DrawEllipse(pen,arc);
                        pen.Color=color;
                        if(b.number>0) g.DrawArc(pen,arc,-90,3.6f*b.number);
                    }
                    center=true;
                }
                if(b.kind=="tag"||b.kind=="input"||b.kind=="button") {
                    var box=r;
                    if(b.kind=="tag") box.Width+=U(10);
                    if(b.kind=="input") { box.X-=U(10); box.Width+=U(10); }
                    int a=U(9);
                    using(var path=new GraphicsPath()) {
                        path.AddArc(box.Left,box.Top,2*a,2*a,180,90);
                        path.AddArc(box.Right-2*a,box.Top,2*a,2*a,270,90);
                        path.AddArc(box.Right-2*a,box.Bottom-2*a,2*a,2*a,0,90);
                        path.AddArc(box.Left,box.Bottom-2*a,2*a,2*a,90,90);
                        path.CloseFigure(); brush.Color=Field; g.FillPath(brush,path);
                    }
                    if(b.kind=="input" && editing) continue;
                    r.Inflate(-U(5),0);
                }
                if(b.kind=="plus"||b.kind=="stop") {
                    brush.Color=hot==b?Color.FromArgb(83,81,77):Field;
                    g.FillEllipse(brush,r);
                    if(b.kind=="stop" && hot!=b) color=Dim;
                    font=bold; center=true;
                }
                if(b==hot && b.action!=null) color=accent;
                var flags=TextFormatFlags.NoPadding|TextFormatFlags.NoPrefix|TextFormatFlags.SingleLine|TextFormatFlags.EndEllipsis|TextFormatFlags.VerticalCenter;
                if(center||b.kind=="center"||b.kind=="button"||b.kind=="tag"||b.kind=="usage") flags|=TextFormatFlags.HorizontalCenter;
                if(b.kind=="right") flags|=TextFormatFlags.Right;
                TextRenderer.DrawText(g,(label??"").Replace('\n',' ').Replace('\r',' '),font,r,color,flags);
            }
        }
    }
}

class Card : QuietForm {
    [DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(IntPtr h,int attr,ref int v,int size);
    public Action<string,string> act;
    public Action closeCard,refresh;
    public Action<object,Action<Reply>> request;
    public Drop anchorDrop;
    public Point origin {get;private set;}
    readonly Dictionary<string,Draft> drafts=new Dictionary<string,Draft>();
    readonly TextBox input=new TextBox{BorderStyle=BorderStyle.None,Multiline=true,AcceptsReturn=true,
        BackColor=LayoutCard.Field,ForeColor=LayoutCard.Fg,MaxLength=0,Visible=false,ShortcutsEnabled=true};
    readonly Timer tick=new Timer{Interval=15};
    LayoutCard layout;
    Draft draft;
    Drop current;
    bool tip,closing,animate,loading,editing;
    Rectangle fixedAnchor;
    readonly Timer breath=new Timer{Interval=60};
    void PinTarget(Work target) {
        draft.chosen=true;
        draft.thread=target==null?null:target.threadId;
        draft.title=target==null?null:target.title;
    }
    void Edit() {
        editing=true;
        input.Visible=true;
        Native.SetForegroundWindow(Handle);
        Activate();
        input.Focus();
    }
    Rectangle target,start;
    long began;
    int duration,lines=1;
    double initial;
    Block hot;
    public bool ActiveCard { get { return Visible&&!closing; } }
    public Card() {
        DoubleBuffered=true; BackColor=LayoutCard.Bg;
        Controls.Add(input);
        input.KeyDown+=delegate(object sender,KeyEventArgs e) {
            if(e.KeyCode==Keys.Enter&&!e.Shift) { e.SuppressKeyPress=true; SendText(); }
            if(e.KeyCode==Keys.Escape) { e.SuppressKeyPress=true; closeCard(); }
        };
        input.TextChanged+=delegate {
            if(loading) return;
            if(!draft.chosen && input.TextLength>0) PinTarget(layout.candidate);
            draft.revision++;
            draft.text=input.Text;
            if(!draft.sending) draft.status="";
            int n=Math.Min(3,1+input.GetLineFromCharIndex(input.TextLength));
            lines=n; refresh();
            Invalidate();
        };
        breath.Tick+=delegate { if(ActiveCard) Invalidate(layout.parts[0].box); };
        tick.Tick+=delegate { Step(); };
    }
    protected override void OnHandleCreated(EventArgs e) {
        base.OnHandleCreated(e);
        int round=2,edge=0x3a3d3e;
        try { DwmSetWindowAttribute(Handle,33,ref round,4); DwmSetWindowAttribute(Handle,34,ref edge,4); }
        catch(DllNotFoundException) {} catch(EntryPointNotFoundException) {}
    }
    string folder;
    void SendText() {
        if(!ActiveCard || !editing || draft.sending || String.IsNullOrWhiteSpace(input.Text)) return;
        var sent=draft;
        int revision=sent.revision;
        string text=input.Text,thread=layout.parts.First(b=>b.kind=="tag").id;
        sent.sending=true; sent.status=L.T("发送中"); refresh();
        request(new { @do="send",provider=current.id,text,thread,cwd=folder },delegate(Reply reply) {
            sent.sending=false;
            sent.until=DateTime.UtcNow.AddSeconds(4);
            sent.status=reply.done?(sent.revision==revision?L.T("已发送"):""):L.T(reply.message??"");
            if(reply.done && sent.revision==revision) {
                sent.text=""; sent.chosen=false;
                if(sent==draft) { loading=true; input.Clear(); loading=false; lines=1; }
            }
            if(sent==draft && ActiveCard) {
                refresh();
                if(!reply.done) ShowReason(sent.status);
            }
        });
    }
    readonly ToolTip reason=new ToolTip();
    public void ShowReason(string message) {
        if(ActiveCard) reason.Show(String.IsNullOrEmpty(message)?L.T("请求失败"):message,this,12,Height-40,5000);
    }
    protected override void OnMouseUp(MouseEventArgs e) {
        if(e.Button!=MouseButtons.Left || !ActiveCard) return;
        var b=layout.Hit(e.Location);
        if(b==null || b.action==null) return;
        if(b.action=="edit") Edit();
        else if(b.action=="new") {
            draft.chosen=true; draft.thread=null; draft.status=""; refresh(); Edit(); // 本来就是新建时，光改目标看不出变化，所以直接让你打字
        } else if(b.action=="toggle") {
            if(b.id==null) PinTarget(layout.previous);
            else { draft.chosen=true; draft.thread=null; }
            draft.status=""; refresh();
        } else act(b.action,b.id);
    }
    protected override void OnMouseMove(MouseEventArgs e) {
        var b=layout.Hit(e.Location);
        if(hot!=b) {
            bool plus=b!=null&&b.action=="new";
            if(plus) reason.Show(L.T("新会话"),this,b.box.Left,b.box.Bottom+4,3000); else if(hot!=null&&hot.action=="new") reason.Hide(this);
            hot=b; Cursor=b!=null&&b.action!=null?Cursors.Hand:Cursors.Default; Invalidate(); }
    }
    protected override void OnMouseLeave(EventArgs e) { if(hot!=null&&hot.action=="new") reason.Hide(this); hot=null; Invalidate(); }
    protected override void OnPaint(PaintEventArgs e) {
        if(layout!=null) layout.Draw(e.Graphics,hot,input.Visible,Math.Sin(Environment.TickCount*.004));
    }
    static long Time() { return System.Diagnostics.Stopwatch.GetTimestamp()*1000/System.Diagnostics.Stopwatch.Frequency; }
    void MoveTo(Rectangle end,int ms) {
        start=Bounds; target=end; duration=animate?ms:0; initial=Opacity; began=Time();
        Step(); if(duration>0) tick.Start();
    }
    void Step() {
        double t=duration==0?1:Math.Min(1,(Time()-began)/(double)duration);
        t=1-Math.Pow(1-t,3);
        Bounds=new Rectangle((int)Math.Round(start.X+(target.X-start.X)*t),(int)Math.Round(start.Y+(target.Y-start.Y)*t),
            target.Width,(int)Math.Round(start.Height+(target.Height-start.Height)*t));
        Opacity=initial+((closing?0:1)-initial)*t;
        if(t>=1) {
            tick.Stop();
            if(closing) Hide();
        }
    }
    protected override void Dispose(bool disposing) {
        if(disposing) { tick.Dispose(); breath.Dispose(); reason.Dispose(); }
        base.Dispose(disposing);
    }
    public void FoldCard() {
        if(!ActiveCard) return;
        breath.Stop(); closing=true; reason.Hide(this); MoveTo(Bounds,120);
    }
    public void Present(State state,Drop[] drops,Drop d,bool preview,double z,Rectangle anchor,Rectangle[] others,bool motion) {
        bool change=!ActiveCard || current!=d || tip!=preview;
        animate=motion;
        if(change) {
            anchorDrop=d; origin=new Point(anchor.Left+anchor.Width/2,anchor.Top+anchor.Height/2);
            fixedAnchor=anchor; editing=false;
            current=d; tip=preview; hot=null;
            input.Visible=false;
            if(d==null) draft=new Draft();
            else if(!drafts.TryGetValue(d.id,out draft)) drafts[d.id]=draft=new Draft();
            loading=true; input.Text=draft.text; input.SelectionStart=input.TextLength; loading=false;
            lines=Math.Min(3,draft.text.Split('\n').Length);
        }
        folder=d!=null && state.detail!=null && state.detail.provider==d.id?state.detail.folder:null;
        if(!draft.sending && DateTime.UtcNow>=draft.until) draft.status="";
        layout=new LayoutCard(state,drops,d,preview,z,draft,lines);
        var field=layout.parts.FirstOrDefault(b=>b.kind=="input");
        breath.Enabled=motion && layout.parts[0].kind=="pulse";
        if(field!=null) {
            if(change || Math.Abs(input.Font.Size-13*z)>.01) {
                var old=input.Font;
                input.Font=new Font("Microsoft YaHei UI",13*(float)z,FontStyle.Regular,GraphicsUnit.Pixel);
                if(old!=Control.DefaultFont && old!=Font) old.Dispose();
            }
            input.Bounds=Rectangle.Inflate(field.box,-layout.U(6),-layout.U(5));
            input.Visible=editing;
            if(change && draft.text!="") {
                int count=Math.Min(3,1+input.GetLineFromCharIndex(input.TextLength));
                if(count!=lines) {
                    lines=count;
                    layout=new LayoutCard(state,drops,d,preview,z,draft,lines);
                    field=layout.parts.First(b=>b.kind=="input");
                    input.Bounds=Rectangle.Inflate(field.box,-layout.U(6),-layout.U(5));
                }
            }
        } else { input.Visible=false; editing=false; }
        anchor=fixedAnchor;
        var area=Screen.FromPoint(origin).WorkingArea;
        var end=new Rectangle(LayoutCard.Place(anchor,layout.size,area,others,layout.U(10)),layout.size);
        if(!change) {
            end.X=Math.Max(area.Left,Math.Min(area.Right-end.Width,target.X));
            end.Y=Math.Max(area.Top,Math.Min(area.Bottom-end.Height,target.Y));
            if(end.IntersectsWith(anchor)) end.Location=LayoutCard.Place(anchor,layout.size,area,others,layout.U(10));
        }
        if(change || end!=target) {
            int ms=change?160:120;
            if(!Visible) {
                ms=180; Opacity=animate?0:1; Bounds=end;
                if(animate) {
                    int delta=layout.U(10);
                    if(end.Left>=anchor.Right) Left-=delta;
                    else if(end.Right<=anchor.Left) Left+=delta;
                    else Top+=end.Top>=anchor.Bottom?-delta:delta;
                }
                Show();
            }
            closing=false; MoveTo(end,ms);
        }
        hot=layout.Hit(PointToClient(Cursor.Position)); Invalidate();
    }
}

static class CardChecks {
    static void Check(bool pass,string name) { if(!pass) throw new Exception("card "+name); }
    public static void Run(string dir) {
        if(dir!=null) Directory.CreateDirectory(dir);
        var names=new[]{"busy","help","wait","idle","low","empty","missing","offline","long","hover","overview","weekly","weekly-hover","weekly-overview","metered","metered-hover","tokens"};
        foreach(double z in new[]{1.0,1.5}) foreach(string name in names) {
            var drops=new State().providers.Select(id=>new Drop(id)).ToArray();
            var d=drops[1];
            long now=(DateTime.UtcNow.Ticks-621355968000000000L)/10000;
            var task=new Work{threadId="a",title="给会话列表加上项目筛选",project="GluB",since=now-600000,tool="编辑文件",mine=true};
            if(name=="help") { task.from="claude"; task.mine=false; }
            if(name=="wait") { task.to="antigravity"; task.tool="已委派"; }
            if(name=="long") task.title=new String('长',512);
            var info=new Detail{provider=d.id,model="GPT-5.5",tasks=new[]{task},recent=new[]{
                new Work{threadId="b",title="整理昨天的用量记录",at=now-180000,kind="done",unread=true},
                new Work{threadId="c",title="修复路径里的空格",at=now-7200000,kind="error"},
                new Work{threadId="d",title="讨论桌面版布局",at=now-90000000,kind="chat"}},
                days=new long[]{31000,850000,340000,965000,1500000,570000,1200000}.Select((v,i)=>new Day{
                    day=DateTime.Today.AddDays(i-6).ToString("yyyy-MM-dd"),tokens=v,count=32+i}).ToArray()};
            if(name=="idle") info.tasks=new Work[0];
            if(name=="missing") info=new Detail{provider=d.id};
            if(name=="long") { info.tasks=new[]{task,new Work{title=task.title,threadId="e"}}; info.recent[0].title=task.title; }
            var state=new State{detail=info,offline=name=="offline",running=info.tasks.Select(t=>new Item{provider=d.id,title=t.title,threadId=t.threadId}).ToArray()};
            if(name!="missing") foreach(var row in drops) {
                row.hour=new Quota{usedPct=name=="low"?88:name=="empty"?100:32,resetsAt=now+7200000};
                row.week=new Quota{usedPct=name=="low"?96:name=="empty"?100:56,resetsAt=now+259200000};
            }
            if(name.StartsWith("weekly")) d.hour=null;
            if(name.StartsWith("metered")||name=="tokens"||name=="overview") {
                var last=drops[2]; last.id="dsh"; last.name="DeepSeek"; last.color=0x4a86ff; last.hour=last.week=null;
                state.meters["dsh"]=new Meter{unit=name=="tokens"?null:"¥",page=name=="tokens"?null:"https://platform.deepseek.com/usage",month=new Day{cost=12.4,tokens=3400000,count=86},
                    days=new[]{.4,1.2,0,.08,2.6,.9,.004}.Select((v,i)=>new Day{day=DateTime.Today.AddDays(i-6).ToString("yyyy-MM-dd"),cost=v,tokens=(long)(v*210000),count=i}).ToArray()};
                if(name!="overview") { d=last; info.provider="dsh"; info.model="deepseek-official/deepseek-flash"; info.tasks=new Work[0]; state.running=new Item[0]; }
            }
            var page=new LayoutCard(state,drops,name.EndsWith("overview")?null:d,name.EndsWith("hover"),z,new Draft(),name=="long"?3:1);
            var bounds=new Rectangle(Point.Empty,page.size);
            foreach(var b in page.parts) {
                Check(bounds.Contains(b.box),name+" bounds "+b.kind);
                Check(!page.parts.Any(other=>other!=b&&other.box.IntersectsWith(b.box)),name+" overlap "+b.kind);
                Check(page.Hit(b.Center)==b,name+" hit");
            }
            if(name=="busy"||name=="long") {
                Check(page.Hit(new Point(page.U(24),page.U(50))).id=="a","task");
                Check(page.Hit(new Point(page.U(302),page.U(62))).action=="stop","stop");
                Check(page.Hit(new Point(page.U(306),page.U(22))).action=="new","new");
                Check(page.Hit(new Point(page.U(30),bounds.Bottom-page.U(25))).action=="toggle","toggle");
                Check(page.Hit(new Point(page.U(210),bounds.Bottom-page.U(25))).action=="edit","edit");
                Check(page.parts.Any(b=>b.action=="open"&&b.id=="b"),"recent");
            }
            if(name=="idle") {
                Check(page.parts.First(b=>b.kind=="tag").id=="b","continue recent");
                info.recent[0].at=now-3600000;
                Check(LayoutCard.Default(info)==null,"old chat starts new");
            }
            if(name=="help") Check(!page.parts.Any(b=>b.action=="stop"),"foreign stop");
            if(name=="overview") Check(page.Hit(new Point(page.U(80),page.U(80))).id==d.id,"overview");
            if(name=="metered") Check(page.parts.Any(b=>b.action=="page") && !page.parts.Any(b=>b.kind=="ring"),"metered");
            if(name=="offline") Check(page.Hit(new Point(page.U(168),page.U(80))).action=="hub","hub");
            var area=new Rectangle(-1920,-120,1920,1040);
            foreach(int x in new[]{area.Left,area.Left+920,-72}) foreach(int y in new[]{area.Top,area.Top+480,area.Bottom-72}) {
                var ball=new Rectangle(x,y,72,72);
                var rect=new Rectangle(LayoutCard.Place(ball,page.size,area,new Rectangle[0],page.U(10)),page.size);
                Check(area.Contains(rect)&&!ball.IntersectsWith(rect),"place");
            }
            using(var bitmap=new Bitmap(page.size.Width,page.size.Height)) {
                using(var g=Graphics.FromImage(bitmap)) page.Draw(g,null,false,1);
                if(dir!=null) bitmap.Save(Path.Combine(dir,name+(z==1?"-1":"-1.5")+".png"),System.Drawing.Imaging.ImageFormat.Png);
            }
            foreach(var row in drops) row.Dispose();
        }
        Console.WriteLine("PASS cards: layout, bounds, long titles, placement, actions (34 frames)");
    }
}
