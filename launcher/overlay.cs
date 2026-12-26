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
    public DateTime Reset { get { try { return new DateTime(1970,1,1,0,0,0,DateTimeKind.Utc).AddMilliseconds(resetsAt ?? 0).ToLocalTime(); } catch(ArgumentOutOfRangeException) { return DateTime.MaxValue; } } }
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
    public Point cell; public double lag; public bool joined,swept;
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
    public double ax=62,ay=45,L=20,R=2540,T=33,B=1420;
    public bool free,block;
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
        if(!free) {
            double dx=Limit(0,L-drops.Min(d=>d.tx),R-drops.Max(d=>d.tx));
            double dy=Limit(0,T-drops.Min(d=>d.ty),B-drops.Max(d=>d.ty));
            if(dx!=0 || dy!=0) { ax+=dx; ay+=dy; Arrange(); }
        }
        Wake(2);
    }
    double savedX,savedY;
    Dictionary<string,int[]> saved;
    public void Begin(Drop d) {
        saved=Cells(); savedX=ax; savedY=ay; held=d; block=d==null;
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
        ax*=f; ay*=f; savedX*=f; savedY*=f; hx*=f; hy*=f; centerX*=f; centerY*=f;
        foreach(var d in drops) { d.x*=f; d.y*=f; d.vx*=f; d.vy*=f; d.lag*=f; }
        Arrange(); Wake(2);
    }
    public void Mode(bool on) {
        free=on; hasCenter=false; Arrange(); Wake(4);
    }
    public void Speed(Drop d,double x,double y) {
        double f=900/Math.Max(900,Len(x,y)); d.vx=x*f; d.vy=y*f;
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
        if(held!=null) Speed(held,held.vx,held.vy);
        held=null; block=false; Arrange(); Wake(3.6);
    }
    public bool Moving {
        get {
            return settle>0 || block || held!=null || drops.Any(d=>d.busy || d.wait || d.bubbles.Count>0 ||
                Len(d.vx,d.vy)>.15 || ((!free || d.joined) && Len(d.x-d.tx,d.y-d.ty)>.1));
        }
    }
    public void Apply(State s,bool snap) {
        var old=drops;
        var ids=s.offline && old.Length>0 ? old.Select(d=>d.id).ToArray() : s.providers;
        drops=ids.Distinct().Select(id=>old.FirstOrDefault(d=>d.id==id) ?? new Drop(id)).ToArray();
        if(held!=null && !drops.Contains(held)) held=null;
        bool change=data==null || data.offline!=s.offline || !old.SequenceEqual(drops) ||
            !data.links.Select(l=>l.from+":"+l.to).OrderBy(a=>a).SequenceEqual(s.links.Select(l=>l.from+":"+l.to).OrderBy(a=>a));
        data=s;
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
            if(!free && held==null && !block && old.Length>0) Fit();
            else Arrange();
        }
        for(int i=0;i<drops.Length;i++) {
            Drop d=drops[i];
            d.hour=s.quotas.FirstOrDefault(q=>q.provider==d.id && q.usedPct.HasValue && q.pool.EndsWith("/300m"));
            d.week=s.quotas.FirstOrDefault(q=>q.provider==d.id && q.usedPct.HasValue && q.pool.EndsWith("/10080m"));
            var q1=d.hour??d.week;
            bool active=s.running.Any(r=>r.provider==d.id);
            bool waiting=s.pending.Any(r=>r.provider==d.id);
            change|=d.unknown!=(q1==null) || d.busy!=active || d.wait!=waiting;
            d.unknown=q1==null;
            double goal=q1==null ? .6:q1.Left*.01;
            if(goal!=d.target) { change=true; d.start=d.level; d.target=goal; d.ease=0; }
            if(d.busy && !active && !s.offline) { d.Push(d.x,110); d.v2+=2.2; } // 做完，晃一下
            d.busy=active;
            d.wait=waiting;
            if(snap || !old.Contains(d)) {
                if(snap && (!free || d.joined)) { d.x=d.tx; d.y=d.ty; }
                d.start=goal; d.level=goal; d.ease=1; d.talk=active?1:0;
                d.vx=d.vy=d.m2=d.m3=d.v2=d.v3=0;
                d.bubbles.Clear(); Array.Clear(d.h,0,24); Array.Clear(d.v,0,24);
                if(active && snap) d.bubbles.Add(new Bubble{x=0,y=14,r=1.6,size=2});
            }
        }
        if(snap) settle=0; else if(change) Wake(3.6);
    }
    double centerX,centerY; bool hasCenter;
    public void Arrange() {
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
    void Collide(Drop d,Drop e) {
        if(d.joined && e.joined) return;
        double x=d.x-e.x,y=d.y-e.y,r=Len(x,y);
        if(r>=40) return;
        if(r<.0001) { x=1; y=0; } else { x/=r; y/=r; }
        double a=d==held?0:1,b=e==held?0:1;
        // 路上挡住团心的第三颗需要从侧面绕开。
        if(d.joined!=e.joined && held==null) {
            var member=d.joined?d:e;
            var other=d.joined?e:d;
            double dx=member.tx-member.x,dy=member.ty-member.y,len=Len(dx,dy);
            if(len>40 && Math.Abs((other.x-member.x)*dy-(other.y-member.y)*dx)<12*len) {
                double side=dy>0 || dy==0 && dx>0?1:-1;
                Speed(other,other.vx-side*dy*90/len,other.vy+side*dx*90/len);
            }
        }
        double impulse=Math.Max(0,-1.8*((d.vx-e.vx)*x+(d.vy-e.vy)*y)/(a+b));
        double push=Math.Min(40-r,2)/(a+b);
        d.x+=a*x*push; d.y+=a*y*push; e.x-=b*x*push; e.y-=b*y*push;
        if(a>0) Speed(d,d.vx+x*impulse,d.vy+y*impulse);
        if(b>0) Speed(e,e.vx-x*impulse,e.vy-y*impulse);
        if(impulse>5) { d.v2+=.9; e.v2+=.9; d.v3+=.7; e.v3-=.7; }
    }
    const double dt=1.0/120;
    public void Step() {
        time+=dt; settle-=dt; glow+=((!free && (near || block || held!=null)?1:0)-glow)*dt*10;
        for(int i=0;i<drops.Length;i++) {
            Drop d=drops[i];
            bool join=d.joined;
            double k=join?30:40,c=join?8.2:9;
            double gx=d.tx,gy=d.ty;
            if(d==held) { // 紧跟手指，跑得快时顺着方向拉长一点
                gx=hx; gy=hy; k=520; c=38;
                d.v2+=Math.Max(-1,Math.Min(1,(Math.Abs(d.vx)-Math.Abs(d.vy))/500))*20*dt;
            } else if(block) { k=520; c=38; }
            else if(held!=null) { k=120; c=17; }
            double range=Len(gx-d.x,gy-d.y);
            if(free && !d.joined && d!=held) {
                double f=Len(d.vx,d.vy)<3?0:Math.Exp(-.9*dt);
                d.vx*=f; d.vy*=f;
            } else if(range>70 && d!=held && !block) {
                double f=Math.Min(520/range,3.2);
                        d.vx+=((gx-d.x)*f-d.vx)*5*dt;
                        d.vy+=((gy-d.y)*f-d.vy)*5*dt;
            } else {
                    d.vx+=((gx-d.x)*k-d.vx*c)*dt;
                    d.vy+=((gy-d.y)*k-d.vy*c)*dt;
            }
            if(d!=held) Speed(d,d.vx,d.vy);
            d.x+=d.vx*dt; d.y+=d.vy*dt;
            d.stir+=((d.busy?1:0)-d.stir)*dt*2;
            d.talk+=((d.busy?1:0)-d.talk)*dt*3;
            d.ease=Math.Min(1,d.ease+dt/.8);
            d.level=d.start+(d.target-d.start)*d.ease*d.ease*(3-2*d.ease);
            d.v2+=(-190*d.m2-3.4*d.v2)*dt; d.m2+=d.v2*dt;
            d.v3+=(-420*d.m3-4.6*d.v3)*dt; d.m3+=d.v3*dt;
            d.lag+=(d.vx-d.lag)*4*dt;
            double force=Math.Sin(time*2.1+i*1.7)*(4+15*d.stir)-Limit(d.vx-d.lag,-250,250)*1.2;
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
                if(!free && dist>0 && dist<41 && dist>=41+(dx*(d.vx-e.vx)+dy*(d.vy-e.vy))*dt/dist) {
                    d.v2+=.9; e.v2+=.9; d.v3+=.7; e.v3-=.7;
                    d.Push(d.x-dx/2,-18); e.Push(e.x+dx/2,-18);
                }
            }
        }
        if(free) {
            for(int i=0;i<drops.Length;i++) for(int j=0;j<i;j++) Collide(drops[i],drops[j]);
            foreach(var d in drops) Wall(d);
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
    public double ox,oy;
    public IEnumerable<Drop[]> Boards() {
        if(!free) { yield return drops; yield break; }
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
        return new Point((int)Math.Round((d.x-ox)*Scale),(int)Math.Round((d.y-oy-27+1.4*Math.Sin(time*2))*Scale));
    }
    public Point Draw(Drop[] part) {
        double a=part.Min(d=>d.x),b=part.Min(d=>d.y),c=part.Max(d=>d.x),f=part.Max(d=>d.y);
        if(!free) {
            a=Math.Min(a,drops.Min(d=>X(d))); b=Math.Min(b,drops.Min(d=>Y(d)));
            c=Math.Max(c,drops.Max(d=>X(d))); f=Math.Max(f,drops.Max(d=>Y(d)));
        }
        ox=Math.Floor((a-34)*Scale)/Scale;
        oy=Math.Floor((b-34)*Scale)/Scale;
        Point pos=new Point((int)Math.Round(ox*Scale),(int)Math.Round(oy*Scale));
        W=(int)Math.Ceiling((c-a+68)*Scale); H=(int)Math.Ceiling((f-b+68)*Scale);
        if(pixels==null || pixels.Length!=W*H) pixels=new int[W*H]; else Array.Clear(pixels,0,pixels.Length);
        if(!free) Tray();
        foreach(var d in part) if(!d.joined && d!=held) Paint(new[]{d});
        Paint(part.Where(d=>d.joined).ToArray());
        if(part.Contains(held) && !held.joined) Paint(new[]{held});
        foreach(var d in part) if(d.wait) {
            Point p=Bead(d);
            for(int y=Math.Max(0,p.Y-(int)(4*Scale));y<=Math.Min(H-1,p.Y+4*Scale);y++)
            for(int x=Math.Max(0,p.X-(int)(4*Scale));x<=Math.Min(W-1,p.X+4*Scale);x++) {
                double opacity=Clamp(3.2*Scale+.5-Math.Sqrt((x-p.X)*(x-p.X)+(y-p.Y)*(y-p.Y)));
                if(opacity>0) Over(y*W+x,Pack(242,193,78,opacity));
            }
        }
        return pos;
    }
    void Paint(Drop[] group) {
        if(group.Length==0) return;
        double z=Scale;
        int left=Math.Max(0,(int)((group.Min(d=>d.x)-ox-25)*z)),right=Math.Min(W,(int)((group.Max(d=>d.x)-ox+25)*z+1));
        int top=Math.Max(0,(int)((group.Min(d=>d.y)-oy-25)*z)),bottom=Math.Min(H,(int)((group.Max(d=>d.y)-oy+25)*z+1));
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
    public volatile bool paused,closing;
    Process child;
    public void Stop() {
        closing=true;
        lock(this) if(child!=null) try { child.StandardInput.Close(); } catch(IOException) {} catch(InvalidOperationException) {}
    }
    public Feed(string address) { url=address; }
    // 每秒向助手要一次；助手是只读的，这边一退出它也跟着退。
    public void Listen(Action<State> send) {
        string script=Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"server","overlay.mjs"),previous=null;
        while(!closing) {
            try {
                var info=new ProcessStartInfo("node","--no-warnings \""+script+"\" "+url){UseShellExecute=false,CreateNoWindow=true,
                    RedirectStandardInput=true,RedirectStandardOutput=true,StandardOutputEncoding=System.Text.Encoding.UTF8};
                using(var node=Process.Start(info)) {
                    try {
                        lock(this) child=node;
                        while(!closing) {
                            if(!paused) {
                                node.StandardInput.WriteLine();
                                var line=node.StandardOutput.ReadLineAsync();
                                if(!line.Wait(10000)) break;
                                string json=line.Result;
                                if(json==null) break;
                                if(json!=previous) send(new JavaScriptSerializer().Deserialize<State>(json));
                                previous=json;
                            }
                            Thread.Sleep(1000);
                        }
                    } finally { lock(this) child=null; try { node.Kill(); } catch(InvalidOperationException) {} catch(System.ComponentModel.Win32Exception) {} }
                }
            } catch(AggregateException) {} catch(IOException) {} catch(System.ComponentModel.Win32Exception) {} catch(ArgumentException) {} catch(InvalidOperationException) {}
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
    public void Present(Water w,Point pos) {
        if(dc==IntPtr.Zero || size.Width!=w.W || size.Height!=w.H) {
            ClearDC(); size=new Size(w.W,w.H);
            dc=Native.CreateCompatibleDC(IntPtr.Zero);
            dib=Native.CreateDIBSection(dc,new[]{40,w.W,-w.H,0x200001,0,0,0,0,0,0},0,out bits,IntPtr.Zero,0);
            if(dib==IntPtr.Zero) { ClearDC(); return; }
            original=Native.SelectObject(dc,dib);
        }
        Marshal.Copy(w.pixels,0,bits,w.pixels.Length);
        Point zero=Point.Empty;
        var blend=new Native.Blend{opacity=255,alpha=1};
        Native.UpdateLayeredWindow(Handle,IntPtr.Zero,ref pos,ref size,dc,ref zero,0,ref blend,2);
        if(!Visible) Show();
    }
}
class Settings {
    public Dictionary<string,int[]> cells;
    public bool free;
    public int? x,y;
    public bool vertical {get;set;}
    public bool animate=true;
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
    bool pressed,dragging,hidden,motion,ready;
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
            var v=new JavaScriptSerializer().Deserialize<Settings>(json);
            if(v==null || !v.x.HasValue || !v.y.HasValue || Math.Abs((long)v.x.Value)>1000000 || Math.Abs((long)v.y.Value)>1000000) return new Settings();
            if(v.cells==null) return v;
            var cells=new State().providers.Select(id=>v.cells[id]).ToArray();
            if(cells.All(a=>a!=null && a.Length==2 && a.All(i=>i>=-8 && i<=8)) &&
               Water.Connected(cells.Select(a=>new Point(a[0],a[1])))) return v;
        } catch(Exception) {}
        return new Settings();
    }
    public Overlay(string address,string file,bool showDemo) {
        config=file; url=address; demo=showDemo;
        try { prefs=Parse(File.ReadAllText(file)); } catch(IOException) {} catch(UnauthorizedAccessException) {}
        boards.Add(this);
        sweep.Tick+=Sweep;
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
               ((Native.GetAsyncKeyState(1)<0 || Native.GetAsyncKeyState(2)<0) && !card.Bounds.Contains(p) && !boards.Any(b=>b.Handle==Native.WindowFromPoint(p)))) Dismiss();
        };
        var menu=new ContextMenuStrip();
        menu.Items.Add("打开 AI 总管",null,delegate { Open(); });
        var roll=menu.Items.Add("自由滚动",null,delegate { water.Mode(!water.free); water.Fit(); Save(); Render(); }) as ToolStripMenuItem;
        menu.Items.Add("排成一排",null,delegate { Line(false); });
        menu.Items.Add("排成一列",null,delegate { Line(true); });
        var show=menu.Items.Add("",null,delegate { Demo(!demo); });
        var toggle=menu.Items.Add("",null,delegate { prefs.animate=!prefs.animate; Save(); RefreshMotion(); });
        menu.Items.Add("退出",null,delegate { Close(); });
        menu.Opening+=delegate { if(!demo) Dismiss(); roll.Checked=water.free; toggle.Text=prefs.animate?"关掉动画":"打开动画"; show.Text=demo?"停止演示":"看演示"; };
        // 水滴不抢焦点，菜单就收不到「点了别处」，要自己把它放到前台，再盯着鼠标。
        var away=new Timer{Interval=30};
        menu.Opened+=delegate { Native.SetForegroundWindow(menu.Handle); away.Start(); };
        menu.Closed+=delegate { away.Stop(); };
        away.Tick+=delegate {
            if((Native.GetAsyncKeyState(1)<0 || Native.GetAsyncKeyState(2)<0) && !menu.Bounds.Contains(Cursor.Position)) menu.Close();
        };
        ContextMenuStrip=menu;
    }
    protected override void OnShown(EventArgs e) {
        base.OnShown(e);
        water.Resize(1); water.Apply(real,true);
        Point pos=new Point(prefs.x??0,prefs.y??0);
        bool valid=prefs.x.HasValue && Screen.AllScreens.Any(s=>s.Bounds.Contains(pos));
        MonitorAt(valid?pos:Screen.PrimaryScreen.Bounds.Location);
        water.ax=valid?pos.X/water.Scale:water.L+(water.R-water.L)/2-53;
        water.ay=valid?pos.Y/water.Scale:water.T+12;
        if(prefs.cells==null) {
            if(valid) { water.ax+=prefs.vertical?45:62; water.ay+=prefs.vertical?62:45; }
            if(prefs.order!=null) water.drops=water.drops.OrderBy(d=>prefs.order.Contains(d.id)?prefs.order.IndexOf(d.id):99).ToArray();
            for(int i=0;i<water.drops.Length;i++) water.drops[i].cell=prefs.vertical?new Point(0,i):new Point(i,0);
        } else foreach(var d in water.drops) d.cell=new Point(prefs.cells[d.id][0],prefs.cells[d.id][1]);
        water.Fit(); water.Apply(real,true); water.Mode(prefs.free); ready=true;
        RefreshMotion(); check.Start();
        cycle.Tick+=delegate {
            if(++turn>=State.Scenes.Length*3) Demo(false); else Scene();
        };
        if(demo) Demo(true);
        feed=new Feed(url);
        var thread=new Thread(delegate() {
            feed.Listen(s=>{
                try { BeginInvoke(new Action(delegate { if(ready) { real=s; if(!demo) UpdateState(s); } })); }
                catch(InvalidOperationException) {}
            });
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
        card.Place(new Rectangle(Center(),new Size(1,(int)(35*water.Scale))),water.Scale);
    }
    void Save() {
        prefs.x=(int)Math.Round(water.ax*water.Scale); prefs.y=(int)Math.Round(water.ay*water.Scale);
        prefs.cells=water.Cells(); prefs.free=water.free; prefs.order=null;
        try {
            Directory.CreateDirectory(Path.GetDirectoryName(config));
            File.WriteAllText(config,new JavaScriptSerializer().Serialize(new {
                prefs.x,prefs.y,prefs.cells,prefs.animate,prefs.free
            }));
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
    Point Center() {
        return new Point((int)(water.drops.Average(d=>d.x)*water.Scale),(int)(water.drops.Average(d=>d.y)*water.Scale));
    }
    void Line(bool column) { water.Mode(false); water.Layout(column); water.Fit(); Save(); Render(); }
    [DllImport("user32.dll")] static extern IntPtr MonitorFromPoint(Point p,int flags);
    [DllImport("shcore.dll")] static extern int GetDpiForMonitor(IntPtr m,int kind,out uint x,out uint y);
    void MonitorAt(Point p) {
        double z=water.Scale;
        uint x,y;
        try { if(GetDpiForMonitor(MonitorFromPoint(p,2),0,out x,out y)==0 && x>0) z=x/96.0; }
        catch(EntryPointNotFoundException) {} catch(DllNotFoundException) {}
        area=Screen.FromPoint(p).WorkingArea;
        double f=water.Scale/z;
        water.L=area.Left/z+20; water.R=area.Right/z-20; water.T=area.Top/z+33; water.B=area.Bottom/z-20;
        if(f!=1) water.Rescale(f);
        water.Resize(z);
    }
    protected override void OnFormClosed(FormClosedEventArgs e) {
        ready=false; if(feed!=null) feed.Stop(); animation.Stop(); sweep.Stop(); check.Stop(); cycle.Stop(); Dismiss();
        foreach(var b in boards.Where(b=>b!=this)) b.Dispose();
        base.OnFormClosed(e);
    }
    protected override void WndProc(ref Message m) {
        if(ready && m.Msg==0x2e0) return;
        base.WndProc(ref m);
        if(ready && (m.Msg==0x7e || m.Msg==0x1a)) { MonitorAt(Center()); water.Fit(); RefreshMotion(); }
    }
    void RefreshMotion() {
        bool allowed;
        motion=prefs.animate && (!Native.SystemParametersInfo(0x1042,0,out allowed,0) || allowed);
        if(water.data!=null) UpdateState(water.data);
    }
    void UpdateState(State state) {
        water.Apply(state,!motion && !water.free && !dragging);
        if(selected!=null && card.Visible) PanelFor(selected,false);
        Render();
    }
    void Check(object sender,EventArgs e) {
        bool full=Native.Full(Screen.FromPoint(Center()).Bounds);
        if(full!=hidden) {
            hidden=full; feed.paused=full;
            if(full) { Dismiss(); foreach(var b in boards) b.Hide(); animation.Stop(); sweep.Stop(); }
            else Render();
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
        if(!motion && !water.free && !dragging) {
            foreach(var d in water.drops) { d.x=d.tx; d.y=d.ty; d.vx=d.vy=0; }
        }
        Point middle=Center();
        if(!water.free && !area.Contains(middle) && Screen.AllScreens.Any(s=>s.Bounds.Contains(middle) && s.WorkingArea!=area)) {
            MonitorAt(middle);
            if(!dragging) water.Fit();
        }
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
        if(water.free!=sweep.Enabled) { last=Cursor.Position; lastTime=watch.ElapsedMilliseconds; sweep.Enabled=water.free; }
        if((motion || water.free) && water.Moving) {
            if(!animation.Enabled) { clock.Restart(); animation.Start(); }
        } else animation.Stop();
    }
    Drop Hit() { return Hit(Cursor.Position); }
    Drop Hit(Point p) {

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
        if(water.free) return;
        if(motion) water.Wake(.7); else water.glow=on?1:0;
        Render();
    }
    void Dismiss() { card.Hide(); outside.Stop(); hover.Stop(); selected=null; pointed=null; }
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
        if(e.Button!=MouseButtons.Left) return;
        if(e.Clicks==2) { Open(); return; }
        source=b; down=Cursor.Position; dragging=false; grabbed=Hit(); pressed=true;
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
        Near(true);
        if(!card.Visible && pointed!=Hit()) { pointed=Hit(); hover.Stop(); hover.Start(); }
    }
    protected override void OnMouseLeave(EventArgs e) { hover.Stop(); pointed=null; Near(false); }
    protected override void OnMouseUp(MouseEventArgs e) {
        if(e.Button!=MouseButtons.Left || !pressed) return;
        pressed=false; source.Capture=false;
        if(dragging) {
            Sample(Cursor.Position);
            var a=samples.First(); var b=samples.Last();
            double dt=(b.Item1-a.Item1)*water.Scale/1000;
            if(water.free && water.held!=null) {
                double f=dt>0?1/dt:0;
                water.Speed(water.held,(b.Item2.X-a.Item2.X)*f,(b.Item2.Y-a.Item2.Y)*f);
            }
            water.Release(); dragging=false;
            if(!water.free) {
                MonitorAt(new Point((int)(water.drops.Average(item=>water.X(item))*water.Scale),(int)(water.drops.Average(item=>water.Y(item))*water.Scale)));
                water.Fit(); Save();
            }
            Render(); return;
        }
        Drop d=Hit();
        bool close=selected==d && card.Visible;
        Dismiss();
        if(!close && d!=null) { selected=d; PanelFor(d,false); }
    }
    void Lost(Board b) {
        if(!pressed || b!=source || b.Capture) return;
        pressed=false;
        if(dragging) { dragging=false; water.Cancel(); Render(); }
    }
    protected override void OnMouseCaptureChanged(EventArgs e) { Lost(this); }
    static string QuotaText(Quota q) {
        return q==null?"暂无数据":"剩余 "+q.Left+"%"+(q.resetsAt>0 && q.Reset!=DateTime.MaxValue && !q.Expired?"　"+q.Reset.ToString("MM月dd日 HH:mm")+" 重置":"　重置时间未知");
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
        card.Place(new Rectangle((int)(d.x*water.Scale)-radius,(int)(d.y*water.Scale)-radius,2*radius,2*radius),water.Scale);
        outside.Start();
    }


    static void Dpi() {
        try { if(Native.SetProcessDpiAwarenessContext((IntPtr)(-4))) return; } catch(EntryPointNotFoundException) {}
        try { if(Native.SetProcessDpiAwareness(2)==0) return; } catch(EntryPointNotFoundException) {} catch(DllNotFoundException) {}
        Native.SetProcessDPIAware();
    }
    static void Require(bool ok,string test) { if(!ok) throw new Exception(test); }
    static int Selftest() {
        try {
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
            w.Speed(c,4000,3000); Require(Math.Abs(Water.Len(c.vx,c.vy)-900)<.01,"speed");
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
                Parse("{\"x\":1,\"y\":2,\"cells\":{}}").x==null,"invalid");
            var settings=new Settings{x=1,y=2,cells=w.Cells(),free=true};
            Require(Parse(new JavaScriptSerializer().Serialize(settings)).free,"roundtrip");
            Console.WriteLine("PASS invalid timestamp and settings");
            return 0;
        } catch(Exception e) { Console.WriteLine("FAIL "+e.Message); return 1; }
    }
    static void Offline(string folder,bool bench) {
        var w=new Water(); w.Resize(1.5);
        if(bench) {
            foreach(bool free in new[]{false,true}) {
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
                Console.WriteLine("{0} 150% DPI, 600 frames, {1:F3} ms/frame",free?"free separated":"docked linked",watch.Elapsed.TotalMilliseconds/600);
            }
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
        }
        Console.WriteLine("31 PNG");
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
                case "--selftest": return Selftest();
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
