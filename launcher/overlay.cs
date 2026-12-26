using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Timer = System.Windows.Forms.Timer;

class Quota {
    public string provider, pool;
    public double? usedPct;
    public long? resetsAt { get; set; }
    public int Left {
        get { return Expired ? 100 : Math.Max(0, Math.Min(100, 100-(int)Math.Round(usedPct.Value))); }
    }
    public DateTime Reset { get { return new DateTime(1970,1,1,0,0,0,DateTimeKind.Utc).AddMilliseconds(resetsAt ?? 0).ToLocalTime(); } }
    public bool Expired { get { return resetsAt > 0 && Reset <= DateTime.Now; } }
}
class Item { public string provider, title; }
class Link { public string from, to; }
class State {
    public string[] providers = {"claude","codex","antigravity"};
    public Quota[] quotas = {};
    public Item[] running = {}, pending = {};
    public Link[] links = {};
    public bool offline;
    public static readonly string[] Scenes = {"空闲","在干活","两家","三家","四家","一家问两家","等你定","做完","额度很低"};
    public static State Demo(int scene, int turn) {
        var s = new State();
        if (scene==4) s.providers = s.providers.Concat(new[]{"deepseek"}).ToArray();
        int edges = scene==2 ? 1 : scene==3 ? 3 : scene==4 ? 4 : scene==5 ? 2 : 0;
        var links = new List<Link>();
        for(int i=0;i<edges;i++) links.Add(new Link {from=s.providers[scene==5?0:i],to=s.providers[(i+1)%s.providers.Length]});
        s.links=links.ToArray();
        if(scene==1 || scene==7 && turn==0 || edges>0) s.running=new[]{new Item{provider=s.providers[edges==0?0:turn%(scene==2?2:s.providers.Length)],title="整理会话记录"}};
        if(scene==6) s.pending=new[]{new Item{provider="codex",title="复核后有分歧"}};
        s.quotas=s.providers.Select((p,i)=>new Quota{provider=p,pool="演示/300m",usedPct=scene==8?97:new[]{47,35,10,58}[i]}).ToArray();
        return s;
    }
}

class Bubble { public double x,y,r,size,v,phase,w,age; }
class Drop {
    public string id,name;
    public int color; public double front,back,dx;
    public double x,y,tx,ty,vx,vy,m2,m3,v2,v3,stir,next,talk,level,target,start,ease;
    public bool busy,wait,unknown;
    public Quota hour,week;
    public double[] h=new double[24], v=new double[24];
    public List<Bubble> bubbles=new List<Bubble>();
    public Drop(string key) {
        id=key;
        switch(key) {
            case "claude": name="Claude"; color=0xd97757; break;
            case "codex": name="GPT"; color=0x6fbf9f; break;
            case "antigravity": name="Gemini"; color=0x78aaf8; break;
            default: name="DeepSeek"; color=0xb092f0; break;
        }
    }
    public double Surface(double px) {
        double a=Math.Max(0,Math.Min(22.99999,(px-x+20)*.575));
        int j=(int)a;
        return y+16.8-33.6*level+h[j]+(h[j+1]-h[j])*(a-j);
    }
    public void Push(double px,double power) {
        double column=(px-x+20)*.575;
        for(int j=0;j<24;j++) v[j]+=power*Math.Exp(-(j-column)*(j-column)/5);
    }
}

