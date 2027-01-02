using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.Drawing.Drawing2D;
using System.Globalization;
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
    public DateTime Reset { get { try { return new DateTime(1970,1,1,0,0,0,DateTimeKind.Utc).AddMilliseconds(resetsAt ?? 0).ToLocalTime(); } catch(ArgumentOutOfRangeException) { return DateTime.MaxValue; } } }
    public bool Expired { get { return resetsAt > 0 && Reset <= DateTime.Now; } }
}
class Item { public string provider, title,threadId; }
class Link { public string from, to; }
class Agent { public string id,name; public int color; }
class State {
    public string[] providers = {"claude","codex","antigravity"};
    public Quota[] quotas = {};
    public Agent[] agents = {};
    public Item[] running = {}, pending = {};
    public Link[] links = {};
    public Detail detail;
    public Dictionary<string,string> art; // 外接 AI 的画稿，只在变了的时候才有
    public Dictionary<string,Meter> meters=new Dictionary<string,Meter>();
    public bool offline;
    public static readonly string[] Scenes = {"空闲","在干活","两家","三家","四家","一家问两家","等你定","做完","额度很低","额度已用完"};
    public static State Demo(int scene, int turn) {
        var s = new State();
        if (scene==4) s.providers = s.providers.Concat(new[]{"deepseek"}).ToArray();
        int edges = scene==2 ? 1 : scene==3 ? 3 : scene==4 ? 4 : scene==5 ? 2 : 0;
        var links = new List<Link>();
        for(int i=0;i<edges;i++) links.Add(new Link {from=s.providers[scene==5?0:i],to=s.providers[(i+1)%s.providers.Length]});
        s.links=links.ToArray();
        if(scene==1 || scene==7 && turn==0 || edges>0) s.running=new[]{new Item{provider=s.providers[edges==0?0:turn%(scene==2?2:s.providers.Length)],title=L.T("整理会话记录")}};
        if(scene==6) s.pending=new[]{new Item{provider="codex",title=L.T("复核后有分歧")}};
        s.quotas=s.providers.Select((p,i)=>new Quota{provider=p,pool="演示/300m",usedPct=scene==9?100:scene==8?97:new[]{47,35,10,58}[i]}).ToArray();
        return s;
    }
}

