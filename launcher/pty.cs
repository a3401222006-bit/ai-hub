using System;
using System.IO;
using System.Threading;
using System.Runtime.InteropServices;
using System.Security.Principal;

class Pty {
    const string K="kernel32.dll";
    [StructLayout(LayoutKind.Sequential)]
    struct Startup {
        public int size;
        public IntPtr reserved,desktop,title;
        public int x,y,w,h,cx,cy,color,flags;
        public short show,count;
        public IntPtr bytes,input,output,error,attrs;
    }
    struct ProcessInfo {
        public IntPtr process,thread;
        public int pid,tid;
    }
    [DllImport(K)] static extern IntPtr CreateJobObject(IntPtr a,string name);
    [DllImport(K)] static extern bool SetInformationJobObject(IntPtr job,int kind,byte[] data,int size);
    [DllImport(K)] static extern bool AssignProcessToJobObject(IntPtr job,IntPtr process);
    [DllImport(K)] static extern bool CreatePipe(out IntPtr read,out IntPtr write,IntPtr a,int size);
    [DllImport(K)] static extern int CreatePseudoConsole(int size,IntPtr input,IntPtr output,int flags,out IntPtr console);
    [DllImport(K)] static extern int ResizePseudoConsole(IntPtr console,int size);
    [DllImport(K)] static extern bool InitializeProcThreadAttributeList(IntPtr list,int count,int flags,ref IntPtr size);
    [DllImport(K)] static extern bool UpdateProcThreadAttribute(IntPtr list,int flags,IntPtr key,IntPtr value,IntPtr size,IntPtr prev,IntPtr len);
    [DllImport(K,CharSet=CharSet.Unicode)] static extern bool CreateProcess(string app,System.Text.StringBuilder cmd,IntPtr a,IntPtr b,bool inherit,int flags,IntPtr env,string cwd,ref Startup startup,out ProcessInfo pi);
    [DllImport(K)] static extern bool SetConsoleCtrlHandler(IntPtr f,bool add);
    [DllImport(K)] static extern bool CloseHandle(IntPtr h);
    [DllImport(K)] static extern uint WaitForSingleObject(IntPtr h,uint ms);
    [DllImport(K)] static extern bool GetExitCodeProcess(IntPtr h,out int code);
    [DllImport(K)] static extern bool ReadFile(IntPtr h,byte[] data,int size,out int n,IntPtr a);
    [DllImport(K)] static extern bool WriteFile(IntPtr h,byte[] data,int size,out int n,IntPtr a);
    static IntPtr console,input,output;
    [DllImport(K)] static extern IntPtr GetStdHandle(int id);
    static void Check(bool ok){if(!ok) Environment.Exit(1);}
    static void Frame(byte type,byte[] data,int n){
        var packet=new byte[n+5];
        packet[0]=type;
        Buffer.BlockCopy(BitConverter.GetBytes(n),0,packet,1,4);
        Buffer.BlockCopy(data,0,packet,5,n);
        int sent;
        Check(WriteFile(pipe,packet,packet.Length,out sent,IntPtr.Zero)&&sent==packet.Length);

    }
    static void ReadInput(){
        try {
            var reader=new BinaryReader(Console.OpenStandardInput());
            while(true){
                int type=reader.ReadByte(),size=reader.ReadInt32(),n;
                if(size<0||size>65536)break;
                var data=reader.ReadBytes(size);
                if(data.Length!=size)break;
                if(type==1)Check(WriteFile(input,data,size,out n,IntPtr.Zero)&&n==size);
                else if(type==2&&size==4)Check(ResizePseudoConsole(console,BitConverter.ToInt32(data,0))==0);
                else break;
            }
        } catch(IOException){}
        Environment.Exit(0);
    }
    static IntPtr pipe;
    [DllImport(K)] static extern bool SetStdHandle(int id,IntPtr h);
    static void Main(string[] args){
        pipe=GetStdHandle(-11);
        Check(SetStdHandle(-11,IntPtr.Zero));
        if(new WindowsPrincipal(WindowsIdentity.GetCurrent()).IsInRole(WindowsBuiltInRole.Administrator))Environment.Exit(1);
        var zero=IntPtr.Zero;
        // 先入组，子孙自动继承。唯一的 Job 句柄随本进程关闭。
        var job=CreateJobObject(zero,null);
        var limits=new byte[144];
        limits[17]=32;
        Check(SetInformationJobObject(job,9,limits,limits.Length));
        Check(AssignProcessToJobObject(job,new IntPtr(-1)));
        IntPtr read,write;
        Check(CreatePipe(out read,out input,zero,0));
        Check(CreatePipe(out output,out write,zero,0));
        Check(CreatePseudoConsole(int.Parse(args[1]),read,write,0,out console)==0);
        CloseHandle(read);
        CloseHandle(write);
        // 标准句柄明写成空，不然子进程会继承本进程的管道，命令结果就不进终端了
        var start=new Startup{size=Marshal.SizeOf(typeof(Startup)),flags=0x100};
        IntPtr size=zero;
        InitializeProcThreadAttributeList(zero,1,0,ref size);
        start.attrs=Marshal.AllocHGlobal(size);
        Check(InitializeProcThreadAttributeList(start.attrs,1,0,ref size));
        Check(UpdateProcThreadAttribute(start.attrs,0,new IntPtr(0x20016),console,new IntPtr(8),zero,zero));
        ProcessInfo pi;
        string exe=Environment.SystemDirectory+@"\WindowsPowerShell\v1.0\powershell.exe";
        SetConsoleCtrlHandler(zero,false); // 上级进程可能忽略 Ctrl+C，会一路传下去，终端里就停不住命令
        Check(CreateProcess(exe,new System.Text.StringBuilder("\""+exe+"\" -NoLogo"),zero,zero,false,0x80000,zero,args[0],ref start,out pi));
        new Thread(ReadInput){IsBackground=true}.Start();
        var pump=new Thread(delegate(){
            byte[] data=new byte[16384];
            int n;
            while(ReadFile(output,data,data.Length,out n,zero)&&n>0)Frame(4,data,n);
        });
        pump.IsBackground=true;
        pump.Start();
        WaitForSingleObject(pi.process,uint.MaxValue);
        int code;
        Check(GetExitCodeProcess(pi.process,out code));
        ClosePseudoConsole(console);
        pump.Join();
        Frame(5,BitConverter.GetBytes(code),4);
    }
    [DllImport(K)] static extern void ClosePseudoConsole(IntPtr h);
}