class Water {
    public Drop[] drops={};
    public State data;
    public bool vertical;
    public double time;
    readonly Random random=new Random(123);
    double Rand(double a,double b) { return a+(b-a)*random.NextDouble(); }
    double settle;
    public List<string> order=new List<string>();
    public Drop held; // 正被拖着的那颗
    public double hx,hy,glow;
    public bool near; // 鼠标在上面，露出底下那块托盘
    public void Wake(double seconds) { settle=Math.Max(settle,seconds); }
    double Slot(int i) { return 115+(i-(drops.Length-1)*.5)*53; }
    // 拖动时限定在托盘里，往外拽越来越紧；占到谁的位置谁就让开。
    public void Drag(double x,double y) {
        double a=vertical?y:x,b=(vertical?x:y)-45,lo=Slot(0),hi=Slot(drops.Length-1);
        if(a<lo) a=lo-12*(1-Math.Exp((a-lo)/40)); else if(a>hi) a=hi+12*(1-Math.Exp((hi-a)/40));
        b=14*Math.Tanh(b/40);
        hx=vertical?45+b:a; hy=vertical?a:45+b;
        int to=Math.Max(0,Math.Min(drops.Length-1,(int)Math.Round((a-Slot(0))/53))),from=Array.IndexOf(drops,held);
        if(to!=from) {
            var list=drops.ToList(); list.Remove(held); list.Insert(to,held); drops=list.ToArray();
            order=drops.Select(d=>d.id).Concat(order).Distinct().ToList();
            Arrange();
        }
        Wake(1);
    }
    public void Release() { held=null; Wake(3.6); }
    public bool Moving {
        get { return !data.offline && (settle>0 || held!=null || drops.Any(d=>d.busy || d.wait || d.bubbles.Count>0)); }
    }
    public void Apply(State s,bool snap) {
        var old=drops;
        var ids=s.offline && old.Length>0 ? old.Select(d=>d.id).ToArray() : s.providers;
        drops=ids.OrderBy(id=>{ int at=order.IndexOf(id); return at<0?99:at; }).Select(id=>old.FirstOrDefault(d=>d.id==id) ?? new Drop(id)).ToArray();
        if(held!=null && !drops.Contains(held)) held=null;
        data=s;
        Arrange();
        for(int i=0;i<drops.Length;i++) {
            Drop d=drops[i];
            d.hour=s.quotas.FirstOrDefault(q=>q.provider==d.id && q.usedPct.HasValue && q.pool.EndsWith("/300m"));
            d.week=s.quotas.FirstOrDefault(q=>q.provider==d.id && q.usedPct.HasValue && q.pool.EndsWith("/10080m"));
            var q1=d.hour??d.week;
            d.unknown=q1==null;
            double goal=q1==null ? .6:q1.Left*.01;
            if(goal!=d.target) { d.start=d.level; d.target=goal; d.ease=0; }
            bool active=s.running.Any(r=>r.provider==d.id);
            if(d.busy && !active && !s.offline) { d.Push(d.x,110); d.v2+=2.2; } // 做完，晃一下
            d.busy=active;
            d.wait=s.pending.Any(r=>r.provider==d.id);
            if(snap || !old.Contains(d)) {
                d.x=d.tx; d.y=d.ty; d.level=goal; d.ease=1; d.talk=active?1:0;
                d.vx=d.vy=d.m2=d.m3=d.v2=d.v3=0;
                d.bubbles.Clear(); Array.Clear(d.h,0,24); Array.Clear(d.v,0,24);
                if(active && snap) d.bubbles.Add(new Bubble{x=0,y=14,r=1.6,size=2});
            }
        }
        settle=snap?0:3.6;
    }
    void Arrange() { // 每颗该待在哪
        var group=drops.Where(d=>data.links.Any(l=>l.from==d.id || l.to==d.id)).ToList();
        var hub=group.FirstOrDefault(d=>group.Count==3 && data.links.Select(l=>l.from==d.id?l.to:l.to==d.id?l.from:null).Where(p=>p!=null).Distinct().Count()==2);
        if(group.Count==3 && group.All(d=>data.links.Any(l=>l.from==d.id || l.to==d.id)) &&
           data.links.Select(l=>String.CompareOrdinal(l.from,l.to)<0?l.from+l.to:l.to+l.from).Distinct().Count()>=3) hub=null;
        if(hub!=null) { group.Remove(hub); group.Insert(1,hub); }
        // 聚在一起的挨着排；没参与的如果夹在中间，就让到旁边去。
        double middle=group.Count==0?0:group.Average(d=>Array.IndexOf(drops,d));
        var line=drops.Where((d,i)=>!group.Contains(d) && i<middle).Concat(group).ToList();
        line.AddRange(drops.Where(d=>!line.Contains(d)));
        double center=group.Count==0?0:group.Average(d=>line.IndexOf(d)-(drops.Length-1)*.5)*53;
        for(int i=0;i<drops.Length;i++) {
            Drop d=drops[i];
            int j=group.IndexOf(d);
            double a=(line.IndexOf(d)-(drops.Length-1)*.5)*53,b=0;
            if(j>=0) {
                a=center+(j-(group.Count-1)*.5)*18.4;
                if(group.Count==3) {
                    a=center+(j-1)*(hub==null?18.4:28.52);
                    b=(j==1?-1:1)*(hub==null?14.72:11.41);
                }
                if(group.Count==4) { a=center+(j<2?-18.4:18.4); b=j==1||j==2?-18.4:18.4; }
            }
            d.tx=vertical?45-b:115+a; d.ty=vertical?115+a:45+b;
        }
    }
    const double dt=1.0/120;
    public void Step() {
        time+=dt; settle-=dt; glow+=((near || held!=null?1:0)-glow)*dt*10;
        for(int i=0;i<drops.Length;i++) {
            Drop d=drops[i];
            bool join=data.links.Length>0;
            double k=join?30:40,c=join?8.2:9;
            double gx=d.tx,gy=d.ty;
            if(d==held) { // 紧跟手指，跑得快时顺着方向拉长一点
                gx=hx; gy=hy; k=520; c=38;
                d.v2+=Math.Max(-1,Math.Min(1,(Math.Abs(d.vx)-Math.Abs(d.vy))/500))*20*dt;
            } else if(held!=null) { k=120; c=17; }
            d.vx+=((gx-d.x)*k-d.vx*c)*dt;
            d.vy+=((gy-d.y)*k-d.vy*c)*dt;
            d.x+=d.vx*dt; d.y+=d.vy*dt;
            d.stir+=((d.busy?1:0)-d.stir)*dt*2;
            d.talk+=((d.busy?1:0)-d.talk)*dt*3;
            d.ease=Math.Min(1,d.ease+dt/.8);
            d.level=d.start+(d.target-d.start)*d.ease*d.ease*(3-2*d.ease);
            d.v2+=(-190*d.m2-3.4*d.v2)*dt; d.m2+=d.v2*dt;
            d.v3+=(-420*d.m3-4.6*d.v3)*dt; d.m3+=d.v3*dt;
            double force=Math.Sin(time*2.1+i*1.7)*(4+15*d.stir)-d.vx*1.2;
            double sum=0;
            for(int j=0;j<24;j++) {
                double l=d.h[j==0?1:j-1],r=d.h[j==23?22:j+1];
                d.v[j]+=((l+r-2*d.h[j])*800-d.h[j]*26-d.v[j]*2.6+(j/23.0-.5)*force)*dt;
            }
            for(int j=0;j<24;j++) sum+=d.h[j]+=d.v[j]*dt;
            for(int j=0;j<24;j++) d.h[j]-=sum/24;
            Bubbles(d);
            for(int j=0;j<i;j++) {
                var e=drops[j];
                double dx=d.x-e.x,dy=d.y-e.y;
                // 只在碰上的一瞬间给弹力，否则会越抖越大。
                double dist=Math.Sqrt(dx*dx+dy*dy);
                if(dist<41 && dist>=41+(dx*(d.vx-e.vx)+dy*(d.vy-e.vy))*dt/dist) {
                    d.v2+=.9; e.v2+=.9; d.v3+=.7; e.v3-=.7;
                    d.Push(d.x-dx/2,-18); e.Push(e.x+dx/2,-18);
                }
            }
        }
    }
    void Bubbles(Drop d) {
        d.next-=dt;
        if(d.busy && d.stir>.3 && d.next<=0) {
            double x=Rand(-8.5,8.5),y=Math.Sqrt(400-x*x)-2;
            int n=random.NextDouble()<.3?3:1;
            for(int j=0;j<n;j++) d.bubbles.Add(new Bubble{x=x+Rand(-2,2),y=y+j*3,r=.2,
                size=random.NextDouble()<.18?Rand(2,2.95):Rand(.65,1.62),phase=Rand(0,6),w=Rand(5,8)});
            d.next=Rand(.18,.8)*(data.links.Length>0?1.9:1);
        }
        // 气泡用滴内坐标，拖走或聚拢时不会掉队。
        for(int j=d.bubbles.Count-1;j>=0;j--) {
            Bubble b=d.bubbles[j];
            double top=d.Surface(d.x+b.x)-d.y+b.r*.5;
            if(b.age==0) {
                b.r+=(b.size-b.r)*dt*3.5;
                b.v+=(10+10.5*Math.Sqrt(b.r)-b.v)*dt*2.6;
                b.y-=b.v*dt; b.phase+=b.w*dt; b.x+=Math.Cos(b.phase)*b.r*2.4*dt;
                if(b.y<=top) { b.age=1e-6; d.Push(d.x+b.x,-3*b.size); }
            } else {
                b.age+=dt; b.y=top;
                if(b.age>.06+b.size*.09) { d.bubbles.RemoveAt(j); d.Push(d.x+b.x,b.size*10); }
            }
        }
    }