class Bubble { public double x,y,r,size,v,phase,w,age; }
class Drop : IDisposable {
    public void Dispose() {
        face.Dispose();
        if(fish!=null) fish.Dispose();
    }
    public bool dry;
    public Face face=new Face();
    public Fish fish;
    public double fade,peek,bounce,alphaFactor=1;
    public bool glued;
    public Point cell; public double lag; public bool joined,swept;
    public string id,name;
    public int color; public double front,back,dx;
    public double x,y,tx,ty,vx,vy,m2,m3,v2,v3,n2,w2,stir,next,talk,level,target,start,ease;
    public bool busy,wait,unknown;
    public Plate plate=new Plate();
    public Quota hour,week;
    public double[] h=new double[24], v=new double[24];
    public List<Bubble> bubbles=new List<Bubble>();
    public Drop(string key) {
        id=key;
        if(Fish.Default(key)!=null) fish=new Fish(key);
        switch(key) {
            case "claude": name="Claude"; color=0xd97757; break;
            case "codex": name="GPT"; color=0x4db892; break;
            case "antigravity": name="Gemini"; color=0xd98ae6; break;
            default: name=key=="deepseek"?"DeepSeek":key; color=0x4a86ff; break;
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

class FishShape : IDisposable {
    public string part;
    public GraphicsPath path=new GraphicsPath();
    public SolidBrush ink,gray;
    public Matrix pose=new Matrix();
    public PointF[] outline,points;
    public float cx,cy,r;
    public bool lamp;
    public int rgb,alpha;
    public FishShape(string row) {
        string[] fields=row.Split('|'),tokens=fields[3].Split(' ');
        part=fields[0]; rgb=Convert.ToInt32(fields[1],16);
        alpha=(int)Math.Round(255*double.Parse(fields[2],CultureInfo.InvariantCulture));
        ink=new SolidBrush(Color.FromArgb(alpha<<24|rgb));
        int v=((rgb>>16)*30+((rgb>>8)&255)*59+(rgb&255)*11)/100;
        gray=new SolidBrush(Color.FromArgb(alpha,v,v,v));
        int i=0;
        Func<float> read=()=>float.Parse(tokens[i++],CultureInfo.InvariantCulture);
        float x=0,y=0;
        string op="";
        while(i<tokens.Length) {
            if(char.IsLetter(tokens[i][0])) op=tokens[i++];
            if(op=="Z") { path.CloseFigure(); op=""; continue; }
            float a=read(),b=read();
            if(op=="E") {
                cx=a; cy=b; r=read(); float h=read();
                path.AddEllipse(a-r,b-h,2*r,2*h);
                lamp=part=="fin" && Math.Abs(a-109)<1 && Math.Abs(b-14)<1;
                continue;
            }
            if(op=="M") { path.StartFigure(); op="L"; }
            else if(op=="L") path.AddLine(x,y,a,b);
            else if(op=="Q") {
                float u=read(),v1=read();
                path.AddBezier(x,y,(x+2*a)/3,(y+2*b)/3,(u+2*a)/3,(v1+2*b)/3,u,v1);
                a=u; b=v1;
            } else if(op=="C") {
                float u=read(),v1=read(),p=read(),q=read();
                path.AddBezier(x,y,a,b,u,v1,p,q); a=p; b=q;
            } else throw new FormatException(row);
            x=a; y=b;
        }
        using(var flat=(GraphicsPath)path.Clone()) {
            flat.Flatten(null,.45f); outline=flat.PathPoints; points=new PointF[outline.Length];
        }
    }
    public void Dispose() { path.Dispose(); ink.Dispose(); gray.Dispose(); pose.Dispose(); }
}

class InkLayer {
    Bitmap image;
    protected Graphics g;
    GCHandle pin;
    public int[] pixels;
    public int left,top,size;
    protected void Release() {
        if(g==null) return;
        g.Dispose(); image.Dispose(); pin.Free(); g=null;
    }
    protected void Prepare(Drop d,double z,double ox,double oy,double box=46) {
        int n=(int)Math.Ceiling(box*z);
        if(size!=n) {
            Release(); size=n; pixels=new int[n*n];
            // 直接画到固定的数组，避免逐帧锁图和复制。
            pin=GCHandle.Alloc(pixels,GCHandleType.Pinned);
            image=new Bitmap(n,n,n*4,PixelFormat.Format32bppPArgb,pin.AddrOfPinnedObject());
            g=Graphics.FromImage(image); g.SmoothingMode=SmoothingMode.AntiAlias;
        }
        left=(int)Math.Floor((d.x-ox)*z)-n/2; top=(int)Math.Floor((d.y-oy)*z)-n/2;
        g.ResetTransform();
        g.Clear(Color.Transparent);
    }
}
class Fish : InkLayer, IDisposable {
    public static string Default(string id) {
        var own=FishArt.All.FirstOrDefault(a=>a.provider==id);
        return id=="claude"?"半月":id=="codex"?"折页":id=="antigravity"?"提灯小鱼":own==null?null:own.name;
    }
    public static string Choice(string id,Dictionary<string,string> names) {
        string name;
        return names!=null && names.TryGetValue(id,out name) && FishArt.All.Any(a=>a.provider==id && a.name==name)?name:Default(id);
    }
    public string name;
    readonly string owner;
    FishArt art;
    public FishShape[] parts;
    FishShape eye,body;
    SolidBrush dark;
    Pen lid;
    public Fish(string id) { owner=id; Select(Default(id)); }
    public void Select(string value) {
        var next=FishArt.All.First(a=>a.provider==owner && a.name==value);
        if(art==next) return;
        art=next;
        if(parts!=null) foreach(var p in parts) p.Dispose();
        name=value;
        parts=art.shapes.Select(row=>new FishShape(row)).ToArray();
        eye=parts.First(p=>p.part=="eye");
        body=parts.First(p=>p.part=="body");
        dark=parts.Where(p=>p.part=="eye").OrderBy(p=>(p.rgb>>16)+((p.rgb>>8)&255)+(p.rgb&255)).First().ink;
        if(lid!=null) lid.Dispose();
        lid=new Pen(dark,3.6f){StartCap=LineCap.Round,EndCap=LineCap.Round};
    }
    public void Dispose() {
        Release(); lid.Dispose();
        foreach(var p in parts) p.Dispose();
    }
    public double x,y,vx,vy,angle,face=1,tail,fin,blink=1,fold=1,shine=1,spin,breath,bend,squash;
    public double ouch,swim,done,air,land,phase,rest,height,duration,twist,drift,home,goal=1;
    public int jumps,groups,sweat;
    public bool moving,stranded;
    public double MouthX,MouthY;
    public void StartJump() { jumps=4; rest=0; moving=true; }
    public void Draw(Drop d,double z,double ox,double oy,bool offline) {
        Prepare(d,z,ox,oy);
        double scale=.21*Water.Limit(.8+d.level*.625,.8,1);
        double radius=19.6-20*(Water.Len(d.m2,d.n2)+Math.Abs(d.m3));
        foreach(var p in parts) {
            var m=p.pose; m.Reset();
            if(p.part=="tail") {
                m.Translate(36,40); m.Scale((float)(.86+.16*tail),1); m.Rotate((float)(tail*7-bend)); m.Translate(-36,-40);
            } else {
                m.Translate(62,40); m.Rotate((float)bend); m.Translate(-62,-40);
                if(p.part=="fin") {
                    m.Translate(70,42); m.Rotate((float)fin); m.Scale((float)fold,(float)fold); m.Translate(-70,-42);
                } else if(p.part=="eye") {
                    float wide=done>1.3?1.25f:1;
                    m.Translate(eye.cx,eye.cy); m.Scale(wide,wide*(float)blink); m.Translate(-eye.cx,-eye.cy);
                }
            }
            m.Translate(-62,-40,MatrixOrder.Append);
            m.Scale((float)(face*(1+.12*squash)),(float)(1+breath-.2*squash),MatrixOrder.Append);
            m.Rotate((float)(angle+spin),MatrixOrder.Append);
            if(d.joined && !stranded) continue;
            // 用轮廓求允许的最大比例，长尾和灯在靠边转身时也能完整留在玻璃里。
            Array.Copy(p.outline,p.points,p.points.Length); m.TransformPoints(p.points);
            foreach(var pt in p.points) {
                double a=pt.X*pt.X+pt.Y*pt.Y,b=x*pt.X+y*pt.Y;
                if(a*scale*scale+2*b*scale+x*x+y*y>radius*radius)
                    scale=(Math.Sqrt(b*b+a*(radius*radius-x*x-y*y))-b)/a;
            }
        }
        float px=(float)((d.x+x-ox)*z-left),py=(float)((d.y+y-oy)*z-top);
        foreach(var p in parts) {
            var m=p.pose;
            m.Scale((float)(scale*z),(float)(scale*z),MatrixOrder.Append);
            m.Translate(px,py,MatrixOrder.Append); g.Transform=m;
            if(p.part=="eye" && (stranded || ouch>0) && !offline) continue;
            if(p.lamp && !offline) p.ink.Color=Color.FromArgb((int)(p.alpha*shine)<<24|p.rgb);
            g.FillPath(offline?p.gray:p.ink,p.path);
        }
        if(ouch>0 && !stranded && !offline) { // 被撞疼了，眯一下眼
            g.Transform=eye.pose;
            float a=eye.cx,b=eye.cy,r=eye.r*1.35f;
            g.DrawLine(lid,a+r,b-r,a-r,b); g.DrawLine(lid,a-r,b,a+r,b+r);
        }
        if(stranded && !offline) {
            g.Transform=eye.pose;
            float a=eye.cx,b=eye.cy,r=eye.r*1.35f;
            if(air>0) {
                g.DrawLine(lid,a-r,b-r,a+r,b); g.DrawLine(lid,a+r,b,a-r,b+r);
            } else if(land>0) {
                g.DrawLine(lid,a-r,b-r,a+r,b+r); g.DrawLine(lid,a-r,b+r,a+r,b-r);
            } else g.FillPie(dark,a-r,b-r,2*r,2*r,180,180);
            g.Transform=body.pose;
            float h=air>0?7:(float)(4+breath*65);
            g.FillEllipse(dark,106,41-h,8,2*h);
            if(air>0) {
                g.ResetTransform();
                double u=air/duration;
                for(int i=0;i<sweat;i++) {
                    float sx=px+(float)((i==0?-1:1)*(3+u*8)*z),sy=py-(float)((5+28*u*(1-u)-12*u*u)*z);
                    if(sy<py+4*z) g.FillEllipse(Brushes.AliceBlue,sx,sy,(float)(2*z),(float)(2.7*z));
                }
            }
        }
        g.Flush();
    }
}
// 球旁边的小名字：平时放下面，被别的球或屏幕边挡住就翻到上面。
class Plate {
    static readonly Font sample=new Font("Microsoft YaHei UI",9,GraphicsUnit.Pixel);
    string key;
    int[] pixels;
    int w,h;
    public bool shown;
    public int spot; // 0 下面，1 上面，2 两头都被挡住，贴在自己球的下沿
    public RectangleF box;
    void Build(string name,double z) {
        string now=name+"|"+z.ToString("R");
        if(now==key) return;
        key=now;
        using(var font=new Font(sample.Name,(float)(9*z),FontStyle.Regular,GraphicsUnit.Pixel))
        using(var format=new StringFormat(StringFormat.GenericTypographic){Alignment=StringAlignment.Center,LineAlignment=StringAlignment.Center,Trimming=StringTrimming.EllipsisCharacter,FormatFlags=StringFormatFlags.NoWrap}) {
            using(var probe=new Bitmap(1,1)) using(var g=Graphics.FromImage(probe))
                w=(int)Math.Ceiling(Math.Min(52*z,g.MeasureString(name,font,9999,format).Width+8*z));
            h=(int)Math.Round(12*z);
            using(var bmp=new Bitmap(w,h,PixelFormat.Format32bppPArgb)) {
                using(var g=Graphics.FromImage(bmp))
                using(var path=new System.Drawing.Drawing2D.GraphicsPath())
                using(var back=new SolidBrush(Color.FromArgb(205,28,28,27)))
                using(var ink=new SolidBrush(Color.FromArgb(243,242,237))) {
                    g.SmoothingMode=System.Drawing.Drawing2D.SmoothingMode.AntiAlias;
                    g.TextRenderingHint=System.Drawing.Text.TextRenderingHint.AntiAliasGridFit;
                    path.AddArc(0,0,h-1,h-1,90,180); path.AddArc(w-h,0,h-1,h-1,270,180); path.CloseFigure();
                    g.FillPath(back,path);
                    g.DrawString(name,font,ink,new RectangleF((float)(3*z),(float)(-1.1*z),(float)(w-6*z),h),format);
                }
                var bits=bmp.LockBits(new Rectangle(0,0,w,h),ImageLockMode.ReadOnly,bmp.PixelFormat);
                pixels=new int[w*h]; Marshal.Copy(bits.Scan0,pixels,0,pixels.Length); bmp.UnlockBits(bits);
            }
        }
    }
    static RectangleF At(Drop d,double wide,int spot) { return new RectangleF((float)(d.x-wide/2),(float)(d.y+(spot==0?21:spot==1?-33:8)),(float)wide,12); }
    static bool Blocked(Drop d,Water water,double wide,int spot,double gap) {
        var r=At(d,wide,spot);
        if(spot==1?r.Top<water.T-34:r.Bottom>water.B+20.5) return true;
        return water.drops.Any(e=>e!=d && Water.Len(e.x-Math.Max(r.Left,Math.Min(r.Right,e.x)),e.y-Math.Max(r.Top,Math.Min(r.Bottom,e.y)))<gap);
    }
    public void Place(Drop d,Water water,double z) {
        Build(d.name,z);
        double wide=w/z;
        // 跑得快或拿在手里时不翻，免得来回跳
        if(d!=water.held && Water.Len(d.vx,d.vy)<60) {
            // 翻走以后要空得更宽裕才翻回来
            if(!Blocked(d,water,wide,0,spot==0?17:21)) spot=0;
            else spot=!d.wait && !Blocked(d,water,wide,1,spot==1?17:19)?1:2;
        }
        box=At(d,wide,spot);
    }
    public void Draw(int[] into,int W,int H,double z,double ox,double oy,double opacity) {
        int left=(int)Math.Round((box.Left-ox)*z),top=(int)Math.Round((box.Top-oy)*z);
        for(int j=Math.Max(0,-top);j<Math.Min(h,H-top);j++) for(int i=Math.Max(0,-left);i<Math.Min(w,W-left);i++) {
            int c=pixels[j*w+i],at=(top+j)*W+left+i;
            if(c==0) continue;
            int mine=0; double keep=255-((uint)c>>24)*opacity;
            for(int k=0;k<32;k+=8) mine|=Math.Min(255,(int)(((c>>k)&255)*opacity+((into[at]>>k)&255)*keep/255+.5))<<k;
            into[at]=mine;
        }
    }
}
class Water {
    public bool names;
    public double lift;
    double Lift { get { return names && !Travel && (near || held!=null)?1:0; } }
    public void DisposeFish() {
        foreach(var d in drops) d.Dispose();
    }
    public Drop[] drops={};
    public State data;
    public double ax=62,ay=45,L=20,R=2540,T=33,B=1420;
    public bool free,block,tucked,returning,fast;
    public bool Travel { get { return tucked || returning; } }
    public double left,right,edge,column,stay=10000;
    double idle,dwell,side;
    bool outside;
    public bool Far(double x,double y) { return drops.All(d=>Len(d.x-x,d.y-y)>60); }
    public bool Idle(double ms,bool allowed,double x,double y) {
        if(!Travel && !Far(x,y)) {
            idle=0;
            if(stay==4000) stay=2000;
        }
        else if(!allowed || Travel || block || held!=null || drops.Any(d=>d.wait || Len(d.vx,d.vy)>=3)) idle=0;
        else idle+=ms;
        return idle>=stay;
    }
    public bool EdgeHover(double ms,double x,double y,bool down,double speed) {
        double dist=(x-edge)*side;
        if(!tucked || ms>120 || down || speed>=300 || dist<0 || dist>14 || Math.Abs(y-column)>15*(drops.Length-1)+21)
            dwell=0;
        else dwell+=ms;
        return dwell>=200;
    }
    public void Fold(bool openLeft,bool openRight) {
        double x=drops.Average(d=>d.x);
        side=openLeft!=openRight?(openLeft?1:-1):(x-left<=right-x?1:-1);
        outside=openLeft || openRight;
        edge=outside?(side>0?left:right):(side>0?L-20:R+20);
        column=Limit(drops.Average(d=>d.y),T+47,B-60);
        int i=0;
        foreach(var d in drops.OrderBy(d=>d.y).ThenBy(d=>d.x)) {
            d.ty=column+30*(i++-(drops.Length-1)*.5);
            d.peek=0;
        }
        tucked=true; returning=fast=near=false; idle=dwell=0;
        ax=side>0?L+8-53*drops.Min(d=>d.cell.X):R-8-53*drops.Max(d=>d.cell.X);
        ay=column-53*drops.Average(d=>d.cell.Y);
        Fit(); Targets(); Wake(1);
    }
    double EdgeX(Drop d) {
        return edge+side*(d.wait?44:(outside?-1:13)+8*Math.Sin(Math.PI*d.peek/1.2));
    }
    void Targets() {
        foreach(var d in drops) d.tx=EdgeX(d);
    }
    public void Expand(bool key,double x,double y) {
        tucked=false; returning=true; fast=key; idle=dwell=0; stay=key?4000:2000;
        if(key) { ax=x-53*drops.Average(d=>d.cell.X); ay=y+60-53*drops.Average(d=>d.cell.Y); }
        Fit(); Wake(1);
    }
    public void FinishTravel() {
        returning=fast=false;
        hasCenter=false; Arrange();
    }
    public void Instant() {
        foreach(var d in drops) {
            d.x=d.tx; d.y=d.ty; d.vx=d.vy=0;
            d.fade=tucked && !d.wait?1:0;
            d.start=d.level=d.target; d.ease=1; Swim(d,true);
        }
        if(returning) {
            FinishTravel();
            if(!free) foreach(var d in drops) { d.x=d.tx; d.y=d.ty; }
        }
    }
    bool Rolling { get { return free && !Travel; } }
    public static double Limit(double x,double a,double b) { return Math.Max(a,Math.Min(b,x)); }
    public static double Len(double x,double y) { return Math.Sqrt(x*x+y*y); }
    public double X(Drop d) { return ax+53*d.cell.X; }
    public double Y(Drop d) { return ay+53*d.cell.Y; }
    public static bool Connected(IEnumerable<Point> cells) {
        var rest=cells.ToList();
        if(rest.Distinct().Count()!=rest.Count || rest.Count==0) return false;
        var seen=new List<Point>{rest[0]}; rest.RemoveAt(0);
        for(int i=0;i<seen.Count;i++) {
            Point a=seen[i];
            var next=rest.Where(b=>Math.Abs(a.X-b.X)<=1 && Math.Abs(a.Y-b.Y)<=1).ToArray();
            foreach(var b in next) { seen.Add(b); rest.Remove(b); }
        }
        return rest.Count==0;
    }
    public Dictionary<string,int[]> Cells() { return drops.ToDictionary(d=>d.id,d=>new[]{d.cell.X,d.cell.Y}); }
    public void Layout(bool column) {
        int i=0;
        foreach(var d in drops.OrderBy(d=>d.cell.X).ThenBy(d=>d.cell.Y)) d.cell=column?new Point(0,i++):new Point(i++,0);
        Arrange(); Wake(4);
    }
    public void Fit() {
        int ix=drops.Min(d=>d.cell.X),iy=drops.Min(d=>d.cell.Y);
        if(Math.Abs(ix)>4 || Math.Abs(iy)>4) {
            foreach(var d in drops) d.cell=new Point(d.cell.X-ix,d.cell.Y-iy);
            ax+=53*ix; ay+=53*iy;
        }
        ax=Limit(ax,L+8-53*drops.Min(d=>d.cell.X),R-8-53*drops.Max(d=>d.cell.X));
        ay=Limit(ay,T-53*drops.Min(d=>d.cell.Y),B-8-53*drops.Max(d=>d.cell.Y));
        Arrange();
        if(!free && !tucked) {
            double dx=Limit(0,L-drops.Min(d=>d.tx),R-drops.Max(d=>d.tx));
            double dy=Limit(0,T-drops.Min(d=>d.ty),B-drops.Max(d=>d.ty));
            if(dx!=0 || dy!=0) { ax+=dx; ay+=dy; Arrange(); }
        }
        Wake(2);
    }
    double savedX,savedY;
    Dictionary<string,int[]> saved;
    public void Begin(Drop d) {
        stay=10000; idle=0; saved=Cells(); savedX=ax; savedY=ay; held=d; block=d==null;
        if(d!=null) { hx=d.x; hy=d.y; }
    }
    public void Cancel() {
        ax=savedX; ay=savedY;
        foreach(var d in drops.Where(d=>saved.ContainsKey(d.id))) d.cell=new Point(saved[d.id][0],saved[d.id][1]);
        Release();
    }
    public void Move(double dx,double dy) {
        ax=savedX+dx; ay=savedY+dy; Arrange(); Wake(2);
    }
    public void Rescale(double f) {
        left*=f; right*=f; edge*=f; column*=f;
        ax*=f; ay*=f; savedX*=f; savedY*=f; hx*=f; hy*=f; centerX*=f; centerY*=f;
        foreach(var d in drops) { d.x*=f; d.y*=f; d.vx*=f; d.vy*=f; d.lag*=f; }
        Arrange(); Wake(2);
    }
    public void Mode(bool on) {
        foreach(var d in drops) d.glued=false;
        free=on; hasCenter=false; Arrange(); Wake(4);
    }
    public const double Top=2400;
    public void Speed(Drop d,double x,double y) {
        double f=Top/Math.Max(Top,Len(x,y)); d.vx=x*f; d.vy=y*f;
    }
    public void Sweep(double x,double y,double dx,double dy,double seconds) {
        foreach(var d in drops) {
            bool hit=Len(dx,dy)>400*seconds && Distance(d.x-x,d.y-y,dx,dy)<24;
            if(hit && !d.swept) { Speed(d,d.vx+.35*dx/seconds,d.vy+.35*dy/seconds); Wake(1); }
            d.swept=hit || d.swept && Len(d.x-x-dx,d.y-y-dy)<24;
        }
    }
    static double Distance(double x,double y,double dx,double dy) {
        double f=Clamp((x*dx+y*dy)/Math.Max(.000001,dx*dx+dy*dy));
        return Len(x-f*dx,y-f*dy);
    }
    public double time;
    readonly Random random=new Random(123);
    double Rand(double a,double b) { return a+(b-a)*random.NextDouble(); }
    double settle;

    public Drop held; // 正被拖着的那颗
    public double hx,hy,glow;
    public bool near; // 鼠标在上面，露出底下那块托盘
    public void Wake(double seconds) { settle=Math.Max(settle,seconds); }
    public void Drag(double x,double y) {
        hx=Limit(x,L,R); hy=Limit(y,T,B); Wake(1);
        if(free) return;
        var others=drops.Where(d=>d!=held).ToArray();
        var legal=new HashSet<Point>{held.cell};
        foreach(var d in others) for(int i=-1;i<=1;i++) for(int j=-1;j<=1;j++) {
            Point p=new Point(d.cell.X+i,d.cell.Y+j);
            if(p==d.cell || Connected(others.Select(e=>e.cell).Concat(new[]{p}))) legal.Add(p);
        }
        Point to=legal.OrderBy(p=>Len(x-ax-p.X*53,y-ay-p.Y*53)).First();
        var swap=others.FirstOrDefault(d=>d.cell==to);
        if(swap!=null) swap.cell=held.cell;
        held.cell=to;
        double a=Limit(x,ax+53*legal.Min(p=>p.X),ax+53*legal.Max(p=>p.X));
        double b=Limit(y,ay+53*legal.Min(p=>p.Y),ay+53*legal.Max(p=>p.Y));
        hx=a+14*Math.Tanh((x-a)/40); hy=b+14*Math.Tanh((y-b)/40);
        Arrange();
    }
    public void Release() {
        if(held!=null) {
            Speed(held,held.vx,held.vy);
            if(faces && Len(held.vx,held.vy)>90) held.face.Impact(held.vx,held.vy);
        }
        held=null; block=false; Arrange(); Wake(3.6);
    }
    public bool OnlyBubbles {
        get { return settle<=0 && drops.All(d=>d.bounce==0 && d.peek==0 && Len(d.x-d.tx,d.y-d.ty)<.1 && Len(d.vx,d.vy)<.15); }
    }
    public bool Moving {
        get {
            return settle>0 || returning || Math.Abs(lift-Lift)>.02 || block || held!=null || drops.Any(d=>animateFish && d.busy && !d.dry && !data.offline || faces && animateFish && !tucked && d.face.Moving || Live(d) && d.fish.moving || d.bounce>0 || d.peek>0 || d.bubbles.Count>0 ||
                Len(d.vx,d.vy)>.15 || ((!Rolling || d.joined && !d.glued) && Len(d.x-d.tx,d.y-d.ty)>.1));
        }
    }
    public void Apply(State s,bool snap) {
        bool redrawn=s.art!=null && Face.Wear(s.art);
        var old=drops;
        var ids=s.providers;
        s.links=s.links.Where(l=>ids.Contains(l.from) && ids.Contains(l.to)).ToArray();
        drops=ids.Distinct().Select(id=>old.FirstOrDefault(d=>d.id==id) ?? new Drop(id)).ToArray();
        if(held!=null && !drops.Contains(held)) held=null;
        bool linksChanged=data==null || !old.SequenceEqual(drops) ||
            !data.links.Select(l=>l.from+":"+l.to).OrderBy(a=>a).SequenceEqual(s.links.Select(l=>l.from+":"+l.to).OrderBy(a=>a));
        bool change=linksChanged || data.offline!=s.offline || redrawn;
        if(linksChanged) {
            var previous=old.Where(d=>d.joined).ToArray();
            if(previous.Length>0 && Rolling) {
                centerX=previous.Average(d=>d.x); centerY=previous.Average(d=>d.y);
            }
            hasCenter=false;
            foreach(var d in drops) d.glued=false;
        }
        data=s;
        foreach(var lost in old.Except(drops)) lost.Dispose();
        Choose();
        var used=new HashSet<Point>(drops.Intersect(old).Select(d=>d.cell));
        foreach(var d in drops.Except(old)) {
            Point p=Point.Empty;
            if(used.Count>0) {
                p=used.SelectMany(a=>new[]{new Point(a.X+1,a.Y),new Point(a.X,a.Y+1),new Point(a.X-1,a.Y),new Point(a.X,a.Y-1)})
                    .Where(a=>!used.Contains(a)).OrderBy(a=>Math.Abs(a.Y)).ThenBy(a=>a.X<0).ThenBy(a=>Math.Abs(a.X)).First();
            }
            used.Add(p); d.cell=p;
            d.x=free?Limit(X(d),L,R):X(d); d.y=free?Limit(Y(d),T,B):Y(d);
        }
        if(!Connected(drops.Select(d=>d.cell))) Layout(false);
        if(change) {
            if(!free && !Travel && held==null && !block && old.Length>0) Fit();
            else Arrange();
        }
        for(int i=0;i<drops.Length;i++) {
            Drop d=drops[i];
            var known=(s.agents??new Agent[0]).FirstOrDefault(a=>a.id==d.id);
            if(known!=null) { d.name=known.name; d.color=known.color; }
            d.hour=s.quotas.FirstOrDefault(q=>q.provider==d.id && q.usedPct.HasValue && q.pool.EndsWith("/300m"));
            d.week=s.quotas.FirstOrDefault(q=>q.provider==d.id && q.usedPct.HasValue && q.pool.EndsWith("/10080m"));
            var q1=d.hour??d.week;
            bool active=s.running.Any(r=>r.provider==d.id);
            bool waiting=s.pending.Any(r=>r.provider==d.id);
            bool blank=q1==null && !(s.meters!=null && s.meters.ContainsKey(d.id)); // 按量计费的本来就没有额度，不算没查到
            change|=d.unknown!=blank || d.busy!=active || d.wait!=waiting;
            d.unknown=blank;
            bool dry=!s.offline && (d.hour!=null && d.hour.Left==0 || d.week!=null && d.week.Left==0);
            if(d.fish!=null) {
                var f=d.fish;
                if(dry || active || waiting || d.joined || s.offline) f.swim=0;
                if(dry) f.done=0;
                else if(!s.offline && (d.dry || d.busy && !active)) {
                    f.done=d.dry?1.7:1.3; f.air=f.land=f.rest=0;
                }
            }
            if(!faces || active || dry || s.offline) d.face.done=0;
            else if(d.busy) d.face.done=2;
            change|=d.dry!=dry; d.dry=dry;
            double goal=dry?0:q1==null ? .6:q1.Left*.01;
            if(goal!=d.target) { change=true; d.start=d.level; d.target=goal; d.ease=0; }
            if(d.busy && !active && !s.offline) { d.Push(d.x,110); d.v2+=2.2; } // 做完，晃一下
            if(tucked && d.busy && !active && !s.offline) d.peek=1.2;
            d.busy=active;
            if(waiting && !d.wait) d.bounce=6;
            if(!waiting) d.bounce=0;
            d.wait=waiting;
            if(snap || !old.Contains(d)) {
                if(snap && !Travel && (!free || d.joined)) { d.x=d.tx; d.y=d.ty; }
                d.start=goal; d.level=goal; d.ease=1; d.talk=active?1:0;
                d.vx=d.vy=d.m2=d.m3=d.v2=d.v3=d.n2=d.w2=0;
                d.bubbles.Clear(); Array.Clear(d.h,0,24); Array.Clear(d.v,0,24);
                Swim(d,true);
                if(active && snap && !dry) {
                    bool mouth=showFish && d.fish!=null;
                    d.bubbles.Add(new Bubble{x=mouth?d.fish.MouthX:0,y=mouth?d.fish.MouthY:14,r=1.6,size=2});
                }
            }
        }
        if(tucked) {
            if(!old.SequenceEqual(drops)) {
                int i=0;
                foreach(var d in drops.OrderBy(d=>d.y).ThenBy(d=>d.x))
                    d.ty=column+30*(i++-(drops.Length-1)*.5);
            }
            Targets();
        }
        Faces(0);
        if(snap) settle=0; else if(change) Wake(3.6);
    }
    double centerX,centerY; bool hasCenter;
    public void Arrange() {
        if(Travel) {
            foreach(var d in drops) {
                d.glued=false;
                d.joined=data.links.Any(l=>l.from==d.id || l.to==d.id);
                if(!tucked) { d.tx=X(d); d.ty=Y(d); }
            }
            if(tucked) Targets();
            return;
        }
        var group=drops.Where(d=>data.links.Any(l=>l.from==d.id || l.to==d.id))
            .OrderBy(d=>free?d.x:X(d)).ThenBy(d=>free?d.y:Y(d)).ToList();
        bool fresh=group.Any(d=>!d.joined) || drops.Any(d=>d.joined && !group.Contains(d));
        foreach(var d in drops) {
            if(free && d.joined && !group.Contains(d)) {
                double f=60/Math.Max(.01,Len(d.x-centerX,d.y-centerY));
                Speed(d,(d.x-centerX)*f,(d.y-centerY)*f);
            }
            d.joined=group.Count>=2 && group.Contains(d);
            d.tx=X(d); d.ty=Y(d);
        }
        int n=group.Count;
        if(n<2) { hasCenter=false; return; }
        var hubs=group.Where(d=>n==3 && data.links.Select(l=>l.from==d.id?l.to:l.to==d.id?l.from:null)
            .Where(a=>a!=null).Distinct().Count()==2).ToArray();
        var hub=hubs.Length==1?hubs[0]:null;
        if(hub!=null) { group.Remove(hub); group.Insert(1,hub); }
        if(!free || fresh || !hasCenter) {
            hasCenter=true; centerX=group.Average(d=>free?d.x:X(d)); centerY=group.Average(d=>free?d.y:Y(d));
        }
        double angle=n==2?Math.Atan2(free?group[1].y-group[0].y:Y(group[1])-Y(group[0]),free?group[1].x-group[0].x:X(group[1])-X(group[0])):0;
        for(int i=0;i<n;i++) {
            var d=group[i];
            double a=(i-(n-1)*.5)*18.4,b=0;
            if(n==2) { a*=2; b=a*Math.Sin(angle); a*=Math.Cos(angle); }
            if(n==3) { a=(i-1)*(hub==null?18.4:28.52); b=(i==1?-1:1)*(hub==null?14.72:11.41); }
            if(n==4) { a=i<2?-18.4:18.4; b=i==1||i==2?-18.4:18.4; }
            d.tx=a; d.ty=b;
        }
        if(free) {
            if(held!=null && held.joined) { centerX=held.x-held.tx; centerY=held.y-held.ty; }
            centerX=Limit(centerX,L-group.Min(d=>d.tx),R-group.Max(d=>d.tx));
            centerY=Limit(centerY,T-group.Min(d=>d.ty),B-group.Max(d=>d.ty));
        }
        foreach(var d in group) { d.tx+=centerX; d.ty+=centerY; }
        if(!free) foreach(var d in drops.Except(group)) {
            double x=d.tx-centerX,y=d.ty-centerY,r=Len(x,y);
            if(r<.001) y=centerY+46>B?-1:1;
            else { x/=r; y/=r; }
            foreach(var e in group) {
                double a=e.tx-centerX,b=e.ty-centerY,h=a*y-b*x;
                if(Math.Abs(h)<46) r=Math.Max(r,a*x+b*y+Math.Sqrt(2116-h*h));
            }
            d.tx=centerX+x*r; d.ty=centerY+y*r;
        }
    }
    void Wall(Drop d) {
        if(d.x<L || d.x>R) {
            d.x=Limit(d.x,L,R);
            if(d.x==L?d.vx<0:d.vx>0) { d.v2-=Math.Min(2,Math.Abs(d.vx)/200); d.vx*=-.75; d.Push(d.x,-45); }
        }
        if(d.y<T || d.y>B) {
            d.y=Limit(d.y,T,B);
            if(d.y==T?d.vy<0:d.vy>0) { d.v2+=Math.Min(2,Math.Abs(d.vy)/200); d.vy*=-.75; d.Push(d.x,-45); }
        }
    }
    // 撞上的一瞬间：顺着撞的方向扁下去再弹回来，水晃起来，鱼也被晃到。x,y 从 e 指向 d。
    void Bump(Drop d,Drop e,double x,double y,double speed) {
        double hard=Math.Min(1,.3+speed/350),k=3.8*hard;
        foreach(var one in new[]{d,e}) {
            double side=one==d?1:-1;
            one.v2-=k*(x*x-y*y); one.w2-=k*2*x*y;
            one.Push(one.x-side*x*20,-95*hard);
            if(faces) one.face.Impact(x,y);
            if(one.fish==null) continue;
            one.fish.vx+=side*x*170*hard; one.fish.vy+=side*y*170*hard;
            one.fish.angle+=side*(x+y>=0?1:-1)*24*hard;
            if(hard>.6) one.fish.ouch=.45;
        }
        Wake(2.2);
    }
    void Collide(Drop d,Drop e) {
        if(d.joined && e.joined && !(d.glued && e.glued && !Linked(d,e))) return; // 都跟着同一颗的两颗，彼此只会撞开
        double x=d.x-e.x,y=d.y-e.y,r=Len(x,y);
        if(r>=40) return;
        if(r<.0001) { x=1; y=0; } else { x/=r; y/=r; }
        double a=d==held?0:1,b=e==held?0:1;
        // 路上挡住团心的第三颗需要从侧面绕开。
        if(!d.glued && !e.glued && d.joined!=e.joined && held==null) {
            var member=d.joined?d:e;
            var other=d.joined?e:d;
            double dx=member.tx-member.x,dy=member.ty-member.y,len=Len(dx,dy);
            if(len>40 && Math.Abs((other.x-member.x)*dy-(other.y-member.y)*dx)<12*len) {
                double side=dy>0 || dy==0 && dx>0?1:-1;
                Speed(other,other.vx-side*dy*90/len,other.vy+side*dx*90/len);
            }
        }
        // 软球：先压扁，越压越硬，慢慢把劲传过去；硬弹开会像台球。
        double hit=(d.vx-e.vx)*x+(d.vy-e.vy)*y,deep=40-r;
        bool pushed=a==0 || b==0;
        if(hit<-20 && r-hit*dt>=40) {
            Bump(d,e,x,y,-hit);
        }
        double soft=Math.Max(0,420*deep/(1-Math.Min(deep,10)/13)-(pushed?30:12)*hit)*dt/(a+b);
        if(deep>12) { // 压到底了，只能一起走
            double push=Math.Min(deep-12,20)/(a+b);
            d.x+=a*x*push; d.y+=a*y*push; e.x-=b*x*push; e.y-=b*y*push;
            soft=Math.Max(soft,-hit/(a+b));
        }
        // 被手推着的那颗，最多比手快一点点。
        if(pushed) soft=Math.Min(soft,Math.Max(0,Math.Min(80,700-Math.Abs(a==0?d.vx*x+d.vy*y:e.vx*x+e.vy*y))-hit));
        if(a>0) Speed(d,d.vx+x*soft,d.vy+y*soft);
        if(b>0) Speed(e,e.vx-x*soft,e.vy-y*soft);
    }
    const double dt=1.0/120;
    bool Linked(Drop a,Drop b) {
        return data.links.Any(l=>l.from==a.id && l.to==b.id || l.to==a.id && l.from==b.id);
    }
    // 只把相邻的连成一串，不要求两两贴紧，拉成什么形状就留在什么形状。
    List<Drop[]> bonds=new List<Drop[]>();
    bool Bonded(Drop a,Drop b) { return bonds.Any(p=>p[0]==a && p[1]==b || p[0]==b && p[1]==a); }
    void Bond() {
        var pairs=new List<Tuple<double,Drop[]>>();
        for(int i=0;i<drops.Length;i++) for(int j=0;j<i;j++) {
            Drop a=drops[i],b=drops[j];
            // 已经连着的占一点便宜，免得来回换。
            if(a.joined && b.joined && Linked(a,b)) pairs.Add(Tuple.Create(Len(a.x-b.x,a.y-b.y)-(Bonded(a,b)?8:0),new[]{a,b}));
        }
        var group=drops.ToDictionary(d=>d,d=>d);
        bonds=new List<Drop[]>();
        // 拖着一颗走时它只牵最近的一颗，其余的接在后面成一串，不会又挤回三角。
        var lead=pairs.Where(p=>p.Item2.Contains(held)).OrderBy(p=>p.Item1).FirstOrDefault();
        foreach(var p in pairs.OrderBy(p=>p.Item1+(p!=lead && p.Item2.Contains(held)?1000:0))) {
            Drop a=group[p.Item2[0]],b=group[p.Item2[1]];
            if(a==b) continue;
            bonds.Add(p.Item2);
            foreach(var d in drops) if(group[d]==b) group[d]=a;
        }
    }
    // 被拖着走时，后面的绕到前一颗的身后。
    void Trail() {
        if(held==null || !held.glued) return;
        var seen=new List<Drop>{held};
        for(int i=0;i<seen.Count;i++) {
            Drop a=seen[i];
            double speed=Len(a.vx,a.vy);
            var next=drops.Where(d=>!seen.Contains(d) && Bonded(a,d)).ToArray();
            seen.AddRange(next);
            if(speed<8) continue;
            // 离正后方差多少角度。两颗都跟着同一颗时左右分开，刚好不挤。
            Func<Drop,double> off=d=>Math.Atan2(a.vy*(a.x-d.x)-a.vx*(a.y-d.y),a.vx*(a.x-d.x)+a.vy*(a.y-d.y));
            next=next.OrderByDescending(off).ToArray();
            for(int n=0;n<next.Length;n++) {
                var b=next[n];
                double x=b.x-a.x,y=b.y-a.y,len=Math.Max(.001,Len(x,y)); x/=len; y/=len;
                double now=-off(b),want=(n-(next.Length-1)*.5)*1.2,gap=Math.IEEERemainder(now-want,2*Math.PI),turn=Math.Sin(gap);
                // 正好挡在前面时两边一样远，要先偏向一边。
                if(Math.Abs(gap)>Math.PI/2 && Math.Abs(turn)<.4) turn=gap<0?-.4:.4;
                double add=(speed*(Math.Sin(now)-3.2*turn)-(b.vy*x-b.vx*y))*Math.Min(1,speed/80)*25*dt;
                b.vx-=y*add; b.vy+=x*add;
            }
        }
    }
    void Springs(bool constrain) {
        for(int i=0;i<drops.Length;i++) for(int j=0;j<i;j++) {
            Drop a=drops[i],b=drops[j];
            if(!a.glued || !b.glued) continue;
            if(!Linked(a,b)) continue;
            bool link=Bonded(a,b);
            double x=b.x-a.x,y=b.y-a.y,r=Len(x,y);
            if(r<.00001) { x=1; y=0; } else { x/=r; y/=r; }
            double u=a==held?0:1,v=b==held?0:1;
            double dx=b.vx-a.vx,dy=b.vy-a.vy;
            if(constrain) {
                if(!link || r>=25 && r<=52) continue;
                double shift=(r-Limit(r,25,52))/(u+v);
                a.x+=x*shift*u; a.y+=y*shift*u;
                b.x-=x*shift*v; b.y-=y*shift*v;
                double loss=(dx*x+dy*y)/(u+v);
                if(loss*shift>0) {
                    a.vx+=x*loss*u; a.vy+=y*loss*u;
                    b.vx-=x*loss*v; b.vy-=y*loss*v;
                }
            } else if(link || r<36.5) {
                double force=400*(r-36.5);
                double fx=(force*x+14*dx)*dt,fy=(force*y+14*dy)*dt;
                a.vx+=fx*u; a.vy+=fy*u; b.vx-=fx*v; b.vy-=fy*v;
            }
        }
    }
    // 抱成一团又有人在忙时，整团慢慢晃、一胀一缩，不然看着像被定住了。没人忙就停，省电。
    public double drift;
    void Drift() {
        bool alive=animateFish && !Travel && !data.offline && drops.Any(d=>d.joined && d.busy && !d.dry);
        drift+=((alive?1:0)-drift)*dt*1.5;
        if(!alive && drift<.02) drift=0;
        if(drift==0 || !Rolling || held!=null) return;
        var group=drops.Where(d=>d.glued && d.joined).ToArray();
        if(group.Length<2) return;
        double mx=0,my=0;
        for(int pass=0;pass<2;pass++) for(int i=0;i<group.Length;i++) { // 先算平均，再减掉，整团才不会漂走
            double x=Math.Sin(time*.83+i*2.3)+.5*Math.Sin(time*1.37+i*4.1),y=Math.Cos(time*.71+i*2.9)+.5*Math.Sin(time*1.19+i*1.7);
            if(pass==0) { mx+=x/group.Length; my+=y/group.Length; }
            else { group[i].vx+=(x-mx)*55*drift*dt; group[i].vy+=(y-my)*55*drift*dt; }
        }
    }
    void RestGroup() {
        if(drift>0 || held!=null || drops.Any(d=>d.glued && Len(d.vx,d.vy)>=3)) return;
        var group=drops.Where(d=>d.glued).ToArray();
        if(group.Length==0) return;
        // 过早截断低速会把弹簧卡在受力位置。
        foreach(var a in group) foreach(var b in group)
            if(Bonded(a,b) && Math.Abs(Len(a.x-b.x,a.y-b.y)-36.5)>.02) return;
        foreach(var d in group) d.vx=d.vy=0;
    }
    void Attract() {
        var group=drops.Where(d=>d.joined).ToArray();
        if(group.Length<2) return;
        foreach(var a in group) foreach(var b in group)
            if(Bonded(a,b) && Len(a.x-b.x,a.y-b.y)>=50) {
                if(held!=null && held.joined) Arrange();
                return;
            }
        foreach(var d in group) d.glued=true;
    }
    public bool animateFish=true,showFish=true;
    public bool faces;
    public void Inside(string mode) {
        faces=mode=="face";
        ShowFish(mode=="fish");
        foreach(var d in drops) d.face.Reset();
        Faces(0);
    }
    public void Faces(double seconds) {
        if(!faces) return;
        foreach(var d in drops) {
            Drop peer=null;
            // 多人协作时优先看正在说话的邻居。
            if(data.links.Length>0) {
                foreach(var other in drops) {
                    if(other==d || !Linked(d,other)) continue;
                    peer=other;
                    if(other.busy) break;
                }
            }
            d.face.Update(d,data.offline,held==d || block,peer,animateFish && !tucked,seconds);
        }
    }
    public void ShowFish(bool on) {
        showFish=on;
        if(on) foreach(var d in drops) Swim(d,true);
    }
    public Dictionary<string,string> choices=new Dictionary<string,string>();
    public void Choose() {
        foreach(var d in drops) {
            string name=Fish.Choice(d.id,choices);
            if(name==null) { if(d.fish!=null) d.fish.Dispose(); d.fish=null; }
            else if(d.fish==null) d.fish=new Fish(d.id);
            if(d.fish!=null) d.fish.Select(name);
        }
    }
    bool Live(Drop d) { return showFish && d.fish!=null && !data.offline && animateFish && !tucked; }
    double idleDelay=11,dryDelay;
    public bool Alarm(double seconds) {
        bool wake=false;
        if(faces) {
            foreach(var d in drops) wake|=d.face.Alarm(seconds,animateFish && !tucked);
            return wake;
        }
        // 同一轮一起醒，避免三只鱼轮番把动画计时器撑满。
        idleDelay-=seconds;
        bool round=idleDelay<=0;
        if(round) idleDelay=Rand(10.5,13.5);
        dryDelay-=seconds;
        bool jump=dryDelay<=0;
        foreach(var d in drops) {
            var f=d.fish;
            if(!Live(d) || f.moving) continue;
            if(d.dry) {
                if(!jump || !f.stranded || f.groups<4) continue;
                if(dryDelay<=0) dryDelay=Rand(24,29);
                f.StartJump();
            } else {
                if(!round || d.busy || d.wait || d.joined) continue;
                f.swim=3; f.moving=true;
            }
            wake=true;
        }
        return wake;
    }
    public bool Touch(Drop d) {
        if(d==null || !d.dry || !Live(d) || !d.fish.stranded) return false;
        d.fish.StartJump(); return true;
    }
    static double Smooth(double u) { return u*u*(3-2*u); }
    static double Spring(double x,ref double v,double goal) {
        v+=((goal-x)*100-18*v)*dt;
        return x+v*dt;
    }
    void Swim(Drop d,bool snap) {
        Fish f=d.fish;
        if(f==null || !showFish) return;
        bool bottom=d.dry && d.level<.08;
        if(!snap && animateFish && (data.offline || tucked && f.stranded==bottom)) {
            f.moving=false; return;
        }
        bool still=!animateFish || data.offline || tucked;
        if(still) f.done=f.swim=f.air=f.land=f.rest=0;
        if(f.done==0) f.spin+=(360*Math.Round(f.spin/360)-f.spin)*dt*10;
        if(!d.dry) f.stranded=false;
        if(bottom && !f.stranded) {
            f.stranded=true; f.groups=0; f.StartJump();
        }
        if(still) { f.jumps=0; f.groups=4; }
        f.ouch=still?0:Math.Max(0,f.ouch-dt);
        double gx=0,gy=Math.Min(9,Math.Max(0,16.8-33.6*d.level+6)),tilt=0,dir=f.face<0?-1:1;
        double beat=0,flap=5,fold=1,shine=1,blink=1,breath=0,bend=0,squash=0;
        bool active=false;
        if(f.done>0) {
            active=true;
            f.done=Math.Max(0,f.done-dt);
            double u=Limit(1-f.done/1.3,0,1);
            f.spin=-360*Smooth(u); gy-=Math.Sin(u*Math.PI)*6; beat=13;
            if(f.name=="半月" && u<.32) flap=26*Math.Sin(u*Math.PI*12.5);
            if(f.name=="提灯小鱼") shine=.55+.45*Math.Cos(u*6.28);
            if(f.done==0) {
                f.spin=0;
                d.bubbles.Add(new Bubble{x=f.MouthX,y=f.MouthY,r=.4,size=3.6,w=6});
            }
        } else if(f.stranded) {
            gy=9; tilt=20;
            f.land=Math.Max(0,f.land-dt);
            if(f.air<=0 && f.jumps>0 && f.land==0 && !still) {
                f.duration=Rand(.32,.43); f.height=Rand(7,13); f.twist=Rand(25,40)*(random.Next(2)==0?1:-1);
                f.drift=Rand(-3,3); f.air=f.duration; f.sweat=random.Next(1,3);
            }
            if(f.air>0) {
                f.air=Math.Max(0,f.air-dt);
                double u=1-f.air/f.duration,h=4*u*(1-u);
                gx=f.drift*h; gy-=f.height*h; tilt+=f.twist*h; bend=18*h;
                if(f.air==0) {
                    d.Push(d.x+f.x,75); f.land=.25;
                    if(--f.jumps==0) {
                        f.groups++; f.rest=f.groups<4?Rand(3,5):1.6;
                        if(f.groups==4 && dryDelay<=0) dryDelay=Rand(23,26);
                    }
                }
            } else if(f.land>0) squash=Math.Sin(Math.PI*f.land/.25);
            else if(f.rest>0 && !still) {
                f.rest=Math.Max(0,f.rest-dt);
                breath=.04*Math.Sin(f.rest*6);
                if(f.rest<.55 && f.rest>0) beat=14;
                if(f.rest==0 && f.groups<4) f.jumps=random.Next(3,6);
            }
            active=!still && (f.air>0 || f.land>0 || f.jumps>0 || f.rest>0);
        } else if(d.dry) { gy=Limit(16.8-33.6*d.level+5,0,9); active=true; }
        else if(d.wait) {
            gx=0; gy=Limit(16.8-33.6*d.level+7,-9,9); tilt=-16;
            if(f.name=="折页") fold=.6;
            if(d.bounce>0) beat=2.6;
        } else if(d.joined) {
            double dx=0,dy=0;
            foreach(var e in drops) if(e!=d && Linked(d,e)) { dx+=e.x-d.x; dy+=e.y-d.y; }
            if(Math.Abs(dx)>1) dir=Math.Sign(dx);
            double len=Math.Max(.01,Len(dx,dy));
            gx=4*dx/len; gy=6*dy/len; tilt=Limit(Math.Atan2(dy,Math.Abs(dx))*180/Math.PI,-50,50);
            if(d.busy || drops.Any(e=>e.joined && e.busy && !e.dry)) beat=8;
        } else if(d.busy) {
            beat=3.4; gx=-2+2*Math.Sin(f.phase*.15); tilt=-9+3*Math.Sin(f.phase*.38);
            if(f.name=="折页") flap=18;
            if(f.name=="提灯小鱼") shine=.65+.35*Math.Sin(f.phase*.8);
        } else if(f.swim>0) {
            f.swim=Math.Max(0,f.swim-dt);
            double u=1-f.swim/3;
            active=true; beat=5;
            if(f.name=="半月") {
                tilt=(-82+12*Math.Sin(u*12))*Math.Pow(Math.Sin(u*Math.PI),.4);
                gx=3*Math.Sin(u*12)*Math.Sin(u*Math.PI);
            } else {
                if(u<.55) dir=f.goal;
                gx=f.goal*5*Smooth(Math.Min(1,u/.7));
                if(u>=.55) dir=-f.goal;
            }
            blink=1-.88*Math.Max(0,1-Math.Abs(u-.48)*40);
            if(f.swim==0) { f.home=gx; f.goal=-f.goal; }
        } else gx=f.home;
        if(still) beat=0;
        if(!still && !f.stranded) {
            double inertia=Math.Max(65,Len(d.vx,d.vy)/6);
            gx-=d.vx/inertia; gy-=d.vy/inertia;
            tilt+=Limit(d.vy*dir*.04,-18,18);
        }
        double length=Math.Max(1,Len(gx,gy)/9);
        gx/=length; gy/=length;
        if(snap || still) {
            f.x=gx; f.y=gy; f.vx=f.vy=0; f.face=dir; f.angle=tilt*dir;
            f.tail=f.fin=f.spin=0; f.fold=fold; f.blink=f.shine=1;
        } else {
            f.x=Spring(f.x,ref f.vx,gx); f.y=Spring(f.y,ref f.vy,gy);
            double k=Math.Max(1,Len(f.x,f.y)/9);
            f.x/=k; f.y/=k;
            f.face+=(dir-f.face)*dt*8; f.angle+=(tilt*f.face-f.angle)*dt*10;
            f.phase+=dt*beat;
            f.tail+=((beat>0?Math.Sin(f.phase):0)-f.tail)*dt*25;
            bool clap=f.name=="半月" && f.done>.884 && f.done<=1.3;
            f.fin+=((beat>0?(clap?flap:flap*Math.Sin(f.phase*.6+1)):0)-f.fin)*dt*24;
            f.fold+=(fold-f.fold)*dt*12; f.shine+=(shine-f.shine)*dt*15; f.blink=blink;
        }
        f.breath=breath; f.squash=squash;
        f.bend+=(bend-f.bend)*dt*35;
        double rad=(f.angle+f.spin)*Math.PI/180,lenM=10.5*f.face*Limit(.8+d.level*.625,.8,1);
        f.MouthX=f.x+lenM*Math.Cos(rad); f.MouthY=f.y+lenM*Math.Sin(rad);
        f.moving=!still && (active || f.ouch>0 || beat>0 || Len(f.x-gx,f.y-gy)>.035 || Len(f.vx,f.vy)>.12 ||
            Math.Abs(f.angle-tilt*dir)>.2 || Math.Abs(f.face-dir)>.01 || Math.Abs(f.tail)>.02 || Math.Abs(f.fin)>.15);
    }
    public void Step() {
        if(Rolling && data.links.Length>0) {
            Bond();
            if(!drops.Any(d=>d.glued)) Attract();
            Springs(false); Trail();
        }
        Drift();
        Faces(dt);
        lift+=(Lift-lift)*Math.Min(1,dt*10);
        time+=dt; settle-=dt; glow+=((!free && (near || block || held!=null)?1:0)-glow)*dt*10;
        for(int i=0;i<drops.Length;i++) {
            Drop d=drops[i];
            d.bounce=Math.Max(0,d.bounce-dt);
            d.peek=Math.Max(0,d.peek-dt);
            d.fade=Limit(d.fade+dt/.35*(tucked && !d.wait?1:-1),0,1);
            if(tucked) d.tx=EdgeX(d);
            bool join=d.joined && !Travel;
            double k=join?30:40,c=join?8.2:9;
            double gx=d.tx,gy=d.ty;
            if(join && !free && !block && drift>0) {
                double turn=(.24*Math.Sin(time*.55)+.08*Math.Sin(time*1.27))*drift,swell=1+.08*Math.Sin(time*1.1+i*2.1)*drift;
                double x=(gx-centerX)*swell,y=(gy-centerY)*swell;
                gx=centerX+x*Math.Cos(turn)-y*Math.Sin(turn)+1.3*Math.Sin(time*.83+i*1.9)*drift;
                gy=centerY+x*Math.Sin(turn)+y*Math.Cos(turn)+1.3*Math.Cos(time*.71+i*2.7)*drift;
            }
            if(d==held) { // 紧跟手指，跑得快时顺着方向拉长一点
                gx=hx; gy=hy; k=520; c=38;
                d.v2+=Math.Max(-1,Math.Min(1,(Math.Abs(d.vx)-Math.Abs(d.vy))/500))*20*dt;
            } else if(block) { k=520; c=38; }
            else if(held!=null) { k=join?55:120; c=join?8.5:17; } // 抱着的跟得软一点，让位时带点晃
            double range=Len(gx-d.x,gy-d.y);
            if(Rolling && (!d.joined || d.glued) && d!=held) {
                // 像台球：快的时候滑得远，慢下来就干脆停住。
                double v=Len(d.vx,d.vy),f=!d.glued && v<3?0:Math.Exp(-.5*dt)*(v>30?1-90*dt/v:Math.Exp(-2.5*dt));
                d.vx*=f; d.vy*=f;
            } else if(range>70 && d!=held && !block) {
                double f=fast?Math.Min(1400/range,5):Math.Min(520/range,3.2);
                d.vx+=((gx-d.x)*f-d.vx)*5*dt;
                d.vy+=((gy-d.y)*f-d.vy)*5*dt;
            } else {
                d.vx+=((gx-d.x)*k-d.vx*c)*dt;
                d.vy+=((gy-d.y)*k-d.vy*c)*dt;
            }
            if(d!=held) {
                if(!fast) Speed(d,d.vx,d.vy);
                else {
                    double f=1400/Math.Max(1400,Len(d.vx,d.vy));
                    d.vx*=f; d.vy*=f;
                }
            }
            d.x+=d.vx*dt; d.y+=d.vy*dt;
            d.stir+=((d.busy?1:0)-d.stir)*dt*2;
            d.talk+=((d.busy?1:0)-d.talk)*dt*3;
            d.ease=Math.Min(1,d.ease+dt/.8);
            d.level=d.start+(d.target-d.start)*d.ease*d.ease*(3-2*d.ease);
            d.v2+=(-190*d.m2-2.7*d.v2)*dt; d.m2+=d.v2*dt;
            d.v3+=(-420*d.m3-4.6*d.v3)*dt; d.m3+=d.v3*dt;
            d.w2+=(-190*d.n2-2.7*d.w2)*dt; d.n2+=d.w2*dt;
            if(Math.Abs(d.n2)>.24) { d.n2=Limit(d.n2,-.24,.24); d.w2=0; }
            // 连着碰会一直累加，不封顶就会撑成好几瓣。
            if(Math.Abs(d.m2)>.24) { d.m2=Limit(d.m2,-.24,.24); d.v2=0; }
            if(Math.Abs(d.m3)>.06) { d.m3=Limit(d.m3,-.06,.06); d.v3=0; }
            d.lag+=(d.vx-d.lag)*4*dt;
            double force=Math.Sin(time*2.1+i*1.7)*(4+15*d.stir)-Limit(d.vx-d.lag,-250,250)*1.2;
            double sum=0;
            for(int j=0;j<24;j++) {
                double l=d.h[j==0?1:j-1],r=d.h[j==23?22:j+1];
                d.v[j]+=((l+r-2*d.h[j])*800-d.h[j]*26-d.v[j]*2.6+(j/23.0-.5)*force)*dt;
            }
            for(int j=0;j<24;j++) sum+=d.h[j]+=d.v[j]*dt;
            for(int j=0;j<24;j++) d.h[j]-=sum/24;
            Swim(d,false);
            Bubbles(d);
            for(int j=0;j<i;j++) {
                var e=drops[j];
                double dx=d.x-e.x,dy=d.y-e.y;
                // 只在碰上的一瞬间给弹力，否则会越抖越大。
                double dist=Math.Sqrt(dx*dx+dy*dy);
                double close=dist>0?-(dx*(d.vx-e.vx)+dy*(d.vy-e.vy))/dist:0;
                if(!Travel && !free && dist>0 && dist<40 && close>20 && dist+close*dt>=40 && !(d.joined && e.joined)) {
                    Bump(d,e,dx/dist,dy/dist,close);
                    double shove=Math.Min(130,close*.35);
                    if(d!=held) { d.vx+=dx/dist*shove; d.vy+=dy/dist*shove; }
                    if(e!=held) { e.vx-=dx/dist*shove; e.vy-=dy/dist*shove; }
                }
            }
        }
        if(returning && drops.All(d=>Len(d.x-d.tx,d.y-d.ty)<8 && d.fade==0 && d.x>=L && d.x<=R && d.y>=T && d.y<=B)) {
            foreach(var d in drops) d.vx=d.vy=0;
            FinishTravel();
        } else if(Rolling) {
            for(int i=0;i<drops.Length;i++) for(int j=0;j<i;j++) Collide(drops[i],drops[j]);
            if(drops.Any(d=>d.glued)) {
                for(int n=0;n<5;n++) {
                    Springs(true);
                    foreach(var d in drops) Wall(d);
                }
                foreach(var d in drops) if(d!=held) Speed(d,d.vx,d.vy);
                RestGroup();
            } else foreach(var d in drops) Wall(d);
        }
    }
    void Bubbles(Drop d) {
        d.next-=dt;
        if(animateFish && d.busy && !d.dry && !data.offline && d.stir>.3 && d.next<=0) {
            double x=Rand(-8.5,8.5),y=Math.Sqrt(400-x*x)-2;
            int n=random.NextDouble()<.3?3:1;
            bool mouth=showFish && d.fish!=null;
            if(mouth) { x=d.fish.MouthX; y=d.fish.MouthY; }
            for(int j=0;j<n && (!mouth || y>d.Surface(d.x+x)-d.y);j++) d.bubbles.Add(new Bubble{x=mouth?x:x+Rand(-2,2),y=mouth?y:y+j*3,r=.2,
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
    public double ox,oy;
    public IEnumerable<Drop[]> Boards() {
        if(!free && !Travel) { yield return drops; yield break; }
        var rest=drops.ToList();
        while(rest.Count>0) {
            var part=new List<Drop>{rest[0]}; rest.RemoveAt(0);
            for(int i=0;i<part.Count;i++) {
                var a=part[i];
                if(a.joined) foreach(var b in rest.Where(d=>d.joined && Len(d.x-a.x,d.y-a.y)<62).ToArray()) {
                    part.Add(b); rest.Remove(b);
                }
            }
            yield return part.ToArray();
        }
    }
    public void Resize(double scale) { Scale=scale; }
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
    // 留一点透明度才能从空隙起拖。
    string trayKey;
    byte[] tray;
    int trayLeft,trayTop,trayWidth;
    void Tray() {
        string key=Scale+"|"+String.Join("|",drops.Select(d=>d.cell.ToString()));
        if(key!=trayKey) {
            trayKey=key;
            trayLeft=drops.Min(d=>d.cell.X); trayTop=drops.Min(d=>d.cell.Y);
            trayWidth=(int)Math.Ceiling((53*(drops.Max(d=>d.cell.X)-trayLeft)+56)*Scale);
            int height=(int)Math.Ceiling((53*(drops.Max(d=>d.cell.Y)-trayTop)+56)*Scale);
            tray=new byte[trayWidth*height];
            for(int n=0;n<drops.Length;n++) for(int m=n;m<drops.Length;m++) {
                Point d=drops[n].cell,e=drops[m].cell;
                int dx=e.X-d.X,dy=e.Y-d.Y;
                if(Math.Abs(dx)>1 || Math.Abs(dy)>1) continue;
                double x=28+53*(d.X-trayLeft),y=28+53*(d.Y-trayTop);
                for(int j=0;j<height;j++) for(int i=0;i<trayWidth;i++) {
                    double r=Distance(i/Scale-x,j/Scale-y,53*dx,53*dy);
                    int k=j*trayWidth+i;
                    tray[k]=Math.Max(tray[k],r<12?(byte)255:(byte)(250*Clamp((27-r)*Scale+.5)));
                }
            }
        }
        int left=(int)Math.Round((ax+53*trayLeft-28-ox)*Scale);
        int top=(int)Math.Round((ay+53*trayTop-28-oy)*Scale);
        for(int i=0;i<tray.Length;i++) {
            double show=glow*Math.Min(1,tray[i]/250.0);
            int k=(top+i/trayWidth)*W+left+i%trayWidth;
            if(show>.01) pixels[k]=Pack(140,140,140,.22*show);
            else if(tray[i]==255) pixels[k]=1<<24;
        }
    }
    public Point Bead(Drop d) {
        return new Point((int)Math.Round((d.x-ox)*Scale),(int)Math.Round((d.y-oy-27+1.4*Math.Sin(Math.Min(6,6-d.bounce)*Math.PI/1.5))*Scale));
    }
    public byte boardAlpha;
    public bool transparent;
    public Point Draw(Drop[] part) {
        double original=Scale;
        double fade=part.Min(d=>d.fade);
        double factor=1-.35*fade*fade*(3-2*fade);
        // 合并画板共用一个透明度，忙闲差值留给各滴的颜色权重。
        double boardOpacity=1-part.Min(d=>d.fade*(d.busy?.25:.55));
        boardAlpha=(byte)Math.Round(255*boardOpacity);
        foreach(var d in part) d.alphaFactor=(1-d.fade*(d.busy?.25:.55))/boardOpacity;
        transparent=tucked && !part.Any(d=>d.wait);
        Scale*=factor;
        double a=part.Min(d=>d.x),b=part.Min(d=>d.y),c=part.Max(d=>d.x),f=part.Max(d=>d.y);
        if(!free && !Travel) {
            a=Math.Min(a,drops.Min(d=>X(d))); b=Math.Min(b,drops.Min(d=>Y(d)));
            c=Math.Max(c,drops.Max(d=>X(d))); f=Math.Max(f,drops.Max(d=>Y(d)));
        }
        ox=Math.Floor((a-34)*Scale)/Scale;
        oy=Math.Floor((b-34)*Scale)/Scale;
        Point pos=new Point((int)Math.Round(ox*Scale),(int)Math.Round(oy*Scale));
        W=(int)Math.Ceiling((c-a+68)*Scale); H=(int)Math.Ceiling((f-b+68)*Scale);
        if(pixels==null || pixels.Length!=W*H) pixels=new int[W*H]; else Array.Clear(pixels,0,pixels.Length);
        if(!free && !Travel) Tray();
        if(faces) foreach(var d in part) d.face.Draw(d,Scale,ox,oy);
        if(showFish) foreach(var d in part) if(d.fish!=null) d.fish.Draw(d,Scale,ox,oy,data.offline);
        foreach(var d in part) if(!d.joined && d!=held) { Paint(new[]{d}); Wear(d); }
        Paint(part.Where(d=>d.joined).ToArray());
        foreach(var d in part) if(d.joined) Wear(d);
        if(part.Contains(held) && !held.joined) { Paint(new[]{held}); Wear(held); }
        foreach(var d in part) if(d.wait) {
            Point p=Bead(d);
            for(int y=Math.Max(0,p.Y-(int)(4*Scale));y<=Math.Min(H-1,p.Y+4*Scale);y++)
            for(int x=Math.Max(0,p.X-(int)(4*Scale));x<=Math.Min(W-1,p.X+4*Scale);x++) {
                double opacity=Clamp(3.2*Scale+.5-Math.Sqrt((x-p.X)*(x-p.X)+(y-p.Y)*(y-p.Y)));
                if(opacity>0) Over(y*W+x,Pack(242,193,78,opacity));
            }
        }
        foreach(var d in part) {
            double show=names?1-d.fade*2.5:0;
            d.plate.shown=show>.02;
            if(!d.plate.shown) continue;
            d.plate.Place(d,this,Scale);
            d.plate.Draw(pixels,W,H,Scale,ox,oy,show*(.84+.16*lift));
        }
        pos.Offset((int)Math.Round((a+c)*.5*(original-Scale)),(int)Math.Round((b+f)*.5*(original-Scale)));
        Scale=original;
        return pos;
    }
    // 表情比球大一点，盖在玻璃上面才看得清。
    void Wear(Drop d) {
        if(!faces) return;
        var f=d.face;
        double alpha=Math.Min(1,d.alphaFactor);
        for(int j=Math.Max(0,f.top);j<Math.Min(H,f.top+f.size);j++)
        for(int k=Math.Max(0,f.left);k<Math.Min(W,f.left+f.size);k++) {
            int c=f.pixels[(j-f.top)*f.size+k-f.left];
            if(c==0) continue;
            double a=(uint)c>>24;
            Over(j*W+k,Pack(((c>>16)&255)*255/a,((c>>8)&255)*255/a,(c&255)*255/a,a/255*alpha));
        }
    }
    void Paint(Drop[] group) {
        if(group.Length==0) return;
        double z=Scale;
        int left=Math.Max(0,(int)((group.Min(d=>d.x)-ox-29)*z)),right=Math.Min(W,(int)((group.Max(d=>d.x)-ox+29)*z+1));
        int top=Math.Max(0,(int)((group.Min(d=>d.y)-oy-29)*z)),bottom=Math.Min(H,(int)((group.Max(d=>d.y)-oy+29)*z+1));
        bool apart=group.Any(d=>group.Any(e=>d!=e && !Linked(d,e)));
        var link=new bool[group.Length,group.Length];
        for(int n=0;n<group.Length;n++) for(int m=0;m<group.Length;m++) link[n,m]=Linked(group[n],group[m]);
        var edges=new double[group.Length];
        var press=group.Select(d=>!Travel?drops.Where(e=>e!=d && !(d.joined && e.joined && Linked(d,e)))
            .Select(e=>{ double r=Len(e.x-d.x,e.y-d.y); return new[]{(e.x-d.x)/Math.Max(.01,r),(e.y-d.y)/Math.Max(.01,r),Math.Min(8,(40-r)*.5)*Clamp((r-12)/14)}; })
            .Where(q=>q[2]>0).ToArray():new double[0][]).ToArray();
        // 每列只插值一次。距离权重在整块玻璃里连续，接缝两侧用同一条水面。
        for(int k=left;k<right;k++) {
            double x=ox+(k+.5)/z;
            foreach(var d in group) {
                d.front=d.Surface(x);
                d.back=d.y+16.8-33.6*d.level+(d.Surface(2*d.x-x)-d.y-16.8+33.6*d.level)*.7-1.85;
                d.dx=x-d.x;
            }
            for(int j=top;j<bottom;j++) {
                double y=oy+(j+.5)/z,dist=1000,total=0,front=0,back=0,r=0,g=0,b=0,light=0,alpha=0;
                for(int n=0;n<group.Length;n++) {
                    var d=group[n];
                    double dx=d.dx,dy=y-d.y;
                    double len=Math.Sqrt(dx*dx+dy*dy),u=dx/(len+.000001);
                    edges[n]=len-20-(len>14?20*(d.m2*(2*u*u-1)+d.n2*2*u*dy/(len+.000001)+d.m3*u*(4*u*u-3)):0);
                    foreach(var q in press[n]) {
                        double flat=dx*q[0]+dy*q[1]-20+q[2],round=edges[n]-q[2]*.22,f=4-Math.Abs(flat-round);
                        edges[n]=Math.Max(flat,round)+(f>0?f*f/16:0);
                    }
                    double h=6-Math.Abs(edges[n]-dist);
                    if(!apart) dist=Math.Min(dist,edges[n])-(h>0?h*h/24:0);
                }
                if(apart) for(int n=0;n<group.Length;n++) {
                    dist=Math.Min(dist,edges[n]);
                    for(int m=0;m<n;m++) if(link[n,m]) {
                        double h=6-Math.Abs(edges[n]-edges[m]);
                        dist=Math.Min(dist,Math.Min(edges[n],edges[m])-(h>0?h*h/24:0));
                    }
                }
                if(dist*z>=.5) continue;
                for(int n=0;n<group.Length;n++) {
                    var d=group[n];
                    double dx=d.dx,dy=y-d.y,q=dx*dx+dy*dy;
                    double w=1;
                    if(group.Length>1) {
                        double fall=1+q*.0028;
                        w=(1+2.4*d.talk)/(fall*fall*fall);
                        // 没有直接合作的颜色不能串到对方身上。
                        if(apart) for(int m=0;m<group.Length;m++) if(m!=n && !link[n,m]) w*=Clamp((edges[m]-edges[n]+8)/16);
                    }
                    total+=w;
                    front+=d.front*w; back+=d.back*w;
                    int c=data.offline?0x919191:d.color;
                    r+=w*(c>>16); g+=w*((c>>8)&255); b+=w*(c&255);
                    alpha+=w*d.alphaFactor*(d.unknown && !faces ? .79:1);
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
                double tint=(faces?.8+.2*water+.08*rear:.29+.71*water+.4*rear)/total; // 放表情时整颗都亮，和网页里一样，深色的线才看得清
                r*=tint; g*=tint; b*=tint;
                if(showFish) foreach(var d in group) {
                    InkLayer f=d.fish;
                    if(f==null || (uint)(k-f.left)>=(uint)f.size || (uint)(j-f.top)>=(uint)f.size) continue;
                    int col=f.pixels[(j-f.top)*f.size+k-f.left];
                    if(col==0) continue;
                    double mix=1-.12*water,keep=1-((uint)col>>24)*mix/255;
                    r=r*keep+((col>>16)&255)*mix;
                    g=g*keep+((col>>8)&255)*mix;
                    b=b*keep+(col&255)*mix;
                }
                double white=255*light;
                Over(j*W+k,Pack(r*(1-light)+white,g*(1-light)+white,b*(1-light)+white,aa*(faces?1:.82+.18*water)*alpha/total));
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
    public volatile bool paused,closing;
    Process child;
    public void Stop() {
        closing=true; wake.Set();
        lock(this) if(child!=null) try { child.StandardInput.Close(); } catch(IOException) {} catch(InvalidOperationException) {}
    }
    public Feed(string address) { url=address; }
    public volatile string want;
    readonly Queue<Tuple<object,Action<Reply>>> queue=new Queue<Tuple<object,Action<Reply>>>();
    readonly AutoResetEvent wake=new AutoResetEvent(false);
    public void Ask(object command,Action<Reply> callback) {
        lock(queue) queue.Enqueue(Tuple.Create(command,callback));
        wake.Set();
    }
    public void Refresh() { wake.Set(); }
    // 每秒向助手要一次；动作和查询共用一条管道，这边一退出它也跟着退。
    public void Listen(Action<State> send) {
        string script=Path.Combine(Overlay.root,"server","overlay.mjs"),own=Path.Combine(Overlay.root,"runtime","node.exe"),previous=null;
        while(!closing) {
            try {
                var info=new ProcessStartInfo(File.Exists(own)?own:"node","--no-warnings \""+script+"\" "+url){UseShellExecute=false,CreateNoWindow=true,
                    RedirectStandardInput=true,RedirectStandardOutput=true,StandardOutputEncoding=System.Text.Encoding.UTF8};
                using(var node=Process.Start(info)) {
                    try {
                        lock(this) child=node;
                        var js=new JavaScriptSerializer();
                        var writer=new StreamWriter(node.StandardInput.BaseStream,new System.Text.UTF8Encoding(false));
                        while(!closing) {
                            Tuple<object,Action<Reply>> job=null;
                            lock(queue) if(queue.Count!=0) job=queue.Dequeue();
                            if(job!=null || !paused) {
                                Reply reply=new Reply{message=L.T("未收到确认，请查看 GluB")};
                                try {
                                    string key=want;
                                    writer.WriteLine(job!=null?js.Serialize(job.Item1):key==null?"":js.Serialize(new {want=key}));
                                    writer.Flush();
                                    var line=node.StandardOutput.ReadLineAsync();
                                    if(!line.Wait(job==null?10000:18000) || line.Result==null) break;
                                    string json=line.Result;
                                    if(job!=null) reply=js.Deserialize<Reply>(json)??reply;
                                    else {
                                        if(json!=previous || key!=null) send(js.Deserialize<State>(json));
                                        previous=json;
                                    }
                                } finally {
                                    if(job!=null) job.Item2(reply);
                                }
                            }
                            if(job==null) wake.WaitOne(1000);
                        }
                    } finally { lock(this) child=null; try { node.Kill(); } catch(InvalidOperationException) {} catch(System.ComponentModel.Win32Exception) {} }
                }
            } catch(AggregateException) {} catch(IOException) {} catch(System.ComponentModel.Win32Exception) {} catch(ArgumentException) {} catch(InvalidOperationException) {}
            previous=null;
            while(true) { // 助手没起来，等着的都回一声，不然卡片一直停在「发送中」
                Tuple<object,Action<Reply>> job;
                lock(queue) { if(queue.Count==0) break; job=queue.Dequeue(); }
                job.Item2(new Reply{message=L.T("未收到确认，请查看 GluB")});
            }
            try { send(new State{offline=true,providers=null}); } catch(InvalidOperationException) { return; } // 窗口已经关了
            wake.WaitOne(5000);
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
    [DllImport("user32.dll")] public static extern bool SystemParametersInfo(int action,int param,out bool value,int flags);
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr handle,out Box box);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr handle,System.Text.StringBuilder name,int count);
    [DllImport("user32.dll")] public static extern short GetAsyncKeyState(int key);
    [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(Point p);
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr handle);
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

// 右键菜单的样子，跟总管的深色卡片一致。
class MenuSkin : ToolStripRenderer {
    static readonly Color Back=Color.FromArgb(38,38,36),Edge=Color.FromArgb(62,61,58),Lit=Color.FromArgb(56,55,52),
        Text=Color.FromArgb(236,235,230),Dim=Color.FromArgb(122,120,113),Mark=Color.FromArgb(224,139,107);
    [DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(IntPtr h,int key,ref int value,int size);
    static readonly Font face=new Font("Microsoft YaHei UI",9.5f);
    public static void Wear(ToolStripDropDown menu) {
        menu.Renderer=new MenuSkin(); menu.BackColor=Back; menu.ForeColor=Text; menu.Font=face; menu.DropShadowEnabled=true;
        var list=menu as ToolStripDropDownMenu;
        if(list!=null) { list.ShowImageMargin=false; list.ShowCheckMargin=true; }
        menu.HandleCreated+=delegate {
            int round=2,edge=Edge.R|Edge.G<<8|Edge.B<<16; // Win11 圆角；老系统不认，就是直角
            DwmSetWindowAttribute(menu.Handle,33,ref round,4); DwmSetWindowAttribute(menu.Handle,34,ref edge,4);
        };
    }
    // 菜单项都加完以后调：每行高一点，子菜单一起换
    public static void Space(ToolStripDropDown menu) {
        menu.Padding=new Padding(4,6,4,6);
        foreach(ToolStripItem item in menu.Items) {
            var entry=item as ToolStripMenuItem;
            if(entry==null) { item.Margin=new Padding(0,3,0,3); continue; }
            entry.Padding=new Padding(2,5,2,5);
            if(entry.HasDropDownItems) { Wear(entry.DropDown); Space(entry.DropDown); }
        }
    }
    protected override void OnRenderToolStripBackground(ToolStripRenderEventArgs e) { e.Graphics.Clear(Back); }
    protected override void OnRenderToolStripBorder(ToolStripRenderEventArgs e) {}
    protected override void OnRenderImageMargin(ToolStripRenderEventArgs e) {}
    protected override void OnRenderMenuItemBackground(ToolStripItemRenderEventArgs e) {
        if(!e.Item.Selected || !e.Item.Enabled) return;
        int r=e.Item.Height/4;
        var box=new Rectangle(4,1,e.Item.Width-9,e.Item.Height-3);
        using(var path=new System.Drawing.Drawing2D.GraphicsPath())
        using(var brush=new SolidBrush(Lit)) {
            path.AddArc(box.X,box.Y,r,r,180,90); path.AddArc(box.Right-r,box.Y,r,r,270,90);
            path.AddArc(box.Right-r,box.Bottom-r,r,r,0,90); path.AddArc(box.X,box.Bottom-r,r,r,90,90); path.CloseFigure();
            e.Graphics.SmoothingMode=System.Drawing.Drawing2D.SmoothingMode.AntiAlias;
            e.Graphics.FillPath(brush,path);
        }
    }
    protected override void OnRenderItemText(ToolStripItemTextRenderEventArgs e) {
        e.TextColor=e.Item.Enabled?Text:Dim;
        e.TextRectangle=new Rectangle(e.TextRectangle.X,0,e.TextRectangle.Width,e.Item.Height); // 跟对勾、箭头对齐
        e.TextFormat=TextFormatFlags.VerticalCenter|TextFormatFlags.SingleLine|TextFormatFlags.NoPrefix;
        base.OnRenderItemText(e);
    }
    protected override void OnRenderSeparator(ToolStripSeparatorRenderEventArgs e) {
        int y=e.Item.Height/2;
        using(var pen=new Pen(Edge)) e.Graphics.DrawLine(pen,12,y,e.Item.Width-12,y);
    }
    static void Stroke(Graphics g,Color color,float width,params PointF[] points) {
        g.SmoothingMode=System.Drawing.Drawing2D.SmoothingMode.AntiAlias;
        using(var pen=new Pen(color,width){StartCap=System.Drawing.Drawing2D.LineCap.Round,EndCap=System.Drawing.Drawing2D.LineCap.Round,LineJoin=System.Drawing.Drawing2D.LineJoin.Round})
            g.DrawLines(pen,points);
    }
    protected override void OnRenderItemCheck(ToolStripItemImageRenderEventArgs e) {
        float u=e.Item.Height/30f,x=e.ImageRectangle.X+e.ImageRectangle.Width/2f,y=e.Item.Height/2f;
        Stroke(e.Graphics,e.Item.Enabled?Mark:Dim,1.8f*u,new PointF(x-4.5f*u,y),new PointF(x-1.2f*u,y+3.4f*u),new PointF(x+5*u,y-3.6f*u));
    }
    protected override void OnRenderArrow(ToolStripArrowRenderEventArgs e) {
        float u=e.Item.Height/30f,x=e.ArrowRectangle.X+e.ArrowRectangle.Width/2f,y=e.Item.Height/2f;
        Stroke(e.Graphics,e.Item.Enabled?Text:Dim,1.5f*u,new PointF(x-2*u,y-4*u),new PointF(x+2*u,y),new PointF(x-2*u,y+4*u));
    }
}
class Board : QuietForm {
    IntPtr dc,bits,dib,original;
    Size size;
    protected override CreateParams CreateParams {
        get { var p=base.CreateParams; p.ExStyle|=0x80000; return p; }
    }
    void ClearDC() {
        if(dc==IntPtr.Zero) return;
        Native.SelectObject(dc,original); Native.DeleteObject(dib); Native.DeleteDC(dc); dc=IntPtr.Zero;
    }
    protected override void Dispose(bool disposing) { ClearDC(); base.Dispose(disposing); }
    protected override void WndProc(ref Message m) {
        if(m.Msg!=0x2e0) base.WndProc(ref m);
    }
    [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h,int index);
    [DllImport("user32.dll")] static extern int SetWindowLong(IntPtr h,int index,int value);
    // 这样改大小系统不通知窗体；它记着旧范围，右键点在外面就不弹菜单。
    void Sync(Point pos) {
        if(Bounds!=new Rectangle(pos,size) || ClientSize!=size) UpdateBounds(pos.X,pos.Y,size.Width,size.Height,size.Width,size.Height);
    }
    public void Present(Water w,Point pos) {
        int style=GetWindowLong(Handle,-20);
        if(((style&32)!=0)!=w.transparent) SetWindowLong(Handle,-20,style^32);
        if(dc==IntPtr.Zero || size.Width!=w.W || size.Height!=w.H) {
            ClearDC(); size=new Size(w.W,w.H);
            dc=Native.CreateCompatibleDC(IntPtr.Zero);
            dib=Native.CreateDIBSection(dc,new[]{40,w.W,-w.H,0x200001,0,0,0,0,0,0},0,out bits,IntPtr.Zero,0);
            if(dib==IntPtr.Zero) { ClearDC(); return; }
            original=Native.SelectObject(dc,dib);
        }
        Marshal.Copy(w.pixels,0,bits,w.pixels.Length);
        Point zero=Point.Empty;
        var blend=new Native.Blend{opacity=w.boardAlpha,alpha=1};
        Native.UpdateLayeredWindow(Handle,IntPtr.Zero,ref pos,ref size,dc,ref zero,0,ref blend,2);
        Sync(pos);
        if(!Visible) { Show(); Sync(pos); }
    }
}
class Settings {
    public Dictionary<string,string> fish=new Dictionary<string,string>();
    public string inside="fish";
    public bool showFish=true,names=true;
    public Dictionary<string,int[]> cells;
    public bool free,push,tuck=true;
    public int? x,y;
    public bool modern;
    public bool vertical {get;set;}
    public bool animate=true;
    public static readonly double[] Sizes={.75,1,1.3,1.6};
    public double size=1;
    public List<string> order;
}

class Overlay : Board {
    readonly string config,url;
    Settings prefs=new Settings();
    Water water=new Water();
    Timer animation=new Timer{Interval=15}, check=new Timer{Interval=1500}, hover=new Timer{Interval=600},
        outside=new Timer{Interval=80};
    Card card=new Card();
    Drop pointed,selected,grabbed;
    Point down;
    bool pressed,dragging,hidden,motion,ready,waiting;
    Stopwatch clock=new Stopwatch();
    double carry;
    int turn;
    bool demo;
    State real=new State{offline=true};
    Feed feed;
    Timer cycle=new Timer{Interval=1900};
    List<Board> boards=new List<Board>();
    Timer sweep=new Timer{Interval=30};
    Stopwatch watch=Stopwatch.StartNew();
    List<Tuple<long,Point>> samples=new List<Tuple<long,Point>>();
    Board source;
    Point last;
    long lastTime;
    Rectangle area;
    static Settings Parse(string json) {
        try {
            var js=new JavaScriptSerializer();
            var raw=(Dictionary<string,object>)js.DeserializeObject(json);
            object names,visible;
            raw.TryGetValue("fish",out names); raw.TryGetValue("showFish",out visible);
            object mode; bool has=raw.TryGetValue("inside",out mode); raw.Remove("inside");
            raw.Remove("fish"); raw.Remove("showFish");
            object saved;
            bool modern=raw.TryGetValue("cells",out saved);
            raw.Remove("cells");
            object big; raw.TryGetValue("size",out big); raw.Remove("size");
            var v=js.ConvertToType<Settings>(raw);
            if(big is int || big is decimal || big is double) v.size=Settings.Sizes.OrderBy(a=>Math.Abs(a-Convert.ToDouble(big))).First();
            v.modern=modern;
            if(visible is bool) v.showFish=(bool)visible;
            // 新字段一旦出现就优先采用，损坏时避免旧开关遮住默认小鱼。
            v.inside=v.showFish?"fish":"none";
            if(has) v.inside=mode as string=="face" || mode as string=="none"?(string)mode:"fish";
            v.showFish=v.inside=="fish";
            var map=names as Dictionary<string,object>;
            if(map!=null) foreach(var a in FishArt.All) {
                object value;
                if(map.TryGetValue(a.provider,out value) && value as string==a.name) v.fish[a.provider]=a.name;
            }
            if(v==null || !v.x.HasValue || !v.y.HasValue || Math.Abs((long)v.x.Value)>1000000 || Math.Abs((long)v.y.Value)>1000000) return new Settings();
            var mapCells=saved as Dictionary<string,object>;
            if(mapCells==null) return v;
            var cells=new Dictionary<string,int[]>();
            var builtin=new State().providers;
            foreach(var id in mapCells.Keys) {
                var a=mapCells[id] as object[];
                if(!builtin.Contains(id) && (a==null || !System.Text.RegularExpressions.Regex.IsMatch(id,"^[a-z][a-z0-9-]{1,23}$"))) continue;
                if(a==null || a.Length!=2 || !a.All(i=>i is int && (int)i>=-64 && (int)i<=64)) return v;
                cells[id]=a.Cast<int>().ToArray();
            }
            if(Water.Connected(cells.Values.Select(a=>new Point(a[0],a[1])))) v.cells=cells;
            return v;
        } catch(Exception) {}
        return new Settings();
    }
    public Overlay(string address,string file,bool showDemo) {
        config=file; url=address; demo=showDemo;
        try { prefs=Parse(File.ReadAllText(file)); } catch(IOException) {} catch(UnauthorizedAccessException) {}
        water.names=prefs.names; water.choices=prefs.fish; water.Inside(prefs.inside);
        boards.Add(this);
        edgeTimer.Tick+=Edge;
        idleTimer.Tick+=IdleCheck;
        sweep.Tick+=Sweep;
        card.closeCard=Dismiss;
        card.refresh=RefreshPanel;
        card.request=delegate(object command,Action<Reply> callback) {
            if(demo || feed==null) { callback(new Reply{message=L.T("演示中")}); return; }
            feed.Ask(command,reply=>{
                try { BeginInvoke(new Action(delegate { if(ready) callback(reply); })); }
                catch(InvalidOperationException) {}
            });
        };
        card.act=delegate(string op,string id) {
            if(op=="hub") { Open(); return; }
            if(op=="page") { if(id!=null && id.StartsWith("https://")) try { Process.Start(id); } catch(System.ComponentModel.Win32Exception) {} Dismiss(); return; }
            if(op=="select") { selected=water.drops.FirstOrDefault(a=>a.id==id); overview=false; if(selected!=null) PanelFor(selected,false); return; }
            if(id==null) return;
            card.request(new { @do=op,id },delegate(Reply r) {
                if(!r.done) card.ShowReason(L.T(r.message??""));
                else if(op=="open") { if(r.windows==0) Open(); else Dismiss(); }
            });
        };
        animation.Tick+=Tick;
        check.Tick+=Check;
        hover.Tick+=delegate {
            hover.Stop();
            if(pointed!=null && !card.Visible && !ContextMenuStrip.Visible && !Capture && Hit()==pointed) PanelFor(pointed,true);
        };
        outside.Tick+=delegate {
            if(!card.ActiveCard) { outside.Stop(); return; }
            if((Native.GetAsyncKeyState(27)&0x8001)!=0 || card.anchorDrop!=null &&
                Water.Len(card.anchorDrop.x*water.Scale-card.origin.X,card.anchorDrop.y*water.Scale-card.origin.Y)>60*water.Scale) { Dismiss(); return; }
            Point p=Cursor.Position;
            if((!overview && selected==null) ? Hit()!=pointed && !card.Bounds.Contains(p) || Capture :
               ((Native.GetAsyncKeyState(1)<0 || Native.GetAsyncKeyState(2)<0) && !card.Bounds.Contains(p) && !boards.Any(b=>b.Handle==Native.WindowFromPoint(p)))) Dismiss();
        };
        var menu=new ContextMenuStrip();
        MenuSkin.Wear(menu);
        Item(menu,"打开 GluB",null,delegate { Open(); });
        menu.Items.Add(new ToolStripSeparator());
        var roll=Item(menu,"自由滚动",null,delegate { if(water.tucked) Expand(); water.Mode(!water.free); water.Fit(); Save(); Render(); }) as ToolStripMenuItem;
        var push=Item(menu,"鼠标滑过推开水滴",null,delegate { prefs.push=!prefs.push; Save(); Render(); }) as ToolStripMenuItem;
        var tuck=Item(menu,"空闲时收起",null,delegate {
            prefs.tuck=!prefs.tuck;
            if(!prefs.tuck && water.tucked) Expand();
            Save();
        }) as ToolStripMenuItem;
        var names=Item(menu,"名称",null,delegate { water.names=prefs.names=!prefs.names; Save(); Render(); }) as ToolStripMenuItem;
        var toggle=Item(menu,"动画",null,delegate { prefs.animate=!prefs.animate; Save(); RefreshMotion(); }) as ToolStripMenuItem;
        menu.Items.Add(new ToolStripSeparator());
        var fish=new ToolStripMenuItem(L.T("水滴内容")){Tag="水滴内容"};
        foreach(string mode in new[]{"fish","face","none"}) {
            string label=mode=="fish"?"小鱼":mode=="face"?"表情":"不显示";
            var item=new ToolStripMenuItem(L.T(label)){Tag=label};
            item.Checked=prefs.inside==mode;
            item.Click+=(s,e)=>{
                prefs.inside=mode; prefs.showFish=mode=="fish";
                foreach(var entry in fish.DropDownItems.OfType<ToolStripMenuItem>()) {
                    if(entry.HasDropDownItems) entry.Enabled=prefs.showFish;
                    else entry.Checked=entry==item;
                }
                water.Inside(mode); Save(); Render();
            };
            fish.DropDownItems.Add(item);
        }
        fish.DropDownItems.Add(new ToolStripSeparator());
        foreach(var id in new State().providers) {
            var sub=new ToolStripMenuItem(id=="claude"?"Claude":id=="codex"?"GPT":"Gemini");
            sub.Enabled=prefs.showFish;
            foreach(var art in FishArt.All.Where(a=>a.provider==id)) {
                var option=new ToolStripMenuItem(L.T(art.name)){Tag=art.name,Checked=art.name==Fish.Choice(id,prefs.fish)};
                option.Click+=delegate {
                    prefs.fish[id]=art.name;
                    foreach(ToolStripMenuItem item in sub.DropDownItems) item.Checked=item==option;
                    water.Choose(); Save(); Render();
                };
                sub.DropDownItems.Add(option);
            }
            fish.DropDownItems.Add(sub);
            menu.Opening+=delegate { sub.Visible=water.drops.Any(d=>d.id==id); };
        }
        menu.Items.Add(fish);
        var sizes=new ToolStripMenuItem(L.T("大小")){Tag="大小"};
        foreach(double size in Settings.Sizes) {
            string label=size<1?"小":size==1?"标准":size<1.5?"大":"特大";
            var item=new ToolStripMenuItem(L.T(label)){Tag=label,Checked=size==prefs.size};
            item.Click+=delegate {
                if(water.tucked) Expand();
                prefs.size=size;
                foreach(ToolStripMenuItem entry in sizes.DropDownItems) entry.Checked=entry==item;
                MonitorAt(Center()); water.Fit(); Save(); Render();
            };
            sizes.DropDownItems.Add(item);
        }
        menu.Items.Add(sizes);
        var rowItem=Item(menu,"横向排列",null,delegate { Line(false); });
        var columnItem=Item(menu,"纵向排列",null,delegate { Line(true); });
        menu.Items.Add(new ToolStripSeparator());
        var show=menu.Items.Add("",null,delegate { Demo(!demo); });
        Item(menu,"关闭水滴",null,delegate { exit=5; Close(); });
        menu.Opening+=delegate { rowItem.Visible=columnItem.Visible=push.Visible=water.drops.Length>1; };
        menu.Opening+=delegate { if(!demo) Dismiss(); tuck.Checked=prefs.tuck; names.Checked=prefs.names; roll.Checked=water.free; push.Checked=prefs.push; push.Enabled=water.free; toggle.Checked=prefs.animate; show.Text=demo?L.T("停止演示"):L.T("播放演示"); };
        menu.Opening+=delegate { L.Fresh(); Translate(menu); };
        // 水滴不抢焦点，菜单就收不到「点了别处」，要自己把它放到前台，再盯着鼠标。
        var away=new Timer{Interval=30};
        menu.Opened+=delegate { Native.SetForegroundWindow(menu.Handle); away.Start(); };
        menu.Closed+=delegate { away.Stop(); };
        away.Tick+=delegate {
            if((Native.GetAsyncKeyState(1)<0 || Native.GetAsyncKeyState(2)<0) && !Inside(menu,Cursor.Position)) menu.Close();
        };
        MenuSkin.Space(menu);
        Stay(menu,null);
        ContextMenuStrip=menu;
    }
    public static int exit;
    public static string root,home;
    static ToolStripItem Item(ContextMenuStrip menu,string key,Image image,EventHandler click) { var i=menu.Items.Add(L.T(key),image,click); i.Tag=key; return i; }
    static void Translate(ToolStrip menu) {
        foreach(var i in menu.Items.OfType<ToolStripMenuItem>()) {
            if(i.Tag is string) i.Text=L.T((string)i.Tag);
            if(i.HasDropDownItems) Translate(i.DropDown);
        }
    }
    // 两块屏紧挨着时，系统会把菜单摆到隔壁那块去：打开后挪回点的那块屏里，子菜单放不下就朝左开
    public static Point Spot(Rectangle area,Rectangle at,Rectangle parent) {
        int x=at.X;
        if(!parent.IsEmpty && (at.Right>area.Right || at.X<area.X)) x=at.X<area.X?parent.Right:parent.X-at.Width;
        return new Point(Math.Max(area.X,Math.Min(x,area.Right-at.Width)),Math.Max(area.Y,Math.Min(at.Y,area.Bottom-at.Height)));
    }
    void Stay(ToolStripDropDown menu,ToolStripDropDown parent) {
        menu.Opened+=delegate {
            if(parent==null) menuArea=Screen.FromPoint(Cursor.Position).WorkingArea;
            var to=Spot(menuArea,menu.Bounds,parent==null?Rectangle.Empty:parent.Bounds);
            if(to!=menu.Location) menu.Location=to;
        };
        foreach(var item in menu.Items.OfType<ToolStripMenuItem>()) if(item.HasDropDownItems) Stay(item.DropDown,menu);
    }
    Rectangle menuArea;
    static bool Inside(ToolStrip menu,Point p) {
        if(menu.Bounds.Contains(p)) return true;
        foreach(var item in menu.Items.OfType<ToolStripMenuItem>())
            if(item.HasDropDownItems && item.DropDown.Visible && Inside(item.DropDown,p)) return true;
        return false;
    }
    protected override void OnShown(EventArgs e) {
        base.OnShown(e);
        if(prefs.cells!=null) real.providers=real.providers.Where(prefs.cells.ContainsKey).Concat(prefs.cells.Keys.Except(real.providers)).ToArray();
        else if(!demo) {
            waiting=true;
            var fallback=new Timer{Interval=3000};
            fallback.Tick+=delegate { fallback.Dispose(); if(waiting) { waiting=false; Render(); } };
            fallback.Start();
        }
        water.Resize(1); water.Apply(real,true);
        Point pos=new Point(prefs.x??0,prefs.y??0);
        bool valid=prefs.x.HasValue && Screen.AllScreens.Any(s=>s.Bounds.Contains(pos));
        MonitorAt(valid?pos:Screen.PrimaryScreen.Bounds.Location);
        water.ax=valid?pos.X/water.Scale:water.L+(water.R-water.L)/2-53;
        water.ay=valid?pos.Y/water.Scale:water.T+12;
        if(prefs.cells==null) {
            if(valid && !prefs.modern) { water.ax+=prefs.vertical?45:62; water.ay+=prefs.vertical?62:45; }
            if(prefs.order!=null) water.drops=water.drops.OrderBy(d=>prefs.order.Contains(d.id)?prefs.order.IndexOf(d.id):99).ToArray();
            for(int i=0;i<water.drops.Length;i++) water.drops[i].cell=prefs.vertical?new Point(0,i):new Point(i,0);
        } else foreach(var d in water.drops) {
            int[] cell;
            if(prefs.cells.TryGetValue(d.id,out cell)) d.cell=new Point(cell[0],cell[1]);
        }
        water.Fit(); water.Apply(real,true); water.Mode(prefs.free); ready=true;
        RefreshMotion(); check.Start(); idleTimer.Start(); Hot(true);
        cycle.Tick+=delegate {
            if(++turn>=State.Scenes.Length*3) Demo(false); else Scene();
        };
        if(demo) Demo(true);
        feed=new Feed(url);
        var thread=new Thread(delegate() {
            feed.Listen(s=>{
                try { BeginInvoke(new Action(delegate { if(!ready) return;
                    waiting=false;
                    if(s.providers==null) s.providers=real.providers;
                    if(demo && s.art==null) s.art=real.art; // 画稿只在变了时来一次，演示期间别丢
                    real=s;
                    if(!demo) UpdateState(s); })); }
                catch(InvalidOperationException) {}
            });
        });
        thread.IsBackground=true; thread.Start();
    }
    void Demo(bool on) {
        if(water.tucked) Expand();
        demo=on; turn=0; Dismiss();
        if(on) { Scene(); cycle.Start(); } else { cycle.Stop(); UpdateState(real); }
    }
    void Scene() { // 每种状态停三拍，说话的那家轮着换
        UpdateState(State.Demo(turn/3,turn%3));
        if(hidden) return;
        overview=true; overviewPoint=Center(); OverviewRows();
    }
    void Save() {
        prefs.x=(int)Math.Round(water.ax*water.Scale); prefs.y=(int)Math.Round(water.ay*water.Scale);
        prefs.cells=water.Cells(); prefs.free=water.free; prefs.order=null;
        try {
            Directory.CreateDirectory(Path.GetDirectoryName(config));
            File.WriteAllText(config,new JavaScriptSerializer().Serialize(new {
                prefs.x,prefs.y,prefs.cells,prefs.animate,prefs.free,prefs.push,prefs.tuck,prefs.inside,prefs.showFish,prefs.names,prefs.fish,prefs.size
            }));
        } catch(IOException) {} catch(UnauthorizedAccessException) {}
    }
    void Open() {
        Dismiss();
        // 已经开着的话，再开一次就是叫它出来
        string exe=Path.Combine(root,"GluB.exe");
        try { Process.Start(File.Exists(exe)?new ProcessStartInfo(exe,"--url "+url+" --home \""+home+"\""){UseShellExecute=true}:new ProcessStartInfo(url){UseShellExecute=true}); }
        catch(System.ComponentModel.Win32Exception) {}
    }
    Point Center() {
        return new Point((int)(water.drops.Average(d=>d.x)*water.Scale),(int)(water.drops.Average(d=>d.y)*water.Scale));
    }
    void Line(bool column) { if(water.tucked) Expand(); water.Mode(false); water.Layout(column); water.Fit(); Save(); Render(); }
    [DllImport("user32.dll")] static extern IntPtr MonitorFromPoint(Point p,int flags);
    [DllImport("shcore.dll")] static extern int GetDpiForMonitor(IntPtr m,int kind,out uint x,out uint y);
    double dpi=1; // 屏幕缩放；水滴再乘用户选的大小，卡片上的字不跟着变
    void MonitorAt(Point p) {
        double z=dpi;
        uint x,y;
        try { if(GetDpiForMonitor(MonitorFromPoint(p,2),0,out x,out y)==0 && x>0) z=x/96.0; }
        catch(EntryPointNotFoundException) {} catch(DllNotFoundException) {}
        dpi=z; z*=prefs.size;
        area=Screen.FromPoint(p).WorkingArea;
        double f=water.Scale/z;
        water.L=area.Left/z+20; water.R=area.Right/z-20; water.T=area.Top/z+33; water.B=area.Bottom/z-20;
        if(f!=1) water.Rescale(f);
        water.Resize(z);
        water.left=Screen.FromPoint(p).Bounds.Left/z;
        water.right=Screen.FromPoint(p).Bounds.Right/z;
    }
    protected override void OnFormClosed(FormClosedEventArgs e) {
        Hot(false); edgeTimer.Stop(); idleTimer.Stop(); ready=false; if(feed!=null) feed.Stop(); animation.Stop(); sweep.Stop(); check.Stop(); cycle.Stop(); Dismiss(); card.Dispose();
        foreach(var b in boards.Where(b=>b!=this)) b.Dispose();
        water.DisposeFish();
        base.OnFormClosed(e);
    }
    protected override void WndProc(ref Message m) {
        if(ready && !hidden && m.Msg==0x312 && m.WParam==(IntPtr)1) { Overview(); return; }
        if(ready && m.Msg==0x2e0) return;
        base.WndProc(ref m);
        if(ready && (m.Msg==0x7e || m.Msg==0x1a)) {
            if(water.tucked) Fold();
            else { MonitorAt(Center()); water.Fit(); }
            RefreshMotion();
        }
    }
    void RefreshMotion() {
        bool allowed;
        motion=prefs.animate && (!Native.SystemParametersInfo(0x1042,0,out allowed,0) || allowed);
        if(water.data!=null) UpdateState(water.data);
    }
    void UpdateState(State state) {
        water.animateFish=motion;
        water.Apply(state,!motion && !water.free && !water.Travel && !dragging);
        if(card.ActiveCard) RefreshPanel();
        Render();
    }
    Timer edgeTimer=new Timer{Interval=40},idleTimer=new Timer{Interval=100};
    long lastIdle,lastEdge;
    Point edgePoint;
    bool overview,registered;
    [DllImport("user32.dll")] static extern bool RegisterHotKey(IntPtr h,int id,uint flags,uint key);
    [DllImport("user32.dll")] static extern bool UnregisterHotKey(IntPtr h,int id);
    void Hot(bool on) {
        if(on && !registered) registered=RegisterHotKey(Handle,1,0x4001,0xc0);
        if(!on && registered) { UnregisterHotKey(Handle,1); registered=false; }
    }
    void Fold() {
        var bounds=Screen.FromPoint(Center()).Bounds;
        MonitorAt(Center());
        var others=Screen.AllScreens.Select(s=>s.Bounds).Where(b=>b.Top<bounds.Bottom && b.Bottom>bounds.Top);
        water.Fold(!others.Any(b=>b.Right==bounds.Left),!others.Any(b=>b.Left==bounds.Right));
        edgePoint=Cursor.Position; lastEdge=watch.ElapsedMilliseconds;
        Render();
    }
    void Expand() {
        Dismiss(); water.Expand(false,0,0); Render();
    }
    void IdleCheck(object sender,EventArgs e) {
        long now=watch.ElapsedMilliseconds;
        if(water.tucked) { lastIdle=now; return; }
        Point p=Cursor.Position;
        bool allowed=ready && !hidden && prefs.tuck && !pressed && !demo && !card.Visible && !ContextMenuStrip.Visible;
        if(water.Idle(Math.Min(200,now-lastIdle),allowed,p.X/water.Scale,p.Y/water.Scale)) Fold();
        lastIdle=now;
    }
    void Edge(object sender,EventArgs e) {
        Point p=Cursor.Position;
        double ms=watch.ElapsedMilliseconds-lastEdge,z=water.Scale;
        if(ms<=0) return;
        double speed=Water.Len(p.X-edgePoint.X,p.Y-edgePoint.Y)*1000/(ms*z);
        edgePoint=p; lastEdge=watch.ElapsedMilliseconds;
        bool blocked=pressed || card.Visible || ContextMenuStrip.Visible || !Screen.FromPoint(Center()).Bounds.Contains(p);
        if(water.EdgeHover(ms,p.X/z,p.Y/z,blocked || MouseButtons!=MouseButtons.None,speed)) Expand();
    }
    void Overview() {
        if(pressed || ContextMenuStrip.Visible) return;
        if(demo) Demo(false);
        if(overview && card.ActiveCard) { Dismiss(); Fold(); return; }
        selected=null; pointed=null; hover.Stop();
        Point p=Cursor.Position;
        MonitorAt(p);
        water.Expand(true,p.X/water.Scale,p.Y/water.Scale);
        overview=true; overviewPoint=p; OverviewRows();
        if(!outside.Enabled) { Native.GetAsyncKeyState(27); outside.Start(); }
        Render();
    }
    Point overviewPoint;
    void OverviewRows() {
        L.Fresh();
        if(feed!=null) feed.want=null;
        card.Present(water.data,water.drops,null,false,dpi,new Rectangle(overviewPoint,new Size(1,(int)(90*water.Scale))),
            water.drops.Select(BallBounds).ToArray(),motion);
    }
    void Check(object sender,EventArgs e) {
        bool full=Native.Full(Screen.FromPoint(Center()).Bounds);
        if(full!=hidden) {
            hidden=full; feed.paused=full; Hot(!full); edgeTimer.Enabled=!full && water.tucked;
            if(full) { Dismiss(); foreach(var b in boards) b.Hide(); animation.Stop(); sweep.Stop(); }
            else Render();
        }
        if(!hidden) {
            bool redraw=water.Alarm(check.Interval*.001);
            if(water.faces && motion && !water.tucked) {
                Point mouse=Cursor.Position;
                foreach(var d in water.drops)
                    if(d.face.state==Face.Mood.Wait) redraw|=d.face.Look(mouse.X/water.Scale-d.x,mouse.Y/water.Scale-d.y);
            }
            if(redraw) Render();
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
        if(waiting || hidden || water.data==null) return;
        if(!motion && water.Travel) water.Instant();
        else if(!motion && !water.free && !dragging) {
            foreach(var d in water.drops) { d.x=d.tx; d.y=d.ty; d.vx=d.vy=0; }
        }
        Point middle=Center();
        if(!water.Travel && !water.free && !area.Contains(middle) && Screen.AllScreens.Any(s=>s.Bounds.Contains(middle) && s.WorkingArea!=area)) {
            MonitorAt(middle);
            if(!dragging) water.Fit();
        }
        water.Faces(0);
        int i=0;
        var parts=water.Boards().ToList();
        while(boards.Count<parts.Count) {
            var b=new Board{ContextMenuStrip=ContextMenuStrip};
            b.MouseDown+=(s,e)=>Press(b,e);
            b.MouseMove+=(s,e)=>OnMouseMove(e);
            b.MouseUp+=(s,e)=>OnMouseUp(e);
            b.MouseLeave+=(s,e)=>OnMouseLeave(e);
            b.MouseCaptureChanged+=(s,e)=>Lost(b);
            boards.Add(b);
        }
        if(pressed && source!=null && grabbed!=null) {
            int at=boards.IndexOf(source);
            int next=parts.FindIndex(part=>part.Contains(grabbed));
            if(next>=0 && next<boards.Count) { boards[at]=boards[next]; boards[next]=source; }
        }
        foreach(var part in parts) boards[i++].Present(water,water.Draw(part));
        while(i<boards.Count) boards[i++].Hide();
        edgeTimer.Enabled=water.tucked;
        bool rolling=water.free && !water.Travel,push=rolling && water.drops.Length>1 && prefs.push;
        if(push!=sweep.Enabled) { last=Cursor.Position; lastTime=watch.ElapsedMilliseconds; sweep.Enabled=push; }
        if((motion || rolling) && water.Moving) {
            animation.Interval=water.tucked && water.OnlyBubbles?50:15;
            if(!animation.Enabled) { clock.Restart(); animation.Start(); }
        } else animation.Stop();
    }
    Drop Hit() { return Hit(Cursor.Position); }
    Drop Hit(Point p) {

        double best=double.MaxValue;
        Drop found=null;
        foreach(var d in water.drops) {
            double dist=Math.Pow(p.X/water.Scale-d.x,2)+Math.Pow(p.Y/water.Scale-d.y,2);
            if((!water.tucked || d.wait) && dist<best) { found=d; best=dist; }
        }
        if(best<23*23) return found;
        return water.drops.FirstOrDefault(d=>d.plate.shown && d.plate.box.Contains((float)(p.X/water.Scale),(float)(p.Y/water.Scale)));
    }
    void Near(bool on) {
        if(water.near==on) return;
        water.near=on;
        if(water.Travel || water.free && !water.names) return;
        if(!motion) { water.lift=on?1:0; if(!water.free) water.glow=on?1:0; }
        else if(!water.free) water.Wake(.7);
        Render();
    }
    void Dismiss() { overview=false; if(feed!=null) feed.want=null; card.FoldCard(); outside.Stop(); hover.Stop(); selected=null; pointed=null; }
    void Sweep(object sender,EventArgs e) {
        Point p=Cursor.Position;
        long now=watch.ElapsedMilliseconds;
        double z=water.Scale;
        if(MouseButtons==MouseButtons.None && now>lastTime) {
            water.Sweep(last.X/z,last.Y/z,(p.X-last.X)/z,(p.Y-last.Y)/z,(now-lastTime)/1000.0);
            if(!animation.Enabled && water.Moving) Render();
        }
        last=p; lastTime=now;
    }
    void Sample(Point p) {
        long now=watch.ElapsedMilliseconds;
        samples.Add(Tuple.Create(now,p));
        samples.RemoveAll(a=>now-a.Item1>80);
    }
    protected override void OnMouseDown(MouseEventArgs e) { Press(this,e); }
    void Press(Board b,MouseEventArgs e) {
        if(water.Travel) { if(water.tucked && Hit()!=null) Expand(); return; }
        if(e.Button!=MouseButtons.Left) return;
        if(e.Clicks==2) { Open(); return; }
        source=b; down=Cursor.Position; dragging=false; grabbed=!water.free && water.drops.Length==1?null:Hit(); pressed=true; // 只有一颗时没处换格，拖它就是挪整组
        samples.Clear(); Sample(down); hover.Stop(); b.Capture=true;
    }
    protected override void OnMouseMove(MouseEventArgs e) {
        Point p=Cursor.Position;
        if(pressed) {
            Sample(p);
            double z=water.Scale,dx=(p.X-down.X)/z,dy=(p.Y-down.Y)/z;
            if(!dragging && (Math.Abs(dx)+Math.Abs(dy)<5 || water.free && grabbed==null)) return;
            if(!dragging) { dragging=true; Dismiss(); water.Begin(grabbed); }
            if(grabbed==null && !water.free) water.Move(dx,dy);
            else if(water.held!=null) water.Drag(p.X/z,p.Y/z);
            if(!motion && !water.free) {
                foreach(var d in water.drops) { d.x=d==water.held?water.hx:d.tx; d.y=d==water.held?water.hy:d.ty; }
            }
            if(!animation.Enabled || !motion) Render();
            return;
        }
        var hit=Hit();
        if(hit!=lastFish && water.Touch(hit)) Render();
        lastFish=hit;
        Near(true);
        if(!water.returning && !card.Visible && pointed!=Hit()) { pointed=Hit(); hover.Stop(); hover.Start(); }
    }
    Drop lastFish;
    protected override void OnMouseLeave(EventArgs e) { lastFish=null; hover.Stop(); pointed=null; Near(false); }
    protected override void OnMouseUp(MouseEventArgs e) {
        if(e.Button!=MouseButtons.Left || !pressed) return;
        pressed=false; source.Capture=false;
        if(dragging) {
            Sample(Cursor.Position);
            var a=samples.First(); var b=samples.Last();
            double dt=(b.Item1-a.Item1)*water.Scale/1000;
            if(water.free && water.held!=null) {
                double f=dt>0?1/dt:0;
                water.Speed(water.held,(b.Item2.X-a.Item2.X)*f*1.25,(b.Item2.Y-a.Item2.Y)*f*1.25);
            }
            water.Release(); dragging=false;
            if(!water.free) {
                MonitorAt(new Point((int)(water.drops.Average(item=>water.X(item))*water.Scale),(int)(water.drops.Average(item=>water.Y(item))*water.Scale)));
                water.Fit(); Save();
            }
            Render(); return;
        }
        Drop d=Hit();
        if(d==null || selected==d && card.ActiveCard) { Dismiss(); return; }
        overview=false; pointed=null; selected=d; PanelFor(d,false);
    }
    void Lost(Board b) {
        if(!pressed || b!=source || b.Capture) return;
        pressed=false;
        if(dragging) { dragging=false; water.Cancel(); Render(); }
    }
    protected override void OnMouseCaptureChanged(EventArgs e) { Lost(this); }
    Rectangle BallBounds(Drop d) {
        int radius=(int)Math.Ceiling(24*water.Scale);
        return new Rectangle((int)(d.x*water.Scale)-radius,(int)(d.y*water.Scale)-radius,2*radius,2*radius);
    }
    void RefreshPanel() {
        if(overview) OverviewRows();
        else if(selected!=null) PanelFor(selected,false);
        else if(pointed!=null) PanelFor(pointed,true);
    }
    void PanelFor(Drop d,bool tip) {
        if(!water.drops.Contains(d)) { Dismiss(); return; }
        L.Fresh();
        if(feed!=null && feed.want!=d.id) { feed.want=d.id; feed.Refresh(); }
        card.Present(water.data,water.drops,d,tip,dpi,BallBounds(d),water.drops.Where(a=>a!=d).Select(BallBounds).ToArray(),motion);
        if(!outside.Enabled) { Native.GetAsyncKeyState(27); outside.Start(); }
    }

    static void Dpi() {
        try { if(Native.SetProcessDpiAwarenessContext((IntPtr)(-4))) return; } catch(EntryPointNotFoundException) {}
        try { if(Native.SetProcessDpiAwareness(2)==0) return; } catch(EntryPointNotFoundException) {} catch(DllNotFoundException) {}
        Native.SetProcessDPIAware();
    }
    // 四家带名字的几种排法，深浅底各一张；最后一格是空闲收起
    static void Names(string folder) {
        var ids=new[]{"claude","codex","antigravity","dsh"};
        var state=new State{providers=ids,quotas=State.Demo(0,0).quotas,agents=new[]{new Agent{id="dsh",name="DeepSeek",color=0x4a86ff}},meters=new Dictionary<string,Meter>{{"dsh",new Meter()}}};
        foreach(double z in new[]{1.0,1.5,2.0}) foreach(string look in new[]{"face","fish"})
        using(var image=new Bitmap((int)(900*z),(int)(260*z))) using(var g=Graphics.FromImage(image)) {
            for(int i=0;i<6;i++) {
                using(var back=new SolidBrush(new[]{Color.FromArgb(32,34,38),Color.WhiteSmoke,Color.FromArgb(70,110,90)}[i%3])) g.FillRectangle(back,(float)(150*z*i),0,(float)(150*z),(float)(260*z));
                var w=new Water{ax=300,ay=300,right=2560,names=true}; w.Resize(z); w.Inside(look); w.Apply(state,true);
                if(i==0) for(int n=0;n<4;n++) w.drops[n].cell=new Point(n%2,n/2);
                if(i==1) w.Layout(true);
                w.Fit(); w.Apply(state,true);
                double left=300-48,top=300-60;
                if(i>1) {
                    w.Mode(true);
                    var at=i==2?new[]{0,0,26,32,64,10,30,-34}:i==3?new[]{0,0,0,41,44,0,44,41}:i==4?new[]{0,140,45,140,0,60,60,20}:new[]{0,0,0,40,0,80,0,120};
                    for(int n=0;n<4;n++) { var d=w.drops[n]; d.x=d.tx=300+at[2*n]; d.y=d.ty=(i==4?w.B-140:300)+at[2*n+1]; }
                    if(i==4) top=w.B-200;
                }
                if(i==3) w.lift=1;
                foreach(var board in w.Boards()) { var pos=w.Draw(board); using(var layer=w.Image()) g.DrawImage(layer,new Rectangle((int)(150*z*i+pos.X-left*z),(int)(pos.Y-top*z),layer.Width,layer.Height)); }
                w.DisposeFish();
            }
            image.Save(Path.Combine(folder,"名字-"+look+"-"+z+".png"),ImageFormat.Png);
        }
    }
    static void Require(bool ok,string test) { if(!ok) throw new Exception(test); }
    static void Walk(Water w,int count,double cap) {
        for(int i=0;i<count;i++) {
            var before=w.drops.Select(d=>new PointF((float)d.x,(float)d.y)).ToArray();
            w.Step();
            for(int j=0;j<before.Length;j++)
                Require(Water.Len(w.drops[j].x-before[j].X,w.drops[j].y-before[j].Y)<=cap/120+.5,"travel speed");
        }
    }
    static Water Pair() {
        var w=new Water{ax=500,ay=500,right=2560};
        w.Resize(1); w.Apply(State.Demo(2,0),true); w.Mode(true);
        w.data.running=new Item[0]; w.Apply(w.data,false);
        for(int i=0;i<600;i++) w.Step();
        return w;
    }
    static void V3() {
        var w=Pair();
        Drop a=w.drops[0],b=w.drops[1],c=w.drops[2];
        c.y=900;
        Require(a.glued,"glue");
        w.Begin(b);
        double start=b.x;
        for(int i=1;i<=900;i++) {
            if(i<=180) w.Drag(start+800*Math.Min(i,120)/120.0,500);
            w.Step();
            double gap=Water.Len(a.x-b.x,a.y-b.y);
            Require(gap>=24.999 && gap<=52.5,"stretch "+gap);
            if(i==180) w.Release();
        }
        Require(!w.Moving,"glued rest");
        w.Speed(b,700,0);
        for(int i=0;i<120;i++) {
            w.Step(); Require(Water.Len(a.x-b.x,a.y-b.y)<=52.5,"throw link");
        }
        Require(Math.Abs(a.vx-b.vx)<5 && a.vx>50,"throw together");
        c.x=b.x+41; c.y=b.y; w.Speed(c,-500,0);
        double momentum=a.vx+b.vx+c.vx;
        for(int i=0;i<16;i++) w.Step();
        Console.WriteLine("momentum {0:F0} -> {1:F0} {2:F0} {3:F0}",momentum,a.vx,b.vx,c.vx);
        Require(c.vx>0 && Math.Abs(a.vx+b.vx+c.vx-momentum)<.15*Math.Abs(momentum),"momentum");
        foreach(int scene in new[]{3,5}) {
            w=new Water(); w.Apply(State.Demo(scene,0),true); w.Mode(true);
            w.Apply(new State{links=w.data.links},false);
            for(int i=0;i<900;i++) w.Step();
            Require(!w.Moving && w.drops.All(d=>d.glued),"stable "+scene);
            w.Apply(new State(),false);
            for(int i=0;i<120;i++) w.Step();
            Require(w.drops.All(d=>w.drops.All(e=>d==e || Water.Len(d.x-e.x,d.y-e.y)>40)),"split");
        }
        // 抱团在忙：一直在动，但不散、不漂走、不出格；忙完要停下来。
        foreach(bool free in new[]{true,false}) foreach(int scene in new[]{2,3,4,5}) {
            w=new Water{ax=900,ay=600,right=2560}; w.Resize(1); w.Apply(State.Demo(scene,0),true); w.Mode(free);
            for(int i=0;i<1200;i++) w.Step();
            var team=w.drops.Where(d=>d.joined).ToArray();
            double cx=team.Average(d=>d.x),cy=team.Average(d=>d.y),far=0,fast=0;
            var box=team.Select(d=>new[]{d.x,d.x,d.y,d.y}).ToArray();
            for(int i=0;i<7200;i++) {
                w.Step();
                for(int n=0;n<team.Length;n++) {
                    var d=team[n]; var q=box[n];
                    q[0]=Math.Min(q[0],d.x); q[1]=Math.Max(q[1],d.x); q[2]=Math.Min(q[2],d.y); q[3]=Math.Max(q[3],d.y);
                    fast=Math.Max(fast,Water.Len(d.vx,d.vy));
                    Require(team.Where(e=>e!=d).Min(e=>Water.Len(e.x-d.x,e.y-d.y))<50,"drift apart "+scene);
                }
                far=Math.Max(far,Water.Len(team.Average(d=>d.x)-cx,team.Average(d=>d.y)-cy));
            }
            double least=box.Min(q=>Math.Max(q[1]-q[0],q[3]-q[2])),most=box.Max(q=>Math.Max(q[1]-q[0],q[3]-q[2]));
            Console.WriteLine("drift {0} {1}: moves {2:F1}-{3:F1}, center {4:F1}, speed {5:F1}",free?"free":"docked",scene,least,most,far,fast);
            Require(least>3 && most<90 && far<12 && fast<60,"drift "+scene);
            w.Apply(new State{providers=w.data.providers,links=w.data.links},false);
            for(int i=0;i<1800;i++) w.Step();
            Require(!w.Moving,"drift rest "+scene);
        }
        // 从各个角度开始拖，跟着的那颗都要绕到身后。
        double slowest=0;
        for(int angle=0;angle<360;angle+=15) foreach(double speed in new[]{250.0,700.0}) {
            w=Pair(); a=w.drops[0]; b=w.drops[1]; w.drops[2].y=1200;
            a.x=400; a.y=500; b.x=400+36.5*Math.Cos(angle*Math.PI/180); b.y=500+36.5*Math.Sin(angle*Math.PI/180);
            w.Begin(a); double moved=-1;
            for(int i=1;i<=600/speed*120;i++) {
                w.Drag(400+speed*i/120,500);
                double px=b.x,py=b.y; w.Step();
                Require(Water.Len(b.x-px,b.y-py)<=20.1,"trail jump");
                if(b.x<a.x && Math.Abs(b.y-a.y)<12) { if(moved<0) moved=a.x-400; } else moved=-1;
            }
            Require(moved>=0,"trail "+angle+" "+speed);
            slowest=Math.Max(slowest,moved);
        }
        Console.WriteLine("trail: behind after {0:F0} units",slowest);
        // 三家互连：拉直了就该一直是直的，不弹回三角。
        w=new Water{ax=400,ay=500,right=2560}; w.Resize(1);
        w.Apply(State.Demo(3,0),true); w.Mode(true); w.Apply(new State{links=w.data.links},false);
        for(int i=0;i<900;i++) w.Step();
        a=w.drops[0]; w.Begin(a); start=a.x; double level=a.y;
        for(int i=1;i<=240;i++) { w.Drag(start+500*Math.Min(i,200)/200.0,level); w.Step(); }
        w.Release();
        Func<double> spread=()=>w.drops.Max(d=>w.drops.Max(e=>Water.Len(d.x-e.x,d.y-e.y)));
        double shape=spread(); Require(shape>60,"line "+shape); Console.WriteLine("line: {0:F1}",shape);
        for(int i=0;i<1200;i++) w.Step();
        Require(!w.Moving && w.drops.All(d=>d.glued) && spread()>60,"keep shape "+spread());
        // 拖着撞：慢慢加速，不会一下弹飞；两颗自由的相撞各分一半。
        foreach(double speed in new[]{300.0,900.0,2000.0}) {
            w=new Water{ax=300,ay=300,right=2560}; w.Resize(1); w.Apply(new State(),true); w.Mode(true);
            a=w.drops[0]; b=w.drops[1]; w.drops[2].y=1300;
            a.x=300; a.y=600; b.x=700; b.y=600; b.vx=b.vy=0; w.Begin(a);
            double top=0,jolt=0,near=99;
            for(int i=1;i<=600/speed*120;i++) {
                double was=b.vx; w.Drag(300+speed*i/120,600); w.Step();
                top=Math.Max(top,b.vx); jolt=Math.Max(jolt,b.vx-was); near=Math.Min(near,Water.Len(a.x-b.x,a.y-b.y));
            }
            Console.WriteLine("push {0}: top {1:F0}, biggest step {2:F0}, gap {3:F1}",speed,top,jolt,near);
            Require(top<Math.Min(speed*1.35,1000) && top>150 && near>20,"soft push");
            w.Release();
        }
        w=new Water{ax=300,ay=300,right=2560}; w.Resize(1); w.Apply(new State(),true); w.Mode(true);
        a=w.drops[0]; b=w.drops[1]; w.drops[2].y=1300;
        a.x=300; a.y=600; b.x=400; b.y=600; b.vx=b.vy=0; w.Speed(a,900,0);
        for(int i=0;i<60;i++) w.Step();
        Console.WriteLine("free hit: {0:F0} / {1:F0}",a.vx,b.vx);
        Require(b.vx>a.vx+20 && b.vx<650 && a.vx>0,"soft hit");
        // 一家带两家：两颗都到身后、互不相融，稳定跟着时不抖，猛地掉头会互相撞开。
        w=new Water{ax=400,ay=500,right=2560}; w.Resize(1);
        w.Apply(State.Demo(5,0),true); w.Mode(true); w.Apply(new State{links=w.data.links},false);
        for(int i=0;i<900;i++) w.Step();
        var hubs=w.drops.First(d=>w.data.links.All(l=>l.from==d.id || l.to==d.id));
        var tail=w.drops.Where(d=>d!=hubs).ToArray();
        w.Begin(hubs); start=hubs.x; level=hubs.y; double closest=99,shake=0; int hits=0;
        for(int i=1;i<=960;i++) {
            double t=i/120.0;
            w.Drag(t<3?start+300*t:start+900-900*Math.Abs(Math.Sin((t-3)*2)),level+(t<3?0:120*Math.Sin((t-3)*5)));
            double rx=tail[0].vx-tail[1].vx,ry=tail[0].vy-tail[1].vy;
            w.Step();
            double sep=Water.Len(tail[0].x-tail[1].x,tail[0].y-tail[1].y);
            closest=Math.Min(closest,sep);
            if(sep<41 && Water.Len(tail[0].vx-tail[1].vx-rx,tail[0].vy-tail[1].vy-ry)>30) hits++;
            if(i>240 && i<=360) {
                Require(tail.All(d=>d.x<hubs.x-15),"both behind");
                shake=Math.Max(shake,Water.Len(tail[0].vx-tail[1].vx,tail[0].vy-tail[1].vy));
            }
        }
        Console.WriteLine("star: closest {0:F1}, steady shake {1:F1}, hits {2}",closest,shake,hits);
        Require(closest>27 && shake<15 && hits>0,"star");
        w.Release(); for(int i=0;i<1200;i++) w.Step();
        Require(!w.Moving,"star rest");
        // 停靠时拖着撞，也要看得出被撞到。
        w=new Water{ax=500,ay=500,right=2560}; w.Resize(1); w.Apply(State.Demo(0,0),true); w.Mode(false);
        for(int i=0;i<300;i++) w.Step();
        a=w.drops[0]; b=w.drops[1]; w.Begin(a); start=a.x; level=a.y; double dent=0; bool felt=false;
        for(int i=1;i<=60;i++) {
            w.Drag(start+Math.Min(45,i*2.5),level); w.Step();
            dent=Math.Max(dent,Water.Len(b.m2,b.n2)); felt|=b.fish.ouch>0;
        }
        Console.WriteLine("docked hit: dent {0:F2}",dent);
        Require(dent>.1 && felt,"docked hit");
        w.Release(); for(int i=0;i<1800;i++) w.Step();
        Require(!w.Moving && w.drops.All(d=>Math.Abs(d.m2)<.01),"docked rest");
        Console.WriteLine("PASS trail behind, keep shape, star, docked hit");
        Console.WriteLine("PASS glue, drag, throw, momentum, triangles, split");
        foreach(bool free in new[]{false,true}) {
            w=new Water{ax=800,ay=400,right=2560};
            w.Resize(1); w.Apply(new State(),true); w.Mode(free);
            a=w.drops[0];
            Require(!w.Idle(11000,true,a.x+60,a.y),"near");
            a.wait=true; Require(!w.Idle(11000,true,0,0),"wait"); a.wait=false;
            Require(!w.Idle(9999,true,0,0) && w.Idle(1,true,0,0),"stay");
            w.Fold(true,true); Walk(w,1000,900);
            Require(!w.Moving && w.drops.All(d=>Math.Abs(d.x+1)<.2),"exposure");
            Require(!w.EdgeHover(100,1,w.column,false,301) && !w.EdgeHover(100,1,w.column,true,0) &&
                !w.EdgeHover(100,1,w.column,false,0) && !w.EdgeHover(99,1,w.column,false,0) && w.EdgeHover(1,1,w.column,false,0),"hover");
            w.Expand(false,0,0); Walk(w,900,900);
            Require(!w.Travel && w.free==free && w.drops.All(d=>d.x>=w.L && d.x<=w.R && Water.Len(d.x-w.X(d),d.y-w.Y(d))<8),"restore");
            Require(!w.Idle(1999,true,0,0) && w.Idle(1,true,0,0),"mouse stay");
            w.Fold(false,true); Walk(w,1200,900);
            Require(Math.Abs(a.x-2561)<.2,"right");
            w.Expand(true,2400,600); Walk(w,900,1400);
            Require(!w.Idle(3999,true,0,0) && w.Idle(1,true,0,0),"key stay");
            w.Fold(false,false); Walk(w,900,900);
            Require(Math.Abs(a.x-2547)<.2,"inside");
            w.Expand(true,100,400); Walk(w,1200,1400);
            Require(!w.Travel && a.x<150,"hotkey");
            w.Fold(true,false); w.Instant();
            w.Apply(State.Demo(6,0),false); Walk(w,900,900);
            Require(!w.Moving && w.drops[1].fade==0 && Math.Abs(w.drops[1].x-44)<.2 && a.fade==1,"pending");
            w.Apply(State.Demo(1,0),false); Walk(w,600,900);
            Require(w.OnlyBubbles && w.tucked,"bubbles");
            w.Apply(State.Demo(0,0),false); Walk(w,65,900);
            Require(a.x>3 && a.x<9,"peek");
            Walk(w,900,900); Require(!w.Moving && Math.Abs(a.x+1)<.2,"retract");
            w.Expand(false,0,0); w.Instant();
            Require(!w.Travel && w.drops.All(d=>d.fade==0),"instant");
        }
        Require(Parse("{\"x\":1,\"y\":2}").tuck,"legacy tuck");
        Require(Parse("{\"x\":1,\"y\":2}").size==1 && Parse("{\"x\":1,\"y\":2,\"size\":1.3}").size==1.3 && Parse("{\"x\":1,\"y\":2,\"size\":99}").size==1.6 && Parse("{\"x\":1,\"y\":2,\"tuck\":false,\"size\":\"错\"}").tuck==false,"size");
        Console.WriteLine("PASS idle, edges, hover, travel limits, free return, hotkey");
    }
    static void V4() {
        var w=new Water();
        w.Resize(1.5); w.Apply(State.Demo(0,0),true);
        var d=w.drops[0]; var f=d.fish;
        Require(f.name=="半月" && w.drops[1].fish.name=="折页" && w.drops[2].fish.name=="提灯小鱼" &&
            new Drop("deepseek").fish==null,"defaults");
        var bad=Parse("{\"x\":3,\"y\":2,\"free\":true,\"showFish\":42,\"fish\":{\"claude\":[],\"codex\":\"错\",\"antigravity\":null}}");
        Require(bad.free && bad.showFish && w.drops.All(a=>Fish.Choice(a.id,bad.fish)==a.fish.name),"bad fish");
        Require(Parse("{\"x\":3,\"y\":2,\"fish\":false,\"tuck\":false}").tuck==false,"bad map");
        var good=Parse("{\"x\":3,\"y\":2,\"showFish\":false,\"fish\":{\"claude\":\"慢白\"}}");
        Require(!good.showFish && Fish.Choice(d.id,good.fish)=="慢白","choice");
        foreach(var art in FishArt.All) {
            var a=w.drops.First(e=>e.id==art.provider);
            w.choices[a.id]=art.name; w.Choose();
            Require(a.fish.name==art.name && a.fish.parts.Length==art.shapes.Length &&
                a.fish.parts.All(p=>p.path.PointCount>0),"paths "+art.name);
            a.fish.Draw(a,1.5,0,0,false);
            Require(a.fish.pixels.Any(c=>c<0),"ink "+art.name);
        }
        Require(FishArt.All.Length==15,"art");
        w.choices.Clear(); w.Choose();
        w.ShowFish(false);
        Require(!w.Alarm(30) && !w.Moving,"hidden fish");
        w.ShowFish(true);
        w.Apply(State.Demo(1,0),false);
        for(int i=0;i<240;i++) w.Step();
        Require(d.bubbles.Any(b=>b.age==0) && f.angle<0,"mouth");
        w.Apply(State.Demo(6,0),false);
        for(int i=0;i<840;i++) w.Step();
        Require(Math.Abs(w.drops[1].fish.fold-.6)<.01 && !w.Moving,"wait rest");
        // 外接 AI 自己的画稿：来了就用，坏的当没有，撤了就收走
        string face=String.Join("",Face.Names.Select((n,i)=>"@"+n+"\neye|ink|fill|E -6 -2 "+(2+i*.1).ToString(CultureInfo.InvariantCulture)+" 3\nmouth|ink|s2.4|M -3 6 L 3 6\n"));
        string whale="@小鱼 小蓝\n"+String.Join("\n",FishArt.All[0].shapes);
        var mine=new State{providers=new[]{"claude","dsh"},art=new Dictionary<string,string>{{"dsh",face+whale},{"bad","@待机1\neye|ink"}}};
        w.Apply(mine,true);
        Require(FishArt.All.Length==16 && w.drops[1].fish.name=="小蓝" && w.drops[0].fish.name=="半月","own fish");
        w.Draw(w.drops);
        w.Apply(new State{providers=mine.providers,art=new Dictionary<string,string>()},true);
        Require(FishArt.All.Length==15 && w.drops[1].fish==null,"own fish gone");
        w.Apply(State.Demo(0,0),true);
        Console.WriteLine("PASS 15 fish, paths, defaults, settings, selection");
        var s=State.Demo(0,0);
        var hour=s.quotas[0];
        hour.usedPct=100; w.Apply(s,true); Require(d.dry && d.target==0,"hour");
        hour.resetsAt=1; w.Apply(s,true); Require(!d.dry,"expired");
        hour.resetsAt=null; hour.usedPct=null; w.Apply(s,true); Require(!d.dry && d.unknown,"unknown");
        hour.usedPct=10;
        var week=new Quota{provider=d.id,pool="test/10080m",usedPct=100};
        s.quotas=s.quotas.Concat(new[]{week}).ToArray();
        w.Apply(s,true); Require(d.dry && d.target==0,"week");
        week.resetsAt=1; w.Apply(s,true); Require(!d.dry,"expired week");
        week.resetsAt=null; w.Apply(s,true);
        s.offline=true; w.Apply(s,true); Require(!d.dry && !w.Moving,"offline");
        s.offline=false; w.Apply(s,true);
        week.usedPct=50; w.Apply(s,false);
        Require(f.done>1.3,"recovery");
        for(int i=0;i<600;i++) w.Step();
        Require(!d.dry && !f.stranded && f.done==0 && d.level>.89 && !w.Moving,"refill");
        w.Apply(State.Demo(9,0),false);
        for(int i=0;i<120 && d.level>=.08;i++) {
            Require(!f.stranded,"early jump"); w.Step();
        }
        Require(f.stranded && d.level<.08,"water line");
        w.animateFish=false; w.Apply(State.Demo(9,0),true);
        Require(!w.Moving && f.stranded && f.air==0 && f.jumps==0,"static");
        w.animateFish=true; w.Fold(true,true);
        for(int i=0;i<900;i++) w.Step();
        Require(!w.Moving && !w.Alarm(40) && !w.Touch(d),"fold");
        w.DisposeFish();
        Console.WriteLine("PASS hour, week, expiry, unknown, offline, refill, motion, tuck");
        foreach(int scene in new[]{0,9}) {
            w=new Water(); w.Resize(1.5); w.Apply(State.Demo(scene,0),true);
            int asleep=0,count=0;
            for(int i=0;i<72000;i++) {
                if(i%180==0) w.Alarm(1.5);
                bool moving=w.Moving;
                if(moving) w.Step();
                if(scene==0 || w.drops.All(a=>a.fish.groups>=4)) {
                    count++; if(!moving) asleep++;
                }
                foreach(var a in w.drops) {
                    f=a.fish;
                    Require(Water.Len(f.x,f.y)<=9.0001 && Math.Abs(f.angle+f.spin)<500 && Math.Abs(f.vx)+Math.Abs(f.vy)<1000,"finite");
                    if(!moving && i>0) continue;
                    f.Draw(a,1.5,0,0,false);
                    for(int k=0;k<f.pixels.Length;k++) if((uint)f.pixels[k]>>24==255) {
                        double x=(f.left+k%f.size+.5)/1.5-a.x,y=(f.top+k/f.size+.5)/1.5-a.y;
                        Require(x*x+y*y<=400,"glass "+f.name+" "+i);
                    }
                }
            }
            double ratio=100.0*asleep/count;
            Console.WriteLine("600 s {0}: {1:F2}% stopped",scene==0?"idle":"dry after four groups",ratio);
            Require(count>60000 && ratio>=(scene==0?60:80),"timer");
            if(scene==9) {
                for(int i=0;i<1200 && w.Moving;i++) w.Step();
                Require(!w.Moving,"dry rest");
                Require(w.Touch(w.drops[0]) && w.Moving,"touch");
            }
            w.DisposeFish();
        }
        Console.WriteLine("PASS glass, finite poses, sleep, touch");
    }
    static int Selftest() {
        {   // 左屏右缘点开的菜单不许跑到右屏，子菜单朝左开
            var area=new Rectangle(0,0,1920,1040);
            Require(Overlay.Spot(area,new Rectangle(1915,500,200,300),Rectangle.Empty)==new Point(1720,500),"menu stays");
            Require(Overlay.Spot(area,new Rectangle(1918,600,150,100),new Rectangle(1720,500,200,300))==new Point(1570,600),"submenu flips");
            Require(Overlay.Spot(area,new Rectangle(300,1000,200,300),Rectangle.Empty)==new Point(300,740),"menu bottom");
            Require(Overlay.Spot(new Rectangle(1920,0,1920,1080),new Rectangle(1800,100,150,100),new Rectangle(1925,100,200,300))==new Point(2125,100),"submenu right");
        }
        using(var board=new Board()) { // 收着时藏过再出来，展开后整块都要能右键
            var dots=new Water{ax=300,ay=300,right=2560}; dots.Resize(1); dots.Apply(State.Demo(0,0),true);
            foreach(int count in new[]{1,2}) {
                var small=State.Demo(3,0);
                small.providers=small.providers.Skip(3-count).ToArray();
                dots.Apply(small,true);
                Require(dots.drops.Length==count && dots.data.links.Length==count-1,"members");
                foreach(bool free in new[]{true,false}) {
                    dots.Mode(free); dots.Layout(free);
                    dots.Fold(true,true); Walk(dots,60,2000);
                    dots.Expand(false,0,0); dots.Instant();
                    for(int step=0;step<5;step++) {
                        dots.Step();
                        foreach(var part in dots.Boards()) dots.Draw(part);
                        Require(dots.drops.All(d=>Math.Abs(d.x)<10000 && Math.Abs(d.y)<10000),"finite");
                    }
                }
            }
            dots.Apply(State.Demo(0,0),true);
            foreach(int count in new[]{3,1,3}) {
                board.Hide();
                board.Present(dots,dots.Draw(dots.drops.Take(1).ToArray()));
                board.Present(dots,dots.Draw(dots.drops.Take(count).ToArray()));
                Native.Box real; Native.GetWindowRect(board.Handle,out real);
                Require(board.ClientSize==new Size(real.right-real.left,real.bottom-real.top) && board.Left==real.left && board.Top==real.top,"right click area");
            }
            dots.DisposeFish();
        }
        try {
            CardChecks.Run(null);
            var w=new Water(); w.Resize(1); w.Apply(new State{offline=true},true);
            var a=w.drops[0]; var b=w.drops[1]; var c=w.drops[2];
            w.Mode(true); a.x=20; b.x=2540; c.x=1250; c.y=500;
            w.Apply(State.Demo(2,0),false);
            int ticks=0;
            while(Water.Len(a.x-b.x,a.y-b.y)>40 && ticks<600) {
                double x=a.x,y=a.y,u=b.x,v=b.y;
                w.Step(); ticks++;
                Require(Water.Len(a.x-x,a.y-y)<=8 && Water.Len(b.x-u,b.y-v)<=8,"step");
            }
            Require(ticks>=180 && ticks<600,"merge");
            Console.WriteLine("PASS merge {0:F3} s",ticks/120.0);
            w.Apply(new State{offline=true},false);
            w.Speed(c,4000,3000); Require(Math.Abs(Water.Len(c.vx,c.vy)-Water.Top)<.01,"speed");
            for(int i=0;i<960;i++) {
                w.Step();
                Require(w.drops.All(d=>d.x>=w.L && d.x<=w.R && d.y>=w.T && d.y<=w.B),"bounds");
            }
            Require(w.drops.All(d=>d.vx==0 && d.vy==0),"stop");
            Require(w.Boards().Count()==3,"boards");
            double before=c.x; w.Mode(false); Require(c.x==before,"snap"); w.Step();
            Require(Water.Len(c.x-before,0)<=8,"return");
            Console.WriteLine("PASS throw, walls, friction, docking");
            w.Apply(w.data,true);
            w.Apply(new State{offline=true},false);
            Require(!w.Moving,"idle");
            w.Mode(true);
            w.Sweep(a.x-30,a.y,35,0,.03);
            double first=a.vx;
            w.Sweep(a.x+5,a.y,20,0,.03);
            Require(first>400 && first==a.vx,"sweep");
            w.Mode(false); w.Apply(w.data,true);
            Console.WriteLine("PASS idle and sweep");
            w.Begin(a); w.Drag(w.X(b),w.Y(b)); Require(b.cell.X==0 && a.cell.X==1,"swap");
            w.Cancel(); Require(a.cell.X==0 && b.cell.X==1,"cancel");
            foreach(var p in new[]{new Point(0,1),new Point(1,1)}) {
                w.Begin(c); w.Drag(w.ax+p.X*53,w.ay+p.Y*53); w.Release(); Require(c.cell==p,"triangle");
                Point q=p.X==0?new Point(0,2):new Point(2,2);
                w.Begin(b); w.Drag(w.ax+q.X*53,w.ay+q.Y*53); w.Release(); Require(b.cell==q,"line");
                w.Begin(c); w.Drag(-9999,9999); Require(Water.Connected(w.drops.Select(d=>d.cell)),"connected"); w.Cancel();
                w.Layout(false);
            }
            w.Begin(b); w.Drag(w.ax+53,w.ay+53); w.Release();
            w.Begin(c); w.Drag(w.ax+106,w.ay+106); w.Release();
            Require(c.cell==new Point(2,2) && b.cell==new Point(1,1),"diagonal");
            w.Layout(false);
            w.Apply(new State{links=new[]{new Link{from=a.id,to=b.id}}},false);
            Require(Water.Len(c.tx-a.tx,c.ty-a.ty)>=45.99 && Water.Len(c.tx-b.tx,c.ty-b.ty)>=45.99,"clearance");
            Console.WriteLine("PASS cells, swap, cancel, clearance");
            Require(new Quota{resetsAt=long.MaxValue}.Reset==DateTime.MaxValue && Parse("{").x==null &&
                Parse("{\"x\":1,\"y\":2,\"cells\":{}}").cells==null,"invalid");
            var subset=Parse(@"{""x"":1,""y"":2,""cells"":{""codex"":[0,0],""other"":false}}");
            Require(subset.cells.Count==1 && subset.cells.ContainsKey("codex"),"subset");
            var other=Parse(@"{""x"":1,""y"":2,""cells"":{""codex"":[0,0],""qwen"":[1,0],""Bad Id"":[2,0]}}");
            Require(other.cells.Count==2 && other.cells.ContainsKey("qwen"),"other agents");
            w.Apply(new State{providers=new[]{"codex","qwen"},agents=new[]{new Agent{id="qwen",name="Qwen Code",color=0x123456}}},true);
            Require(w.drops[1].name=="Qwen Code" && w.drops[1].color==0x123456 && w.drops[1].unknown,"agent name");
            w.Apply(new State(),true); w.Layout(false);
            var bad=Parse(@"{""x"":1,""y"":2,""animate"":false,""cells"":{""codex"":[99,0]}}");
            Require(bad.cells==null && bad.x==1 && bad.y==2 && !bad.animate,"bad cells");
            var settings=new Settings{x=1,y=2,cells=w.Cells(),free=true};
            settings.tuck=false;
            var parsed=Parse(new JavaScriptSerializer().Serialize(settings));
            Require(parsed.free && !parsed.tuck,"roundtrip");
            Console.WriteLine("PASS invalid timestamp and settings");
            var dice=new Random(7); double worst=0,longest=0;
            for(int round=0;round<60;round++) {
                w=new Water(); w.Resize(1); w.Apply(round%3==0?State.Demo(2,0):State.Demo(0,0),true); w.Mode(true);
                // 三颗挤在墙角，同时乱甩，还有一颗被拖着往里顶。
                foreach(var d in w.drops) { d.x=20+dice.Next(60); d.y=33+dice.Next(60); w.Speed(d,dice.Next(-2400,2400),dice.Next(-2400,2400)); }
                double stuck=0;
                if(round%2==0) w.Begin(w.drops[round%3]);
                for(int i=0;i<600;i++) {
                    if(round%2==0 && i<240) w.Drag(20+dice.Next(200),33+dice.Next(200));
                    if(round%2==0 && i==240) w.Release();
                    w.Step();
                    Require(w.drops.All(d=>Math.Abs(d.m2)<=.24 && Math.Abs(d.n2)<=.24 && Math.Abs(d.m3)<=.06 && !Double.IsNaN(d.x)),"shape");
                    bool over=false;
                    for(int n=0;n<3;n++) for(int m=0;m<n;m++) {
                        var d=w.drops[n]; var q=w.drops[m];
                        if(d.joined && q.joined || d==w.held || q==w.held) continue;
                        double r=Water.Len(d.x-q.x,d.y-q.y);
                        if(r<34) { over=true; if(i>300) worst=Math.Max(worst,40-r); }
                    }
                    stuck=over?stuck+1:0; longest=Math.Max(longest,stuck);
                }
            }
            Console.WriteLine("jam: longest overlap {0:F2} s, late depth {1:F1}",longest/120,worst);
            Require(longest<60 && worst<8,"jam");
            Console.WriteLine("PASS jam in corner");
            V3();
            V4();
            Face.Test(Require);
            Require(Parse("{\"x\":3,\"y\":2,\"inside\":\"face\",\"showFish\":false}").inside=="face" &&
                Parse("{\"x\":3,\"y\":2,\"inside\":\"bad\",\"showFish\":false}").inside=="fish","face settings");
            Require(Parse("{\"showFish\":false,\"x\":1,\"y\":2}").inside=="none" && Parse("{\"inside\":[],\"x\":1,\"y\":2}").inside=="fish","inside");
            return 0;
        } catch(Exception e) { Console.WriteLine("FAIL "+e.Message); return 1; }
    }
    static void Offline(string folder,bool bench) {
        var w=new Water(); w.Resize(1.5);
        if(bench) {
            foreach(bool faces in new[]{false,true})
            foreach(bool free in new[]{false,true}) {
                w.Inside(faces?"face":"fish");
                w.Apply(State.Demo(free?0:3,0),true); w.Mode(free);
                if(free) for(int i=0;i<3;i++) { w.drops[i].x=200+500*i; w.drops[i].vx=120; }
                for(int i=0;i<180;i++) w.Step();
                foreach(var part in w.Boards()) w.Draw(part);
                var watch=Stopwatch.StartNew();
                for(int i=0;i<600;i++) {
                    if(free && i%120==0) foreach(var d in w.drops) w.Speed(d,100,20);
                    for(int n=0;n<4;n++) w.Step();
                    foreach(var part in w.Boards()) w.Draw(part);
                }
                Console.WriteLine("{0} 150% DPI, 600 frames, {1:F3} ms/frame",(faces?"face ":"")+(free?"free separated":"docked linked"),watch.Elapsed.TotalMilliseconds/600);
            }
            w.DisposeFish();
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
                w.Draw(w.drops);
                using(var bmp=w.Image()) bmp.Save(Path.Combine(folder,State.Scenes[i]+"-"+n+".png"),ImageFormat.Png);
            }
            w.DisposeFish();
        }
        foreach(string name in new[]{"一列","三角","托盘露出","撞墙压扁"}) {
            w=new Water(); w.Resize(1.5); w.Apply(State.Demo(0,0),true);
            if(name=="一列") w.Layout(true);
            if(name=="三角") w.drops[2].cell=new Point(0,1);
            w.Fit(); w.Apply(w.data,true);
            if(name=="托盘露出") w.glow=1;
            if(name=="撞墙压扁") { w.Mode(true); w.drops[0].x=w.L; w.drops[0].vx=-600; for(int j=0;j<10;j++) w.Step(); }
            w.Draw(w.drops);
            using(var bmp=w.Image()) bmp.Save(Path.Combine(folder,name+".png"),ImageFormat.Png);
            w.DisposeFish();
        }
        for(int n=0;n<6;n++) { // 斜着撞上去的连续画面
            w=new Water{ax=300,ay=300,right=2560}; w.Resize(2); w.Apply(State.Demo(0,0),true); w.Mode(true);
            var hit=w.drops[1]; w.drops[2].y=1300;
            w.drops[0].x=560; w.drops[0].y=560; hit.x=600; hit.y=590; w.Speed(w.drops[0],620,465);
            for(int j=0;j<2+n*5;j++) w.Step();
            using(var image=new Bitmap(400,340)) using(var g=Graphics.FromImage(image)) {
                g.Clear(Color.FromArgb(31,31,29));
                foreach(var board in w.Boards()) { var pos=w.Draw(board); using(var layer=w.Image()) g.DrawImage(layer,pos.X-1080,pos.Y-1060); }
                image.Save(Path.Combine(folder,"撞击-"+n+".png"));
            }
        }
        foreach(int scene in new[]{3,5}) { // 一串跟着走；一家带两家
            w=new Water{ax=400,ay=500,right=2560}; w.Resize(2);
            w.Apply(State.Demo(scene,0),true); w.Mode(true);
            for(int j=0;j<900;j++) w.Step();
            var lead=w.drops.OrderByDescending(d=>w.data.links.Count(l=>l.from==d.id)).First();
            w.Begin(lead);
            for(int j=1;j<=360;j++) { w.Drag(400+2*j,500); w.Step(); }
            w.Draw(w.Boards().First());
            using(var bmp=w.Image()) bmp.Save(Path.Combine(folder,scene==3?"跟成一串.png":"带着两家.png"));
        }
        foreach(int scene in new[]{0,1,2,6,-1}) {
            w=Pair(); w.Resize(1.5);
            if(scene<0) {
                w.drops[2].y=1300; w.Begin(w.drops[1]); w.Drag(900,500);
                for(int j=0;j<15;j++) w.Step();
            } else {
                w.Fold(true,true); w.Apply(State.Demo(scene,0),false);
                for(int j=0;j<600;j++) w.Step();
            }
            var part=scene<0?w.drops.Take(2).ToArray():w.drops;
            w.Draw(part);
            string label=scene<0?"粘住拉长":"收起-"+State.Scenes[scene];
            using(var bmp=w.Image()) {
                if(scene>=0) {
                    using(var image=new Bitmap((int)(120*w.Scale),(int)(128*w.Scale)))
                    using(var g=Graphics.FromImage(image)) {
                        g.Clear(Color.FromArgb(32,34,38));
                        g.SetClip(new Rectangle((int)(40*w.Scale),0,image.Width,image.Height));
                        foreach(var board in w.Boards()) {
                            var pos=w.Draw(board);
                            using(var layer=w.Image())
                            using(var attrs=new ImageAttributes()) {
                                attrs.SetColorMatrix(new ColorMatrix{Matrix33=w.boardAlpha/255f});
                                int x=(int)(40*w.Scale)+pos.X;
                                int y=pos.Y-(int)((w.column-64)*w.Scale);
                                g.DrawImage(layer,new Rectangle(x,y,layer.Width,layer.Height),0,0,layer.Width,layer.Height,GraphicsUnit.Pixel,attrs);
                            }
                        }
                        image.Save(Path.Combine(folder,label+".png"),ImageFormat.Png);
                    }
                } else bmp.Save(Path.Combine(folder,label+".png"),ImageFormat.Png);
            }
            w.DisposeFish();
        }
        foreach(var art in FishArt.All) {
            w=new Water(); w.Resize(3);
            w.choices[art.provider]=art.name;
            w.Apply(new State{providers=new[]{art.provider},quotas=State.Demo(0,0).quotas},true);
            w.Draw(w.drops);
            using(var bmp=w.Image()) bmp.Save(Path.Combine(folder,"小鱼-"+art.name+".png"),ImageFormat.Png);
            if(art.name!=Fish.Default(art.provider)) { w.DisposeFish(); continue; }
            w.Apply(new State{providers=new[]{art.provider},quotas=State.Demo(9,0).quotas},true);
            var a=w.drops.First(d=>d.id==art.provider);
            foreach(string pose in new[]{"空中","落地","喘气"}) {
                for(int i=0;i<900;i++) {
                    w.Step();
                    var f=a.fish;
                    if(pose=="空中"?f.air>0 && f.air<=f.duration*.48:pose=="落地"?f.land>.12 && f.land<.14:f.rest>1 && f.rest<2.2 && f.land==0) break;
                }
                w.Draw(new[]{a});
                using(var bmp=w.Image()) bmp.Save(Path.Combine(folder,"搁浅-"+art.name+"-"+pose+".png"),ImageFormat.Png);
            }
            w.DisposeFish();
        }
        w=new Water(); w.Resize(2); w.Apply(State.Demo(0,0),true);
        w.Begin(w.drops[0]); w.Drag(w.ax+110,w.ay+40);
        for(int i=0;i<12;i++) w.Step();
        w.Draw(w.drops);
        using(var bmp=w.Image()) bmp.Save(Path.Combine(folder,"拖动惯性.png"),ImageFormat.Png);
        w.DisposeFish();
        Face.Frames(folder);
        Names(folder);
        using(var form=new Overlay("http://127.0.0.1:1/",Path.Combine(folder,"没有.json"),true)) {
            var menu=form.ContextMenuStrip;
            Action<ToolStripDropDown,string> shot=(m,name)=>{
                m.CreateControl(); m.PerformLayout(); m.Size=m.GetPreferredSize(Size.Empty);
                using(var bmp=new Bitmap(m.Width,m.Height)) { m.DrawToBitmap(bmp,new Rectangle(Point.Empty,m.Size)); bmp.Save(Path.Combine(folder,name),ImageFormat.Png); }
            };
            menu.Items[0].Select(); ((ToolStripMenuItem)menu.Items[2]).Checked=true; ((ToolStripMenuItem)menu.Items[5]).Checked=true;
            foreach(ToolStripItem i in menu.Items) if(i is ToolStripMenuItem && i.Text=="") i.Text="播放演示";
            shot(menu,"菜单.png");
            shot(menu.Items.OfType<ToolStripMenuItem>().First(i=>i.HasDropDownItems).DropDown,"菜单-水滴里.png");
        }
        Console.WriteLine("{0} PNG",48+State.Scenes.Length*3+4+5+FishArt.All.Length+9+1+8);
    }
    // 窗口说停、或者窗口没了，水滴也走
    static void Follow(Form form,string stop,int parent) {
        var waits=new List<WaitHandle>();
        Process boss=null;
        try { if(stop!=null) waits.Add(EventWaitHandle.OpenExisting(stop)); } catch(WaitHandleCannotBeOpenedException) { Environment.Exit(0); }
        try {
            if(parent!=0) { boss=Process.GetProcessById(parent); waits.Add(new ManualResetEvent(false){SafeWaitHandle=new Microsoft.Win32.SafeHandles.SafeWaitHandle(boss.Handle,false)}); }
        } catch(ArgumentException) { Environment.Exit(0); } catch(InvalidOperationException) { Environment.Exit(0); } catch(System.ComponentModel.Win32Exception) { Environment.Exit(0); } // 刚好退了
        var handle=form.Handle;
        var thread=new Thread(delegate() {
            WaitHandle.WaitAny(waits.ToArray());
            GC.KeepAlive(boss); // 句柄是借它的，等完之前不能被回收
            try { form.BeginInvoke(new Action(form.Close)); } catch(InvalidOperationException) {}
            Thread.Sleep(3000); Environment.Exit(0);
        });
        thread.IsBackground=true; thread.Start();
    }
    [STAThread]
    static int Main(string[] args) {
        string url="http://127.0.0.1:4777/";
        string config=null,frames=null,stop=null;
        int parent=0;
        root=AppDomain.CurrentDomain.BaseDirectory;
        if(!Directory.Exists(Path.Combine(root,"server"))) root=Path.GetFullPath(Path.Combine(root,".."));
        home=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),".ai-hub");
        bool bench=false,demo=false;
        for(int i=0;i<args.Length;i++) {
            switch(args[i]) {
                case "--names": Names(args[++i]); return 0;
                case "--art": Face.Sheet(args[++i],args[++i]); return 0; // 看一份外来画稿：39 张脸两种大小，再加小鱼
                case "--cards": CardChecks.Run(args[++i]); return 0;
                case "--frames": frames=args[++i]; break;
                case "--selftest": return Selftest();
                case "--bench": bench=true; break;
                case "--demo": demo=true; break;
                case "--config": config=Path.GetFullPath(args[++i]); break;
                case "--home": home=Path.GetFullPath(args[++i]).TrimEnd('\\'); break;
                case "--parent": parent=int.Parse(args[++i]); break;
                case "--stop": stop=args[++i]; break;
                case "--url": url=new Uri(args[++i]).AbsoluteUri.TrimEnd('/')+"/"; break;
                default: return 2;
            }
        }
        if(bench || frames!=null) { Offline(frames,bench); return 0; }
        bool first;
        L.Load(root,home);
        Environment.SetEnvironmentVariable("AI_HUB_HOME",home); // 助手读同一份数据
        using(var mutex=new Mutex(true,@"Local\AIHubDrops"+home.ToLowerInvariant().Replace('\\','/'),out first)) {
            if(!first) return 0;
            Dpi();
            Application.EnableVisualStyles();
            var form=new Overlay(url,config??Path.Combine(home,"overlay.json"),demo);
            if(stop!=null || parent!=0) Follow(form,stop,parent);
            Application.Run(form);
        }
        return exit;
    }
}
