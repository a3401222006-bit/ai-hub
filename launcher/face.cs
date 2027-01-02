using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Linq;
using System.Collections.Generic;
using System.Reflection;
using System.Globalization;
using System.IO;

// 画稿里的一个形状：部位决定它怎么动，见 reference/drops/FACE-ART.md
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
    const float Big=1.12f; // 深色的线出了球在深色桌面上就看不见，所以放大到刚好不出球
    public enum Mood { Offline, Dry, Hit, Drag, Wait, Done, Link, Work, Low, Idle, Sleep }
    public Mood state;
    Mood next;
    public double hit,done;
    double idle,age,delay,pulse,change,x,y,gazeX,gazeY=-1;
    bool ready,low,speaker,still;
    int glance;
    readonly SolidBrush ink=new SolidBrush(Color.Black);
    public void Dispose() {
        Release(); ink.Dispose();
        foreach(var list in art.Values) foreach(var shape in list) shape.Dispose();
        art.Clear();
    }
    // 三家的画稿编在程序里，外接 AI 的从总管来；还没画的先借一家的，借谁和网页一样。
    static Dictionary<string,string> given=new Dictionary<string,string>();
    static int version;
    int loaded=-1;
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
    public static bool Wear(Dictionary<string,string> next) {
        if(next.Count==given.Count && next.All(a=>given.ContainsKey(a.Key) && given[a.Key]==a.Value)) return false;
        var good=new Dictionary<string,string>(); var fish=new List<FishArt>();
        foreach(var a in next) try {
            var parts=a.Value.Replace("\r","").Split('@').Skip(1).Select(b=>b.Trim().Split('\n')).ToArray();
            foreach(var p in parts) foreach(string row in p.Skip(1)) if(p[0].StartsWith("小鱼")) new FishShape(row).Dispose(); else FaceShape.Read(row).Dispose();
            if(!Names.All(n=>parts.Any(p=>p[0]==n))) continue;
            good[a.Key]=a.Value;
            fish.AddRange(parts.Where(p=>p[0].StartsWith("小鱼 ")).Select(p=>new FishArt{provider=a.Key,name=p[0].Substring(3),shapes=p.Skip(1).ToArray()}));
        } catch(Exception) {} // 画稿坏了就当没画，不能让水滴起不来
        given=good; version++;
        FishArt.All=FishArt.Builtin.Concat(fish).ToArray();
        return true;
    }
    void Load(string id) {
        if(owner==id && loaded==version) return;
        owner=id; loaded=version;
        foreach(var list in art.Values) foreach(var shape in list) shape.Dispose();
        art.Clear();
        if(!Owners.Contains(id) && !given.ContainsKey(id)) {
            uint hash=0;
            foreach(char c in id) hash=unchecked(hash*31+c);
            id=Owners[hash%3];
        }
        using(var reader=given.ContainsKey(id)?(TextReader)new StringReader(given[id]):new StreamReader(Assembly.GetExecutingAssembly().GetManifestResourceStream(id+".txt"))) {
            string name=null; var list=new List<FaceShape>();
            while(true) {
                string line=reader.ReadLine();
                if(line==null || line.StartsWith("@")) {
                    if(name!=null) art[name]=list.ToArray();
                    if(line==null) break;
                    name=line.Substring(1).Trim(); list.Clear();
                    if(name.StartsWith("小鱼")) { name=null; while(line!=null) line=reader.ReadLine(); break; } // 小鱼总在最后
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
        get { return change>0 || pulse>0 || x!=0 || y!=0 || state>=Mood.Hit && state<=Mood.Work && !Waiting; }
    }
    // 等你定可能一等很久：先动 6 秒，之后只在换脸时动
    bool Waiting { get { return state==Mood.Wait && next==Mood.Wait && age>6; } }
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
        if(Waiting && change<=0) {
            hold+=seconds;
            if(hold<=7) return false;
            hold=0; swap=true; change=.18; return true;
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
        if(next==Mood.Idle ) {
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
    public void Draw(Drop d,double z,double ox,double oy) {
        Load(d.id);
        Prepare(d,z,ox,oy,64);
        // 和网页一个画法：浅色的球，这家颜色调深了当墨水，不描边
        int c=d.color;
        Own(d,z,ox,oy,state==Mood.Offline?Color.FromArgb(58,58,60):
            Color.FromArgb((int)(14+.3*(c>>16)),(int)(11.2+.3*((c>>8)&255)),(int)(9.8+.3*(c&255))));
        g.Flush();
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
        if(state==Mood.Work && low && !shapes.Any(a=>a.part=="drop")) g.FillEllipse(Brushes.DodgerBlue,10,-9+(float)(5*p),3.4f,5);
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
    public static void Sheet(string file,string target) {
        Wear(new Dictionary<string,string>{{"dsh",File.ReadAllText(file)}});
        if(given.Count==0) throw new Exception("画稿读不出来");
        using(var sheet=new Bitmap(13*104,3*104+3*44+180))
        using(var canvas=Graphics.FromImage(sheet)) {
            canvas.Clear(Color.FromArgb(32,34,38));
            int top=0;
            foreach(int unit in new[]{104,44}) {
                double z=unit/60.0;
                for(int i=0;i<Names.Length;i++) Tile(canvas,z,i%13*unit,top+i/13*unit,unit,true,Names[i]);
                top+=3*unit;
            }
            Tile(canvas,3,0,top,180,false,null); Tile(canvas,1.5,200,top,90,false,null); Tile(canvas,.75,300,top,45,false,null);
            sheet.Save(target,ImageFormat.Png);
        }
    }
    static void Tile(Graphics canvas,double z,int x,int y,int unit,bool faces,string name) {
        var w=new Water{faces=faces,showFish=!faces};
        w.Resize(z); w.Apply(new State{providers=new[]{"dsh"},meters=new Dictionary<string,Meter>{{"dsh",new Meter()}},agents=new[]{new Agent{id="dsh",name="DeepSeek",color=0x4a86ff}},offline=name=="离线1"},true);
        var d=w.drops[0];
        if(name!=null) { d.face.force=name; d.face.state=name=="离线1"?Mood.Offline:Mood.Idle; }
        w.Draw(w.drops);
        using(var image=w.Image())
        using(var tile=new Bitmap(unit,unit))
        using(var g=Graphics.FromImage(tile)) {
            g.DrawImageUnscaled(image,unit/2-(int)Math.Round((d.x-w.ox)*z),unit/2-(int)Math.Round((d.y-w.oy)*z));
            canvas.DrawImageUnscaled(tile,x,y);
        }
        w.DisposeFish();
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
            foreach(var old in samples) check(old.Where((c,k)=>Math.Abs((int)((uint)c>>24)-(int)((uint)copy[k]>>24))>35).Count()>7,"distinct "+i+" vs "+samples.IndexOf(old));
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
            foreach(var old in seen) check(old.Where((c,k)=>Math.Abs((int)((uint)c>>24)-(int)((uint)copy[k]>>24))+Math.Abs((c&255)-(copy[k]&255))>50).Count()>7,id+" distinct "+n+" vs "+Names[seen.IndexOf(old)]);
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