    public double Scale;
    public int W,H;
    public int[] pixels;
    public void Resize(double scale) {
        Scale=scale; W=(int)Math.Round((vertical?90:230)*scale); H=(int)Math.Round((vertical?230:90)*scale);
        pixels=new int[W*H];
    }
    static double Clamp(double f) { return f<0?0:f>1?1:f; }
    static int Pack(double r,double g,double b,double a) {
        return ((int)(255*a+.5)<<24)|((int)(r*a+.5)<<16)|((int)(g*a+.5)<<8)|(int)(b*a+.5);
    }
    void Over(int at,int top) {
        int below=pixels[at];
        if(below==0) { pixels[at]=top; return; }
        int keep=255-(int)((uint)top>>24),sum=0;
        for(int k=0;k<32;k+=8) sum|=Math.Min(255,((top>>k)&255)+((below>>k)&255)*keep/255)<<k;
        pixels[at]=sum;
    }
    // 托盘平时看不见，但中线附近留了一点点不透明度，好让人按得住、拖得走。
    void Tray() {
        double z=Scale,lo=Slot(0),hi=Slot(drops.Length-1);
        for(int j=0;j<H;j++) for(int i=0;i<W;i++) {
            double a=(vertical?j:i)/z,b=(vertical?i:j)/z-45;
            double over=a<lo?lo-a:a>hi?a-hi:0,dist=Math.Sqrt(over*over+b*b);
            double show=glow*Clamp((27-dist)*z+.5);
            if(show>.01) pixels[j*W+i]=Pack(255*.55,255*.55,255*.55,.22*show);
            else if(dist<12) pixels[j*W+i]=1<<24;
        }
    }
    public Point Bead(Drop d) {
        return new Point((int)Math.Round(d.x*Scale),(int)Math.Round((d.y-27+1.4*Math.Sin(time*2))*Scale));
    }
    public void Draw() {
        Array.Clear(pixels,0,pixels.Length);
        Tray();
        foreach(var d in drops) {
            if(d!=held && !data.links.Any(l=>l.from==d.id || l.to==d.id)) Paint(new[]{d});
        }
        if(data.links.Length>0) Paint(drops.Where(d=>data.links.Any(l=>l.from==d.id || l.to==d.id)).ToArray());
        if(held!=null && !data.links.Any(l=>l.from==held.id || l.to==held.id)) Paint(new[]{held});
        foreach(var d in drops) if(d.wait) {
            Point p=Bead(d);
            for(int y=Math.Max(0,p.Y-(int)(4*Scale));y<=Math.Min(H-1,p.Y+4*Scale);y++)
            for(int x=Math.Max(0,p.X-(int)(4*Scale));x<=Math.Min(W-1,p.X+4*Scale);x++) {
                double a=Clamp(3.2*Scale+.5-Math.Sqrt((x-p.X)*(x-p.X)+(y-p.Y)*(y-p.Y)));
                if(a>0) Over(y*W+x,Pack(242,193,78,a));
            }
        }
    }
    void Paint(Drop[] group) {
        if(group.Length==0) return;
        double z=Scale;
        int left=Math.Max(0,(int)((group.Min(d=>d.x)-25)*z)),right=Math.Min(W,(int)((group.Max(d=>d.x)+25)*z+1));
        int top=Math.Max(0,(int)((group.Min(d=>d.y)-25)*z)),bottom=Math.Min(H,(int)((group.Max(d=>d.y)+25)*z+1));
        // 每列只插值一次。距离权重在整块玻璃里连续，接缝两侧用同一条水面。
        for(int k=left;k<right;k++) {
            double x=(k+.5)/z;
            foreach(var d in group) {
                d.front=d.Surface(x);
                d.back=d.y+16.8-33.6*d.level+(d.Surface(2*d.x-x)-d.y-16.8+33.6*d.level)*.7-1.85;
                d.dx=x-d.x;
            }
            for(int j=top;j<bottom;j++) {
                double y=(j+.5)/z,dist=1000,total=0,front=0,back=0,r=0,g=0,b=0,light=0,alpha=0;
                foreach(var d in group) {
                    double dx=d.dx,dy=y-d.y,q=dx*dx+dy*dy;
                    double len=Math.Sqrt(q),u=dx/(len+.000001);
                    double sd=len-20;
                    if(len>14) sd-=20*(d.m2*(2*u*u-1)+d.m3*u*(4*u*u-3));
                    double h=6-Math.Abs(sd-dist);
                    dist=Math.Min(dist,sd)-(h>0?h*h/24:0);
                    double w=1;
                    if(group.Length>1) {
                        double fall=1+q*.0028;
                        w=(1+2.4*d.talk)/(fall*fall*fall);
                    }
                    total+=w;
                    front+=d.front*w; back+=d.back*w;
                    int c=data.offline?0x919191:d.color;
                    r+=w*(c>>16); g+=w*((c>>8)&255); b+=w*(c&255);
                    alpha+=w*(d.unknown ? .79:1);
                    double a=dx+8.4,t=dy+11;
                    light=Math.Max(light,.34*Clamp(2-(a-t)*(a-t)*.035-(a+t)*(a+t)*.17));
                    foreach(var f in d.bubbles) {
                        double bx=dx-f.x,by=dy-f.y;
                        if(bx*bx+by*by>16) continue;
                        double edge=Math.Abs(Math.Sqrt(bx*bx+by*by)-f.r)*z;
                        light=Math.Max(light,.15+.51*Clamp(1-edge)-.15*Clamp(edge)*Clamp((bx*bx+by*by-f.r*f.r)*z));
                    }
                }
                double aa=Clamp(.5-dist*z);
                if(aa==0) continue;
                double water=Clamp(.5+(y-front/total)*z);
                double rear=Clamp(.5+(y-back/total)*z)*(1-water);
                double tint=(.29+.71*water+.4*rear)*(1-light)/total;
                double white=255*light;
                Over(j*W+k,Pack(r*tint+white,g*tint+white,b*tint+white,aa*(.82+.18*water)*alpha/total));
            }
        }
    }
    public Bitmap Image() {
        Bitmap bmp=new Bitmap(W,H,PixelFormat.Format32bppPArgb);
        var bits=bmp.LockBits(new Rectangle(0,0,W,H),ImageLockMode.WriteOnly,bmp.PixelFormat);
        Marshal.Copy(pixels,0,bits.Scan0,pixels.Length);
        bmp.UnlockBits(bits);
        return bmp;
    }
}

