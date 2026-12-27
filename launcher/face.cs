using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Linq;
using System.Collections.Generic;
using System.Reflection;
using System.Globalization;
using System.IO;

// 画稿里的一个形状：部位决定它怎么动，见 FACE-ART.md
class FaceShape : FishShape {
    public bool own;
    const float Thin=.78f; // 画稿按 2.4 的粗细画，显示时细一点；网页 faces.js 里是同一个数
    public Pen pen;
    public PointF middle;
    FaceShape(string row,bool own) : base(row) { this.own=own; }
    public static FaceShape Read(string line) {
        var f=line.Split('|');
        bool own=f[1]=="ink";
        var s=new FaceShape(f[0]+"|"+(own?"000000":f[1]=="white"?"FFFFFF":f[1])+"|1|"+f[3].Trim(),own);
        if(f[2]!="fill") s.pen=new Pen(Color.Black,float.Parse(f[2].Substring(1),CultureInfo.InvariantCulture)*Thin){StartCap=LineCap.Round,EndCap=LineCap.Round,LineJoin=LineJoin.Round};
        var b=s.path.GetBounds();
        s.middle=new PointF(b.X+b.Width/2,b.Y+b.Height/2);
        return s;
    }
    public new void Dispose() { base.Dispose(); if(pen!=null) pen.Dispose(); }
}
class Face : InkLayer, IDisposable {
    const float Big=1.4f; // 画稿按球内尺寸画，显示时放大，道具可以稍微出球
    public enum Mood { Offline, Dry, Hit, Drag, Wait, Done, Link, Work, Low, Idle, Sleep }
    public Mood state;
    Mood next;
    public double hit,done;
    double idle,age,delay,pulse,change,x,y,gazeX,gazeY=-1;
    bool ready,low,speaker,still;
    int glance;
    byte[] mask;
    readonly Pen pen=new Pen(Color.Black,2.5f){StartCap=LineCap.Round,EndCap=LineCap.Round};
    readonly SolidBrush ink=new SolidBrush(Color.Black);
    public void Dispose() {
        Release(); pen.Dispose(); ink.Dispose();
        foreach(var list in art.Values) foreach(var shape in list) shape.Dispose();
        art.Clear();
    }
    // 三家各画自己的脸；没有画稿的（DeepSeek）用下面那套通用的。
    readonly Dictionary<string,FaceShape[]> art=new Dictionary<string,FaceShape[]>();
    string owner;
    public string force; // 出图、自测时指定某一张
    readonly int[] turns=new int[11]; // 每种状态各数各的，下次来换另一张
    int act;
    double hold;
    bool swap;
    public static string[] Names={"离线1","用完1","用完2","用完3","撞1","撞2","撞3","拖1","拖2","等你定1","等你定2","等你定3","做完1","做完2","做完3","做完4",
        "说话1","说话2","说话3","倾听1","倾听2","干活1","干活2","干活3","干活4","干活5","低额度1","低额度2",
        "待机1","待机2","待机3","待机4","待机5","待机6","待机7","待机8","犯困1","睡着1","睡着2"};
    static readonly Dictionary<string,string[]> sets=Names.GroupBy(n=>n.TrimEnd('1','2','3','4','5','6','7','8')).ToDictionary(a=>a.Key,a=>a.ToArray());
    string Turn(string mood) { var set=sets[mood]; return set[turns[(int)state]%set.Length]; }
    public static readonly string[] Owners={"claude","codex","antigravity"};
    void Load(string id) {
        if(owner==id) return;
        owner=id;
        if(!Owners.Contains(id)) return;
        using(var reader=new StreamReader(Assembly.GetExecutingAssembly().GetManifestResourceStream(id+".txt"))) {
            string name=null; var list=new List<FaceShape>();
            while(true) {
                string line=reader.ReadLine();
                if(line==null || line.StartsWith("@")) {
                    if(name!=null) art[name]=list.ToArray();
                    if(line==null) break;
                    name=line.Substring(1).Trim(); list.Clear();
                } else if(line.Length>0 && line[0]!='#') list.Add(FaceShape.Read(line));
            }
        }
    }
    public string Name {
        get {
            if(force!=null) return force;
            switch(state) {
                case Mood.Offline: return "离线1";
                case Mood.Dry: return Turn("用完");
                case Mood.Hit: return Turn("撞");
                case Mood.Drag: return Turn("拖");
                case Mood.Wait: return Turn("等你定");
                case Mood.Done: return Turn("做完");
                case Mood.Link: return Turn(speaker?"说话":"倾听");
                case Mood.Work: return Turn("干活");
                case Mood.Low: return Turn("低额度");
                case Mood.Sleep: return Turn("睡着");
                default: return idle>Drowsy?"犯困1":act>0 && pulse>0?sets["待机"][act]:"待机1";
            }
        }
    }
    const double Drowsy=110,Act=2.6;
    float direction;
    public void Impact(double a,double b) {
        direction=(float)(Math.Atan2(b,a)*180/Math.PI);
        hit=.6;
    }
    public void Reset() { ready=false; idle=change=pulse=x=y=hit=done=age=0; }
    public bool Moving {
        get { return change>0 || pulse>0 || x!=0 || y!=0 || state>=Mood.Hit && state<=Mood.Work; }
    }
    public bool Look(double a,double b) {
        double n=Water.Len(a,b);
        double u=n>0 && n<180?a/n:0,v=n>0 && n<180?b/n:-1;
        if(Math.Abs(u-gazeX)+Math.Abs(v-gazeY)<.08) return false;
        gazeX=u; gazeY=v; return true;
    }
    // 停帧时仍由低频时钟计时，避免等待眨眼时空转。
    public bool Alarm(double seconds,bool live=true) {
        if(!live) {
            bool refresh=hit>0 || done>0;
            hit=Math.Max(0,hit-seconds);
            done=Math.Max(0,done-seconds);
            return refresh && (hit==0 && state==Mood.Hit || done==0 && state==Mood.Done);
        }
        double was=idle;
        if(next==Mood.Idle && (idle+=seconds)>180) return true;
        if(was<=Drowsy && idle>Drowsy) { pulse=.2; act=0; return true; }
        if(next!=Mood.Idle && next!=Mood.Dry && next!=Mood.Sleep &&
            next!=Mood.Low && !(next==Mood.Work && low)) return false;
        delay-=seconds;
        if(delay>0) return false;
        delay=Period(); glance++;
        pulse=next==Mood.Sleep?1.35:next==Mood.Dry?.44:low?1.55:glance%3==0?.72:.2;
        if(next==Mood.Dry) turns[(int)next]++;
        // 有画稿的待机时眨几次眼来一个小动作：发呆、张望、打哈欠、哼歌、坏笑、斜眼、卖萌，轮着来
        act=0;
        if(next==Mood.Idle && art.Count>0) {
            pulse=.2;
            if(idle>Drowsy) pulse=1.4;
            else if(glance%3==2) { act=1+glance/3%7; pulse=Act; }
        }
        return true;
    }
    double Period() { return next==Mood.Dry?24:next==Mood.Sleep?12:low?9:6; }
    public void Update(Drop d,bool offline,bool drag,Drop peer,bool live,double dt) {
        still=!live;
        low=!d.dry && !offline && (d.hour!=null && d.hour.Left<=15 || d.week!=null && d.week.Left<=15);
        Mood want=offline?Mood.Offline:d.dry?Mood.Dry:hit>0?Mood.Hit:drag?Mood.Drag:
            d.wait?Mood.Wait:done>0?Mood.Done:peer!=null?Mood.Link:d.busy?Mood.Work:
            low?Mood.Low:idle>180?Mood.Sleep:Mood.Idle;
        if(want!=Mood.Idle && want!=Mood.Sleep) idle=0;
        // 在闭眼最深处换表情，连续来的状态只保留最新目标。
        if(!ready || want!=next) {
            if(want==Mood.Wait) { gazeX=0; gazeY=-1; }
            next=want; change=ready && live?.18:0; ready=true;
            delay=Period(); pulse=0; act=0; swap=false; hold=0;
        }
        if(!live) { change=pulse=x=y=age=0; }
        change=Math.Max(0,change-dt);
        if(change<=.09 && state!=next) {
            state=next; age=0; pulse=low && live?1.55:0; turns[(int)state]++;
        }
        // 持续久的状态每隔一阵换一张脸，也趁闭眼时换
        if(live && (state==Mood.Work || state==Mood.Wait || state==Mood.Link) && state==next) {
            hold+=dt;
            if(hold>7) { hold=0; swap=true; change=.18; }
            if(swap && change<=.09) { swap=false; turns[(int)state]++; }
        }
        if(state==Mood.Link && peer!=null) {
            speaker=d.busy; double n=Math.Max(1,Water.Len(peer.x-d.x,peer.y-d.y));
            gazeX=(peer.x-d.x)/n; gazeY=(peer.y-d.y)/n;
        } else if(state==Mood.Drag) {
            double n=Math.Max(1,Water.Len(d.vx,d.vy));
            gazeX=d.vx/n; gazeY=d.vy/n;
        }
        hit=Math.Max(0,hit-dt); done=Math.Max(0,done-dt);
        if(!live) return;
        age+=dt; pulse=Math.Max(0,pulse-dt);
        double k=Math.Min(.018,3/Math.Max(1,Water.Len(d.vx,d.vy)));
        if(state<=Mood.Dry) { x=y=0; return; }
        x+=(-k*d.vx-x)*dt*16; y+=(-k*d.vy-y)*dt*16;
        if(Water.Len(x,y)<.01) x=y=0;
    }
    void Line(float a,float b,float c,float d) { g.DrawLine(pen,a,b,c,d); }
    void Oval(Brush brush,float a,float b,float w,float h) { g.FillEllipse(brush,a-w,b-h,2*w,2*h); }
    void LineSpark(float a,float b) {
        Oval(Brushes.White,a,b,.65f,1.5f);
        Oval(Brushes.White,a,b,1.5f,.65f);
    }
    readonly PointF[] star=new PointF[8];
    void Star(float a,float b,float r) {
        star[0]=new PointF(a,b-r); star[1]=new PointF(a+r*.34f,b-r*.3f);
        star[2]=new PointF(a+r,b); star[3]=new PointF(a+r*.34f,b+r*.3f);
        star[4]=new PointF(a,b+r); star[5]=new PointF(a-r*.34f,b+r*.3f);
        star[6]=new PointF(a-r,b); star[7]=new PointF(a-r*.34f,b-r*.3f);
        g.FillPolygon(Brushes.Gold,star);
    }
    public void Draw(Drop d,double z,double ox,double oy) {
        Load(d.id);
        Prepare(d,z,ox,oy,64);
        var color=state==Mood.Offline?Color.FromArgb(82,84,90):Color.FromArgb((d.color>>16)/4,((d.color>>8)&255)/4,(d.color&255)/4);
        // 画稿是一根线的简笔画：深色线描白边会变成空心字，所以用浅色线，只衬一圈淡影
        bool own=art.Count>0;
        if(own) Own(d,z,ox,oy,Color.FromArgb(255,251,245)); else Plain(d,z,ox,oy,color);
        g.Flush();
        Halo(z,own);
    }
    static float Wave(double a) { return (float)Math.Sin(a); }
    void Own(Drop d,double z,double ox,double oy,Color color) {
        string name=Name;
        bool still=this.still || force!=null;
        float dx=(float)x,dy=(float)y,lean=0;
        if(!still) {
            if(state==Mood.Dry) dx+=(float)(pulse*4*Math.Sin(34*pulse));
            if(state==Mood.Done && age<.55) dy-=2.5f*Wave(age*Math.PI/.55);
            if(name.StartsWith("倾听")) dy+=1.3f*Wave(age*5);
            if(name=="犯困1") dy+=1.6f*Wave(pulse/1.4*Math.PI); // 往下一点头
            if(name=="待机5" || name=="待机8") lean=5*Wave(pulse*7);
            if(name=="待机2") lean=4*Wave(pulse/Act*Math.PI);
            if(state==Mood.Sleep) dy+=.7f*Wave(pulse/1.35*Math.PI);
        }
        g.TranslateTransform((float)((d.x+dx-ox)*z-left),(float)((d.y+dy-oy)*z-top));
        g.ScaleTransform((float)z*Big,(float)z*Big);
        g.RotateTransform(lean);
        if(state==Mood.Hit && !still) {
            g.RotateTransform(direction); g.ScaleTransform(1-(float)hit*.38f,1+(float)hit*.2f); g.RotateTransform(-direction);
        }
        double blink=1;
        if(!still) {
            blink=Math.Abs(1-change/.09);
            if(state==Mood.Work) blink=Math.Min(blink,Math.Abs(age%5-.1)*10);
            if(state==Mood.Idle && pulse>0) blink=Math.Min(blink,act>0?Math.Min(Act-pulse,pulse)*8:pulse<=.2?Math.Abs(pulse-.1)*10:1);
        }
        blink=Math.Max(.22,Math.Min(1,blink));
        double u=0,v=0;
        if(!still) {
            if(name=="待机3") u=-1.5*Math.Sin(pulse/Act*Math.PI*2);
            else if(state==Mood.Work) u=1.3*Math.Sin(age*3);
            else if(state==Mood.Wait || state==Mood.Drag || state==Mood.Link) { u=gazeX*1.4; v=gazeY*1.2; }
        }
        float mouth=1;
        if(!still && state==Mood.Link && speaker) mouth=.4f+.6f*Math.Abs(Wave(age*7));
        if(!still && name=="待机4") mouth=.3f+.7f*Wave(pulse/Act*Math.PI);
        double p=0; // 道具飘走的进度，静止时留在原位，小图上也认得出
        if(!still) p=state==Mood.Hit?1-hit/.6:state==Mood.Done?Math.Min(1,age/1.6):
            state==Mood.Dry?pulse/.44%1:state==Mood.Sleep?pulse>0?1-pulse/1.35:0:state==Mood.Low?pulse>0?1-pulse/1.55:0:
            state==Mood.Idle?pulse>0?1-pulse/Act:0:age*.6%1;
        FaceShape[] shapes;
        if(!art.TryGetValue(name,out shapes)) return;
        foreach(var s in shapes) {
            var m=s.pose; m.Reset();
            float cx=s.middle.X,cy=s.middle.Y; double alpha=1;
            switch(s.part) {
                case "eye": case "pupil":
                    if(s.part=="pupil") m.Translate((float)u,(float)v);
                    m.Translate(cx,cy); m.Scale(1,(float)blink); m.Translate(-cx,-cy); break;
                case "mouth": m.Translate(cx,cy); m.Scale(1,mouth); m.Translate(-cx,-cy); break;
                case "float": if(!still && (state==Mood.Wait || state==Mood.Work || state==Mood.Link)) m.Translate(0,Wave(age*3)*.8f); break;
                case "drop": m.Translate(0,(float)(5*p)); alpha=Math.Min(1,4*(1-p)); break;
                case "burst": m.Translate((float)(cx*.2*p),(float)(cy*.2*p)); alpha=Math.Min(1,3*(1-p)); break;
                case "rise": m.Translate((float)(1.2*p),(float)(-2.5*p)); alpha=Math.Min(1,3*(1-p)); break;
            }
            if(alpha<=0) continue;
            int rgb=state==Mood.Offline || s.own?color.ToArgb()&0xffffff:s.rgb;
            var paint=Color.FromArgb((int)(alpha*255)<<24|rgb);
            var saved=g.Save();
            g.MultiplyTransform(m);
            if(s.pen!=null) { s.pen.Color=paint; g.DrawPath(s.pen,s.path); }
            else { ink.Color=paint; g.FillPath(ink,s.path); }
            g.Restore(saved);
        }
        // 干活时额度也快没了，补一滴汗
        if(state==Mood.Work && low && !shapes.Any(a=>a.part=="drop")) Oval(Brushes.LightSkyBlue,14,-3+(float)(5*p),2,2.8f);
    }
    void Plain(Drop d,double z,double ox,double oy,Color color) {
        Mood m=state;
        pen.Color=ink.Color=color;
        float t=(float)age,wave=(float)Math.Sin(age*7);
        float dx=(float)x,dy=(float)y-1;
        if(m==Mood.Dry) dx+=(float)(pulse*5*Math.Sin(34*pulse));
        if(m==Mood.Done && t<.55f) dy-=3*(float)Math.Sin(t*Math.PI/.55);
        if(m==Mood.Link && !speaker) dy+=wave*1.5f;
        g.TranslateTransform((float)((d.x+dx-ox)*z-left),(float)((d.y+dy-oy)*z-top));
        g.ScaleTransform((float)z*Big,(float)z*Big);
        if(m==Mood.Hit) {
            float a=direction;
            g.RotateTransform(a); g.ScaleTransform(1-(float)hit*.38f,1+(float)hit*.2f); g.RotateTransform(-a);
        }
        float blink=(float)Math.Abs(1-change/.09);
        if(m==Mood.Work || m==Mood.Idle && pulse>0 && pulse<=.2)
            blink=Math.Min(blink,Math.Min(1,Math.Abs((float)(m==Mood.Work?age%8:pulse)-.1f)*10));
        for(int i=-1;i<=1;i+=2) {
            float a=i*7,b=-2;
            if(m==Mood.Offline || blink<.25) Line(a-3,b,a+3,b);
            else if(m==Mood.Dry) {
                Line(a-3,b-3,a+3,b+3); Line(a-3,b+3,a+3,b-3);
            } else if(m==Mood.Hit || m==Mood.Done) {
                float u=m==Mood.Hit?a-i*3:a,v=m==Mood.Hit?b:b-2;
                Line(a+i*3,m==Mood.Hit?b-3:b+2,u,v);
                Line(u,v,m==Mood.Hit?a+i*3:a-i*3,m==Mood.Hit?b+3:b+2);
            } else if(m==Mood.Sleep) g.DrawArc(pen,a-3.5f,b-3,7,5,10,160);
            else {
                bool big=m==Mood.Wait || m==Mood.Drag || m==Mood.Link;
                float rx=m==Mood.Link?5.6f:big?4.9f:3.15f,ry=rx*blink;
                if(d.id=="codex") { rx*=.78f; ry*=1.15f; }
                if(d.id=="deepseek") ry*=.74f;
                if(big) Oval(Brushes.White,a,b,rx+.6f,ry+.6f);
                float u=m==Mood.Work?1.7f*(float)Math.Sin(age*3):big?(float)gazeX*2:m==Mood.Idle && pulse>.2?1.6f:0;
                float v=big?(float)gazeY*1.7f:0;
                Oval(ink,a+u,b+v,big?2.95f:rx,big?2.95f*blink:ry);
                if(d.id=="antigravity") {
                    LineSpark(a+u-1,b+v-1);
                }
                if(m==Mood.Work || m==Mood.Low) Line(a-i*3,m==Mood.Work?-6:-10,a+i*3,m==Mood.Work?-9:-7);
                if(m==Mood.Wait && i<0) g.DrawArc(pen,-13,-12,8,6,200,115);
            }
            if(m==Mood.Done) {
                Oval(Brushes.LightCoral,i*11,4,3,2);
                if(t<1) Star(i*(9+5*t),-7-5*t,4*(1-t));
            }
        }
        if(m==Mood.Done) g.FillPie(ink,-6,0,12,11,0,180);
        else if(m==Mood.Hit || m==Mood.Drag || m==Mood.Link && speaker)
            Oval(ink,0,6,m==Mood.Drag?4:3,m==Mood.Link?2+wave*1.7f:3.6f);
        else if(m==Mood.Low) {
            g.DrawBezier(pen,-7,6,-3,-1,2,13,7,5);
        } else if(m==Mood.Idle || m==Mood.Link) g.DrawArc(pen,-5,1,10,7,15,150);
        else if(m==Mood.Sleep) Oval(ink,0,6,2,1.5f);
        else {
            Line(-4,6,4,m==Mood.Wait?3:6);
            if(m==Mood.Dry) Oval(Brushes.HotPink,1,8,3.4f,3.5f);
        }
        if(m==Mood.Wait) {
            float h=(float)Math.Sin(age*3)-1;
            g.DrawArc(pen,0,-17+h,8,7,180,250); Line(6,-10+h,4,-9+h);
            Oval(ink,4,-6.6f+h,1.55f,1.55f);
        }
        if(m==Mood.Sleep && pulse>0) {
            float h=(float)pulse*5-16;
            Line(4,h,10,h); Line(10,h,4,h+5); Line(4,h+5,10,h+5);
        }
        if((m==Mood.Low || m==Mood.Work && low) && (pulse>0 || still)) {
            float h=still?-4:6-(float)pulse*8;
            Oval(Brushes.DodgerBlue,13,h,2.9f,3.6f);
            Oval(Brushes.White,12,h,1,1.6f);
        }
    }
    void Halo(double z,bool shade) {
        // 水面上方能透出深色桌面，给墨色边缘衬一圈浅光。
        if(mask==null || mask.Length!=pixels.Length) mask=new byte[pixels.Length];
        for(int k=0;k<pixels.Length;k++) {
            // 白、黄这些亮的小道具自己就看得清，再描一圈会糊成一团
            int c=pixels[k],a=(int)((uint)c>>24),top=Math.Max(Math.Max((c>>16)&255,(c>>8)&255),c&255);
            mask[k]=(byte)(shade || top*2<a?a:0);
        }
        int r=Math.Max(1,(int)Math.Round(z*1.35));
        for(int j=r;j<size-r;j++) for(int i=r;i<size-r;i++) {
            int k=j*size+i;
            int own=(int)((uint)pixels[k]>>24);
            if(own==255) continue;
            int a=Math.Max(Math.Max(mask[k-r],mask[k+r]),Math.Max(mask[k-r*size],mask[k+r*size]));
            int light=a*(255-own)*9/2550;
            pixels[k]=unchecked(pixels[k]+(shade?light*2/5<<24:light*0x01010101));
        }
    }
    static readonly string[] labels={"离线","用完","撞击","拖动","等你定","做完","协作","干活","低额度","空闲","睡着"};
    // 三家的画稿总览：每家三行，次序同 Names
    static void Sheets(string folder) {
        foreach(int unit in new[]{34,44,104})
        using(var sheet=new Bitmap(unit*13,unit*9))
        using(var canvas=Graphics.FromImage(sheet)) {
            for(int row=0;row<3;row++) {
                var w=new Water{faces=true,showFish=false};
                double z=unit/60.0;
                w.Resize(z); w.Apply(new State{providers=new[]{Owners[row]}},true);
                var d=w.drops[0];
                for(int i=0;i<Names.Length;i++) {
                    d.face.force=Names[i]; d.level=Names[i].StartsWith("用完")?0:Names[i].StartsWith("低额度")?.12:.6; w.data.offline=i==0; d.face.state=i==0?Mood.Offline:Mood.Idle;
                    w.Draw(w.drops);
                    using(var image=w.Image())
                    using(var tile=new Bitmap(unit,unit))
                    using(var g=Graphics.FromImage(tile)) {
                        g.DrawImageUnscaled(image,unit/2-(int)Math.Round((d.x-w.ox)*z),unit/2-(int)Math.Round((d.y-w.oy)*z));
                        canvas.DrawImageUnscaled(tile,i%13*unit,(row*3+i/13)*unit);
                    }
                }
                w.DisposeFish();
            }
            foreach(bool dark in new[]{true,false})
            using(var bg=new Bitmap(sheet.Width,sheet.Height))
            using(var g=Graphics.FromImage(bg)) {
                g.Clear(dark?Color.FromArgb(32,34,38):Color.WhiteSmoke);
                g.DrawImageUnscaled(sheet,0,0);
                bg.Save(Path.Combine(folder,"画稿-"+unit+(dark?"":"-浅色")+".png"),ImageFormat.Png);
            }
        }
    }
    public static void Frames(string folder) {
        Sheets(folder);
        foreach(int unit in new[]{26,104})
        using(var sheet=new Bitmap(unit*11,unit*4))
        using(var canvas=Graphics.FromImage(sheet)) {
            int row=0;
            foreach(string id in new[]{"claude","codex","antigravity","deepseek"}) {
                var w=new Water{faces=true,showFish=false};
                double z=unit/60.0;
                w.Resize(z); w.Apply(new State{providers=new[]{id}},true);
                var d=w.drops[0];
                for(int i=0;i<11;i++) {
                    var f=d.face;
                    f.state=(Mood)i; f.age=.3; f.pulse=i==8 || i==10?1:0; f.gazeX=i==4?0:.9; f.gazeY=i==4?-1:0;
                    d.level=i==1?0:i==8?.12:.6; w.data.offline=i==0;
                    w.Draw(w.drops);
                    using(var image=w.Image())
                    using(var tile=new Bitmap(unit,unit))
                    using(var g=Graphics.FromImage(tile)) {
                        g.DrawImageUnscaled(image,unit/2-(int)Math.Round((d.x-w.ox)*z),unit/2-(int)Math.Round((d.y-w.oy)*z));
                        canvas.DrawImageUnscaled(tile,i*unit,row*unit);
                        if(unit==104) tile.Save(Path.Combine(folder,"脸-"+d.name+"-"+labels[i]+".png"),ImageFormat.Png);
                    }
                }
                w.DisposeFish(); row++;
            }
            foreach(bool dark in new[]{true,false})
            using(var bg=new Bitmap(sheet.Width,sheet.Height))
            using(var g=Graphics.FromImage(bg)) {
                g.Clear(dark?Color.FromArgb(32,34,38):Color.WhiteSmoke);
                g.DrawImageUnscaled(sheet,0,0);
                bg.Save(Path.Combine(folder,(unit==26?"脸-小图":"脸-总览")+(dark?"":"-浅色")+".png"),ImageFormat.Png);
            }
        }
    }
    public static void Test(Action<bool,string> check) {
        var world=new Water();
        world.Resize(1);
        world.Inside("face");
        foreach(int scene in new[]{0,8,9,1,2,6}) {
            world.Apply(State.Demo(scene,0),true);
            world.Faces(.2);
            var expected=scene==0?Mood.Idle:scene==1?Mood.Work:scene==2?Mood.Link:
                scene==6?Mood.Wait:scene==8?Mood.Low:Mood.Dry;
            check(world.drops[scene==6?1:0].face.state==expected,"scene "+scene);
        }
        world.Apply(State.Demo(0,0),true);
        world.Faces(2.1);
        var first=world.drops[0];
        world.Begin(first); world.Faces(.2);
        check(first.face.state==Mood.Drag,"drag face");
        first.vx=200; world.Release(); world.Faces(.2);
        check(first.face.state==Mood.Hit,"throw face");
        world.Faces(.7);
        world.Apply(State.Demo(1,0),true); world.Apply(State.Demo(0,0),true); world.Faces(.2);
        check(first.face.state==Mood.Done,"finish face");
        world.animateFish=false;
        world.Apply(State.Demo(0,0),true);
        var layers=new System.Collections.Generic.List<int[]>();
        foreach(string mode in new[]{"none","face","fish","none","face","fish"}) {
            world.Inside(mode); world.Draw(world.drops);
            if(layers.Count>=3) check(layers[layers.Count-3].SequenceEqual(world.pixels),"residue "+mode);
            else foreach(var prior in layers) check(!prior.SequenceEqual(world.pixels),"switch "+mode);
            layers.Add((int[])world.pixels.Clone());
        }
        world.DisposeFish();
        foreach(string id in Owners) Drawn(id,check);
        var d=new Drop("deepseek");
        var f=d.face;
        var peer=new Drop("deepseek");
        d.dry=d.wait=d.busy=true; f.hit=.6; f.done=2; d.hour=new Quota{usedPct=90};
        var samples=new System.Collections.Generic.List<int[]>();
        for(int i=0;i<11;i++) {
            d.dry=i<=1; f.hit=i<=2?.6:0; d.wait=i<=4; f.done=i<=5?2:0;
            d.busy=i<=7; d.hour.usedPct=i<=8?90:40;
            if(i==10) f.Alarm(181);
            f.Update(d,i==0,i<=3,i<=6?peer:null,true,0);
            f.Update(d,i==0,i<=3,i<=6?peer:null,true,.19);
            check((int)f.state==i,"priority "+i);
            f.Draw(d,.5,0,0);
            int[] copy=(int[])f.pixels.Clone();
            foreach(var old in samples) check(old.Where((c,k)=>Math.Abs((int)((uint)c>>24)-(int)((uint)copy[k]>>24))>35).Count()>12,"distinct "+i+" vs "+samples.IndexOf(old));
            samples.Add(copy);
            f.Draw(d,.5,0,0); check(copy.SequenceEqual(f.pixels),"repeat");
            for(int j=0;j<copy.Length;j++) if((uint)copy[j]>>24>210)
                check(Water.Len(j%f.size+.5-f.size/2,j/f.size+.5-f.size/2)<=10*Big,"glass");
        }
        // 连续空闲会自然入睡，额外分段累计十分钟纯空闲，防止睡眠掩盖眨眼耗电。
        int idleRest=0;
        for(int round=0;round<4;round++) {
            f.Reset();
            f.Update(d,false,false,null,true,0);
            for(int j=0;j<18000;j++) {
                if(j%180==0) f.Alarm(1.5);
                if(f.Moving) f.Update(d,false,false,null,true,1.0/120);
                else idleRest++;
            }
            check(f.state==Mood.Idle,"idle window");
        }
        check(idleRest>=72000*.8,"idle duty");
        Console.WriteLine("600 s Idle: {0:F2}% stopped",idleRest/720.0);
        foreach(int i in new[]{9,10,1}) {
            f.Reset(); d.dry=i==1;
            f.Update(d,false,false,null,true,0);
            if(i==10) { f.Alarm(181); f.Update(d,false,false,null,true,.2); }
            int rest=0,awakeRest=0;
            for(int j=0;j<72000;j++) {
                if(j%180==0) f.Alarm(1.5);
                if(f.Moving || j%180==0) f.Update(d,false,false,null,true,1.0/120);
                else rest++;
                if(i==9 && j<21600 && !f.Moving) awakeRest++;
                if(i==9 && j==21599) check(f.state==Mood.Idle && awakeRest>=21600*.8,"awake idle");
            }
            // 连续空闲会自然入睡，单独检查入睡前的静止占比。
            check((int)f.state==(i==9?10:i),"steady "+i);
            check(rest>=72000*(i==1?.9:.8),"rest");
            Console.WriteLine("600 s {0}: {1:F2}% stopped",i==9?"Idle to Sleep":((Mood)i).ToString(),rest/720.0);
        }
        d.Dispose(); peer.Dispose();
        Console.WriteLine("PASS faces, priority, glass, repeat, contrast");
    }
    // 画稿：39 张齐全、不出玻璃、小尺寸两两能分清；同一状态的几张都轮得到；待机大部分时间停着
    static void Drawn(string id,Action<bool,string> check) {
        var d=new Drop(id); var f=d.face;
        f.Load(id);
        check(Names.All(n=>f.art.ContainsKey(n) && f.art[n].Length>=2) && f.art.Count==Names.Length,id+" art");
        var seen=new List<int[]>();
        foreach(string n in Names) {
            f.force=n; f.Draw(d,1,0,0);
            for(int j=0;j<f.pixels.Length;j++) if((uint)f.pixels[j]>>24>210)
                check(Water.Len(j%f.size+.5-f.size/2,j/f.size+.5-f.size/2)<=19.5*Big,id+" glass "+n);
            f.Draw(d,.65,0,0);
            var copy=(int[])f.pixels.Clone();
            foreach(var old in seen) check(old.Where((c,k)=>Math.Abs((int)((uint)c>>24)-(int)((uint)copy[k]>>24))+Math.Abs((c&255)-(copy[k]&255))>50).Count()>12,id+" distinct "+n+" vs "+Names[seen.IndexOf(old)]);
            seen.Add(copy);
        }
        f.force=null;
        var shown=new HashSet<string>();
        Action<double> run=seconds=>{
            int rest=0,all=(int)(seconds*60);
            for(int j=0;j<all;j++) {
                if(j%90==0 && f.Alarm(1.5)) f.Update(d,false,false,null,true,0);
                if(f.Moving) { f.Update(d,false,false,null,true,1/60.0); if(j%6==0) f.Draw(d,1,0,0); } else rest++;
                shown.Add(f.Name);
                if(f.Moving && j%6==0) for(int q=0;q<f.pixels.Length;q++) if((uint)f.pixels[q]>>24>210)
                    check(Water.Len(q%f.size+.5-f.size/2,q/f.size+.5-f.size/2)<=20.5*Big,id+" moving glass "+f.Name);
            }
            if(seconds>100) check(rest>=all*.75,id+" rest "+rest*100/all);
        };
        f.Update(d,false,false,null,true,0); run(200);
        f.Reset(); f.Update(d,false,false,null,true,0); run(200);
        foreach(string n in Names.Where(a=>a.StartsWith("待机") || a=="犯困1" || a.StartsWith("睡着"))) check(shown.Contains(n),id+" idle "+n);
        for(int j=0;j<4;j++) { f.Impact(9,0); f.Update(d,false,false,null,true,0); run(1); f.done=2; f.Update(d,false,false,null,true,0); run(3); }
        foreach(string n in Names.Where(a=>a.StartsWith("撞") || a.StartsWith("做完"))) check(shown.Contains(n),id+" twice "+n);
        d.busy=true; run(42); d.busy=false; d.wait=true; run(26); d.wait=false;
        foreach(string n in Names.Where(a=>a.StartsWith("干活") || a.StartsWith("等你定"))) check(shown.Contains(n),id+" busy "+n);
        d.Dispose();
    }
}