class Feed {
    readonly string url;
    public volatile bool paused;
    public Feed(string address) { url=address; }
    // 每秒向助手要一次；助手是只读的，这边一退出它也跟着退。
    public void Listen(Action<State> send) {
        string script=Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"server","overlay.mjs"),previous=null;
        for(;;) {
            try {
                var info=new ProcessStartInfo("node","--no-warnings \""+script+"\" "+url){UseShellExecute=false,CreateNoWindow=true,
                    RedirectStandardInput=true,RedirectStandardOutput=true,StandardOutputEncoding=System.Text.Encoding.UTF8};
                using(var node=Process.Start(info)) {
                    try {
                        for(;;) {
                            if(!paused) {
                                node.StandardInput.WriteLine();
                                string json=node.StandardOutput.ReadLine();
                                if(json==null) break;
                                if(json!=previous) send(new JavaScriptSerializer().Deserialize<State>(json));
                                previous=json;
                            }
                            Thread.Sleep(1000);
                        }
                    } finally { try { node.Kill(); } catch(InvalidOperationException) {} catch(System.ComponentModel.Win32Exception) {} }
                }
            } catch(IOException) {} catch(System.ComponentModel.Win32Exception) {} catch(ArgumentException) {} catch(InvalidOperationException) {}
            previous=null;
            try { send(new State{offline=true}); } catch(InvalidOperationException) { return; } // 窗口已经关了
            Thread.Sleep(5000);
        }
    }
}

class Native {
    [StructLayout(LayoutKind.Sequential,Pack=1)]
    public struct Blend { public byte op,flags,opacity,alpha; }
    [StructLayout(LayoutKind.Sequential)]
    public struct Box { public int left,top,right,bottom; }
    [DllImport("user32.dll")] public static extern bool UpdateLayeredWindow(IntPtr hwnd,IntPtr dc,ref Point pos,ref Size size,IntPtr src,ref Point origin,int key,ref Blend blend,int flags);
    [DllImport("gdi32.dll")] public static extern IntPtr CreateCompatibleDC(IntPtr dc);
    [DllImport("gdi32.dll")] public static extern IntPtr SelectObject(IntPtr dc,IntPtr obj);
    [DllImport("gdi32.dll")] public static extern bool DeleteObject(IntPtr obj);
    [DllImport("gdi32.dll")] public static extern bool DeleteDC(IntPtr dc);
    [DllImport("gdi32.dll")] public static extern IntPtr CreateDIBSection(IntPtr dc,int[] info,int usage,out IntPtr bits,IntPtr section,int offset);
    [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr context);
    [DllImport("shcore.dll")] public static extern int SetProcessDpiAwareness(int mode);
    [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] public static extern uint GetDpiForWindow(IntPtr window);
    [DllImport("user32.dll")] public static extern bool SystemParametersInfo(int action,int param,out bool value,int flags);
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr handle,out Box box);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr handle,System.Text.StringBuilder name,int count);
    [DllImport("user32.dll")] public static extern short GetAsyncKeyState(int key);
    [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(Point p);
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr handle);
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr handle,int how);
    [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr handle);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr handle);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr handle,System.Text.StringBuilder text,int count);
    delegate bool Each(IntPtr handle,IntPtr data);
    [DllImport("user32.dll")] static extern bool EnumWindows(Each each,IntPtr data);
    public static IntPtr Hub() {
        IntPtr found=IntPtr.Zero;
        EnumWindows(delegate(IntPtr h,IntPtr x) {
            var text=new System.Text.StringBuilder(512);
            if(!IsWindowVisible(h) || GetClassName(h,text,512)==0 || text.ToString()!="Chrome_WidgetWin_1") return true;
            GetWindowText(h,text,512);
            if(text.ToString()!="AI 总管" && !text.ToString().EndsWith(" · AI 总管")) return true;
            found=h; return false;
        },IntPtr.Zero);
        return found;
    }
    public static bool Full(Rectangle mine) {
        var h=GetForegroundWindow();
        var name=new System.Text.StringBuilder(256);
        GetClassName(h,name,256);
        if(new[]{"Progman","WorkerW","Shell_TrayWnd","Shell_SecondaryTrayWnd"}.Contains(name.ToString())) return false;
        Box b;
        Rectangle r=Screen.FromHandle(h).Bounds;
        return h!=IntPtr.Zero && r==mine && GetWindowRect(h,out b) && b.left<=r.Left && b.top<=r.Top && b.right>=r.Right && b.bottom>=r.Bottom;
    }
}

class QuietForm : Form {
    public QuietForm() {
        FormBorderStyle=FormBorderStyle.None; ShowInTaskbar=false; TopMost=true;
        StartPosition=FormStartPosition.Manual; AutoScaleMode=AutoScaleMode.None;
    }
    protected override bool ShowWithoutActivation { get { return true; } }
    protected override CreateParams CreateParams {
        get { var p=base.CreateParams; p.ExStyle|=0x08000080; return p; }
    }
    protected override void WndProc(ref Message m) {
        if(m.Msg==0x21) { m.Result=(IntPtr)3; return; }
        base.WndProc(ref m);
    }
}

class Card : QuietForm {
    public List<string> rows=new List<string>();
    public List<int> clicks=new List<int>();
    public int line;
    public Action open;
    public Card() {
        BackColor=Color.FromArgb(38,38,36); DoubleBuffered=true;
    }
    public void Place(Rectangle anchor,double scale) {
        line=(int)Math.Round(27*scale);
        Size=new Size((int)(270*scale),line*rows.Count+line/2);
        var screen=Screen.FromRectangle(anchor).WorkingArea;
        int x=Math.Max(screen.Left,Math.Min(screen.Right-Width,anchor.Left+(anchor.Width-Width)/2));
        int y=anchor.Bottom+Height<=screen.Bottom?anchor.Bottom:anchor.Top-Height;
        Location=new Point(x,Math.Max(screen.Top,y));
        using(var path=new System.Drawing.Drawing2D.GraphicsPath()) {
            int r=line;
            path.AddArc(0,0,r,r,180,90); path.AddArc(Width-r,0,r,r,270,90);
            path.AddArc(Width-r,Height-r,r,r,0,90); path.AddArc(0,Height-r,r,r,90,90);
            path.CloseFigure();
            var old=Region; Region=new Region(path); if(old!=null) old.Dispose();
        }
        Invalidate(); Show();
    }
    protected override void OnPaint(PaintEventArgs e) {
        using(var font=new Font("Microsoft YaHei UI",line*.47f,FontStyle.Regular,GraphicsUnit.Pixel))
        for(int i=0;i<rows.Count;i++)
            TextRenderer.DrawText(e.Graphics,rows[i],font,new Rectangle(line/2,line/4+i*line,Width-line,line),
                clicks.Contains(i)?Color.FromArgb(151,197,254):Color.WhiteSmoke,
                TextFormatFlags.VerticalCenter|TextFormatFlags.SingleLine|TextFormatFlags.EndEllipsis|TextFormatFlags.NoPrefix);
    }
    protected override void OnMouseUp(MouseEventArgs e) {
        if(clicks.Contains((e.Y-line/4)/line)) { Hide(); open(); }
    }
}


class Settings { public int? x,y; public bool vertical,animate=true; public List<string> order; }

class Overlay : QuietForm {
    readonly string config,url;
    Settings prefs=new Settings();
    Water water=new Water();
    Timer animation=new Timer{Interval=15}, check=new Timer{Interval=1500}, hover=new Timer{Interval=600},
        outside=new Timer{Interval=80};
    Card card=new Card();
    Drop pointed,selected,grabbed;
    Point down,origin;
    bool pressed,dragging,hidden,motion,ready;
    Stopwatch clock=new Stopwatch();
    double carry;
    int turn;
    bool demo;
    State real=new State{offline=true};
    Feed feed;
    Timer cycle=new Timer{Interval=1900};
    [StructLayout(LayoutKind.Sequential)]
    struct Position { public int x,y; }
    protected override CreateParams CreateParams {
        get { var p=base.CreateParams; p.ExStyle|=0x80000; return p; }
    }
    public Overlay(string address,string file,bool showDemo) {
        config=file; url=address; demo=showDemo;
        try { prefs=new JavaScriptSerializer().Deserialize<Settings>(File.ReadAllText(file))??new Settings(); }
        catch(IOException) {} catch(UnauthorizedAccessException) {} catch(ArgumentException) {} catch(InvalidOperationException) {}
        water.vertical=prefs.vertical; water.order=prefs.order??water.order;
        Location=prefs.x.HasValue && prefs.y.HasValue?new Point(prefs.x.Value,prefs.y.Value):Screen.PrimaryScreen.Bounds.Location;
        card.open=Open;
        animation.Tick+=Tick;
        check.Tick+=Check;
        hover.Tick+=delegate {
            hover.Stop();
            if(pointed!=null && !card.Visible && !Capture && Hit()==pointed) PanelFor(pointed,true);
        };
        outside.Tick+=delegate {
            if(!card.Visible) { outside.Stop(); return; }
            Point p=Cursor.Position;
            if(selected==null ? Hit()!=pointed || Capture :
               ((Native.GetAsyncKeyState(1)<0 || Native.GetAsyncKeyState(2)<0) && !card.Bounds.Contains(p) && Native.WindowFromPoint(p)!=Handle)) Dismiss();
        };
        var menu=new ContextMenuStrip();
        menu.Items.Add("打开 AI 总管",null,delegate { Open(); });
        var toggle=menu.Items.Add("",null,delegate { prefs.animate=!prefs.animate; Save(); RefreshMotion(); });
        var show=menu.Items.Add("",null,delegate { Demo(!demo); });
        var layout=menu.Items.Add("",null,delegate { Rotate(!water.vertical); Fit(false); Save(); });
        menu.Items.Add("退出",null,delegate { Close(); });
        menu.Opening+=delegate { if(!demo) Dismiss(); toggle.Text=prefs.animate?"关掉动画":"打开动画"; show.Text=demo?"停止演示":"看演示"; layout.Text=water.vertical?"横排":"竖排"; };
        ContextMenuStrip=menu;
    }
    protected override void OnShown(EventArgs e) {
        base.OnShown(e);
        ready=true; ResizePixels(); Fit(!prefs.x.HasValue);
        water.Apply(real,true);
        RefreshMotion(); check.Start();
        cycle.Tick+=delegate {
            if(++turn>=State.Scenes.Length*3) Demo(false); else Scene();
        };
        if(demo) Demo(true);
        feed=new Feed(url);
        var thread=new Thread(delegate() {
            feed.Listen(s=>BeginInvoke(new Action(delegate { real=s; if(!demo) UpdateState(s); })));
        });
        thread.IsBackground=true; thread.Start();
    }
    void Demo(bool on) {
        demo=on; turn=0; Dismiss();
        if(on) { Scene(); cycle.Start(); } else { cycle.Stop(); UpdateState(real); }
    }
    void Scene() { // 每种状态停三拍，说话的那家轮着换
        UpdateState(State.Demo(turn/3,turn%3));
        if(hidden) return;
        card.rows.Clear(); card.clicks.Clear(); card.rows.Add("演示　"+State.Scenes[turn/3]);
        card.Place(Bounds,water.Scale);
    }
    void Save() {
        prefs.x=Left; prefs.y=Top; prefs.vertical=water.vertical; prefs.order=water.order;
        try {
            Directory.CreateDirectory(Path.GetDirectoryName(config));
            File.WriteAllText(config,new JavaScriptSerializer().Serialize(prefs));
        } catch(IOException) {} catch(UnauthorizedAccessException) {}
    }
    void Open() {
        Dismiss();
        IntPtr hub=Native.Hub();
        if(hub!=IntPtr.Zero) {
            if(Native.IsIconic(hub)) Native.ShowWindow(hub,9);
            Native.SetForegroundWindow(hub);
            return;
        }
        string exe=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),"ai-hub","AI 总管.exe");
        try { Process.Start(new ProcessStartInfo(File.Exists(exe)?exe:url){UseShellExecute=true}); }
        catch(System.ComponentModel.Win32Exception) {}
    }
    void ResizePixels() {
        double scale;
        try { scale=Native.GetDpiForWindow(Handle)/96.0; }
        catch(EntryPointNotFoundException) { using(var g=CreateGraphics()) scale=g.DpiX/96; }
        water.Resize(scale); Size=new Size(water.W,water.H);
    }
    void Fit(bool reset) {
        if(reset || !Screen.AllScreens.Any(s=>s.Bounds.Contains(new Point(Left+Width/2,Top+Height/2)))) {
            if(water.vertical) Rotate(false);
            Rectangle area=Screen.PrimaryScreen.WorkingArea;
            Location=new Point(area.Left+(area.Width-Width)/2,area.Top);
        }
        Rectangle r=Screen.FromControl(this).WorkingArea;
        Location=new Point(Math.Max(r.Left,Math.Min(Left,r.Right-Width)),Math.Max(r.Top,Math.Min(Top,r.Bottom-Height)));
    }
    void Rotate(bool vertical) {
        Point center=new Point(Left+Width/2,Top+Height/2);
        water.vertical=vertical; ResizePixels();
        Location=new Point(center.X-Width/2,center.Y-Height/2);
        if(water.data!=null) { water.Apply(water.data,true); Render(); }
    }
    protected override void WndProc(ref Message m) {
        base.WndProc(ref m);
        if(!ready) return;
        if(m.Msg==0x2e0) {
            var rect=(Native.Box)Marshal.PtrToStructure(m.LParam,typeof(Native.Box));
            Location=new Point(rect.left,rect.top);
            ResizePixels(); Dismiss(); Render();
        }
        if(m.Msg==0x7e) { Fit(false); Render(); }
        if(m.Msg==0x1a) RefreshMotion();
    }
    void RefreshMotion() {
        bool allowed;
        motion=prefs.animate && (!Native.SystemParametersInfo(0x1042,0,out allowed,0) || allowed);
        if(water.data!=null) UpdateState(water.data);
    }
    void UpdateState(State state) {
        water.Apply(state,!motion || state.offline || hidden);
        if(selected!=null && card.Visible) PanelFor(selected,false);
        Render();
    }
    void Check(object sender,EventArgs e) {
        bool full=Native.Full(Screen.FromControl(this).Bounds);
        if(full!=hidden) {
            hidden=full; feed.paused=full;
            if(full) { Dismiss(); Hide(); animation.Stop(); }
            else { Show(); Render(); }
        }
        if(water.data.quotas.Any(q=>q.resetsAt>0 && q.Expired && q.usedPct!=0)) {
            foreach(var q in water.data.quotas) if(q.Expired) q.usedPct=0;
            UpdateState(water.data);
        }
    }
    void Tick(object sender,EventArgs e) {
        carry+=Math.Min(.12,clock.Elapsed.TotalSeconds);
        clock.Restart();
        while(carry>=1.0/120) { water.Step(); carry-=1.0/120; }
        Render();
    }
    void Render() {
        if(hidden || water.data==null) return;
        water.Draw();
        // 直接拷到顶朝上的位图，免得 GDI 再乘一遍透明度。
        IntPtr dc=Native.CreateCompatibleDC(IntPtr.Zero),bits;
        var dib=Native.CreateDIBSection(dc,new[]{40,water.W,-water.H,0x200001,0,0,0,0,0,0},0,out bits,IntPtr.Zero,0);
        if(dib==IntPtr.Zero) { Native.DeleteDC(dc); return; }
        var old=Native.SelectObject(dc,dib);
        Marshal.Copy(water.pixels,0,bits,water.pixels.Length);
        Point pos=Location,zero=Point.Empty;
        Size size=new Size(water.W,water.H);
        var blend=new Native.Blend{opacity=255,alpha=1};
        Native.UpdateLayeredWindow(Handle,IntPtr.Zero,ref pos,ref size,dc,ref zero,0,ref blend,2);
        Native.SelectObject(dc,old); Native.DeleteObject(dib); Native.DeleteDC(dc);
        if(motion && water.Moving) {
            if(!animation.Enabled) { clock.Restart(); animation.Start(); }
        } else animation.Stop();
    }
    Drop Hit() { return Hit(Cursor.Position); }
    Drop Hit(Point p) {
        p=PointToClient(p);
        double best=double.MaxValue;
        Drop found=null;
        foreach(var d in water.drops) {
            double dist=Math.Pow(p.X/water.Scale-d.x,2)+Math.Pow(p.Y/water.Scale-d.y,2);
            if(dist<best) { found=d; best=dist; }
        }
        return best<23*23?found:null;
    }
    void Near(bool on) {
        if(water.near==on) return;
        water.near=on;
        if(motion) water.Wake(.7); else water.glow=on?1:0;
        Render();
    }
    void Dismiss() { card.Hide(); outside.Stop(); hover.Stop(); selected=null; pointed=null; }
    protected override void OnMouseDown(MouseEventArgs e) {
        if(e.Button!=MouseButtons.Left) return;
        down=PointToScreen(e.Location); origin=Location; dragging=false; grabbed=Hit(down); Capture=true; pressed=true;
        hover.Stop();
        if(e.Clicks==2) { Capture=false; Open(); }
    }
    protected override void OnMouseMove(MouseEventArgs e) {
        Point p=PointToScreen(e.Location);
        if(pressed) {
            int x=p.X-down.X,y=p.Y-down.Y;
            if(!dragging && Math.Abs(x)+Math.Abs(y)<5*water.Scale) return;
            if(!dragging) { dragging=true; Dismiss(); water.held=water.drops.Contains(grabbed)?grabbed:null; }
            if(grabbed!=null) {
                if(water.held==null) return; // 拖到一半它不见了
                Point at=PointToClient(p);
                water.Drag(at.X/water.Scale,at.Y/water.Scale);
                if(!motion) foreach(var d in water.drops) { d.x=d==water.held?water.hx:d.tx; d.y=d==water.held?water.hy:d.ty; }
                if(!animation.Enabled) Render();
                return;
            }
            Location=new Point(origin.X+x,origin.Y+y);
            return;
        }
        Near(true);
        if(!card.Visible && pointed!=Hit()) {
            pointed=Hit(); hover.Stop(); hover.Start();
        }
    }
    protected override void OnMouseLeave(EventArgs e) { hover.Stop(); pointed=null; Near(false); }
    protected override void OnMouseUp(MouseEventArgs e) {
        if(e.Button!=MouseButtons.Left || !pressed) return;
        pressed=false; Capture=false;
        if(dragging && grabbed!=null) { LetGo(); Save(); return; }
        if(dragging) {
            var r=Screen.FromPoint(Cursor.Position).WorkingArea;
            double margin=24*water.Scale;
            bool edge=Math.Min(Math.Abs(Cursor.Position.X-r.Left),Math.Abs(r.Right-Cursor.Position.X))<margin+21*water.Scale;
            if(edge!=water.vertical) Rotate(edge);
            Fit(false); Save(); return;
        }
        Drop d=Hit(PointToScreen(e.Location));
        bool close=selected==d && card.Visible;
        Dismiss();
        if(!close && d!=null) { selected=d; PanelFor(d,false); }
    }
    void LetGo() {
        if(water.held==null) return;
        water.Release();
        if(!motion) foreach(var d in water.drops) { d.x=d.tx; d.y=d.ty; }
        Render();
    }
    protected override void OnMouseCaptureChanged(EventArgs e) { if(!Capture) { pressed=false; LetGo(); } } // 拖到一半被系统打断也要归位
    static string QuotaText(Quota q) {
        return q==null?"暂无数据":"剩余 "+q.Left+"%"+(q.resetsAt>0 && !q.Expired?"　"+q.Reset.ToString("MM月dd日 HH:mm")+" 重置":"　重置时间未知");
    }
    void PanelFor(Drop d,bool tip) {
        if(!water.drops.Contains(d)) { Dismiss(); return; }
        card.rows.Clear(); card.clicks.Clear();
        card.rows.Add(d.name+(water.data.offline?"　总管没开，双击打开":tip?"　"+QuotaText(d.hour??d.week):""));
        if(!tip) {
            card.rows.Add("5 小时　"+QuotaText(d.hour));
            card.rows.Add("每周　"+QuotaText(d.week));
            foreach(var items in new[]{water.data.running,water.data.pending}) {
                card.rows.Add(items==water.data.running?"正在运行":"等你定");
                foreach(var item in items.Where(i=>i.provider==d.id).Take(3)) {
                    card.clicks.Add(card.rows.Count);
                    card.rows.Add(String.IsNullOrWhiteSpace(item.title)?"未命名会话":item.title.Replace('\n',' ').Replace('\r',' '));
                }
                if(!card.clicks.Contains(card.rows.Count-1)) card.rows.Add("暂无");
            }
        }
        int radius=(int)(24*water.Scale);
        card.Place(new Rectangle(Left+(int)(d.x*water.Scale)-radius,Top+(int)(d.y*water.Scale)-radius,2*radius,2*radius),water.Scale);
        outside.Start();
    }


    static void Dpi() {
        try { if(Native.SetProcessDpiAwarenessContext((IntPtr)(-4))) return; } catch(EntryPointNotFoundException) {}
        try { if(Native.SetProcessDpiAwareness(2)==0) return; } catch(EntryPointNotFoundException) {} catch(DllNotFoundException) {}
        Native.SetProcessDPIAware();
    }
    static void Offline(string folder,bool bench) {
        var w=new Water(); w.Resize(1.5);
        if(bench) {
            w.Apply(State.Demo(4,0),true);
            for(int i=0;i<180;i++) w.Step();
            w.Draw();
            var watch=Stopwatch.StartNew();
            for(int i=0;i<600;i++) {
                if(i%57==0) w.Apply(State.Demo(4,i/57),false);
                for(int n=0;n<4;n++) w.Step();
                w.Draw();
            }
            Console.WriteLine("150% DPI，600 帧，平均每帧 {0:F3} 毫秒",watch.Elapsed.TotalMilliseconds/600);
            return;
        }
        Directory.CreateDirectory(folder);
        for(int i=0;i<State.Scenes.Length;i++) {
            w=new Water(); w.Resize(1.5);
            var s=State.Demo(i,0);
            w.Apply(new State{providers=s.providers,quotas=s.quotas},true);
            if(i==7) w.Apply(State.Demo(1,0),true);
            w.Apply(s,false);
            for(int n=1;n<=408;n++) {
                if(n==228 && s.links.Length>0) w.Apply(State.Demo(i,1),false);
                w.Step();
                if(n!=42 && n!=168 && n!=384) continue;
                w.Draw();
                using(var bmp=w.Image()) bmp.Save(Path.Combine(folder,State.Scenes[i]+"-"+n+".png"),ImageFormat.Png);
            }
        }
        Console.WriteLine("已生成 9 组共 27 张透明图片");
    }
    [STAThread]
    static int Main(string[] args) {
        string url="http://127.0.0.1:4777/";
        string config=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),".ai-hub","overlay.json");
        string frames=null;
        bool bench=false,demo=false;
        for(int i=0;i<args.Length;i++) {
            switch(args[i]) {
                case "--frames": frames=args[++i]; break;
                case "--bench": bench=true; break;
                case "--demo": demo=true; break;
                case "--config": config=Path.GetFullPath(args[++i]); break;
                case "--url": url=new Uri(args[++i]).AbsoluteUri.TrimEnd('/')+"/"; break;
                default: return 2;
            }
        }
        if(bench || frames!=null) { Offline(frames,bench); return 0; }
        bool first;
        using(var mutex=new Mutex(true,@"Local\AIHubDropTrial",out first)) {
            if(!first) return 0;
            Dpi();
            Application.EnableVisualStyles();
            Application.Run(new Overlay(url,config,demo));
        }
        return 0;
    }
}
