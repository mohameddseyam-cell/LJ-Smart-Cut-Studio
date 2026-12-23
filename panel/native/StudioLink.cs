// Windows Native Messaging bridge. Only a loopback job reference is accepted.
// There is no web access, command execution or audio content in this process.
using System;
using System.IO;
using System.IO.Pipes;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Security.AccessControl;
using System.Security.Principal;
using System.Security.Cryptography;
using Microsoft.Win32;

class StudioLink {
    const string Name = "com.ljsmartcut.studio.link";
    static string Root = Directory.GetParent(AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\')).FullName;
    static string StoreId(){
        var file=Path.Combine(Root,"native","edge-store.url");
        if(!File.Exists(file))return null;
        var match=Regex.Match(File.ReadAllText(file).Trim(),@"\Ahttps://microsoftedge\.microsoft\.com/addons/detail/(?:[a-z0-9-]+/)?([a-p]{32})\z");
        return match.Success?match.Groups[1].Value:null;
    }
    static string Id(){
        string folder = Path.GetFullPath(Path.Combine(Root,"browser"));
        folder = Char.ToUpperInvariant(folder[0]) + folder.Substring(1);
        using(var hash=SHA256.Create()){
            var b=hash.ComputeHash(Encoding.Unicode.GetBytes(folder));
            string id="";
            for(int i=0;i<16;i++) id+=(char)('a'+(b[i]>>4))+""+(char)('a'+(b[i]&15));
            return id;
        }
    }
    static string Quote(string s){return "\""+s.Replace("\\","\\\\").Replace("\"","\\\"")+"\"";}
    static void Register(string id,bool remove){
        var dir=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"LJ Smart Cut Studio");
        string file=Path.Combine(dir,Name+".json");
        var exe=Path.Combine(Root,"native","StudioLink.exe");
        if(!remove){
            if(!File.Exists(Path.Combine(Root,"browser","manifest.json")) || !File.Exists(exe))throw new IOException();
            Directory.CreateDirectory(dir);
            var allowed=Quote("chrome-extension://"+id+"/");
            string store=StoreId();
            if(store!=null && store!=id)allowed+=","+Quote("chrome-extension://"+store+"/");
            var manifest="{\"name\":\""+Name+"\",\"description\":\"LJ Studio Link for Premiere Pro\",\"type\":\"stdio\",\"path\":"+Quote(exe)+",\"allowed_origins\":["+allowed+"]}";
            File.WriteAllText(file,manifest,new UTF8Encoding(false));
        }
        foreach(string browser in new string[]{@"Microsoft\Edge",@"Google\Chrome"}){
            var path=@"Software\"+browser+@"\NativeMessagingHosts\"+Name;
            using(var current=Registry.CurrentUser.OpenSubKey(path)){
                var previous=current==null?null:current.GetValue("") as string;
                if(previous!=null && !String.Equals(previous,file,StringComparison.OrdinalIgnoreCase))throw new IOException("Different host already registered.");
                if(remove&&previous==null)continue;
            }
            if(remove)Registry.CurrentUser.DeleteSubKey(path,false);
            else using(var k=Registry.CurrentUser.CreateSubKey(path)){k.SetValue("",file);}
        }
        if(remove && File.Exists(file))File.Delete(file);
    }
    static void Serve(string name){
        var security=new PipeSecurity();
        security.SetAccessRuleProtection(true,false);
        security.AddAccessRule(new PipeAccessRule(new SecurityIdentifier(WellKnownSidType.NetworkSid,null),PipeAccessRights.FullControl,AccessControlType.Deny));
        security.AddAccessRule(new PipeAccessRule(WindowsIdentity.GetCurrent().User,PipeAccessRights.FullControl,AccessControlType.Allow));
        var output=new BinaryWriter(Console.OpenStandardOutput());
        while(true){
            using(var pipe=new NamedPipeServerStream(name,PipeDirection.In,1,PipeTransmissionMode.Byte,PipeOptions.Asynchronous,128,128,security)){
                pipe.WaitForConnection();
                try{
                    byte[] bytes=new byte[38];
                    int n=0;
                    while(n<bytes.Length){
                        var ar=pipe.BeginRead(bytes,n,bytes.Length-n,null,null);
                        if(!ar.AsyncWaitHandle.WaitOne(2500))break;
                        int length=pipe.EndRead(ar);
                        if(length==0)break;
                        n+=length;
                    }
                    var text=Encoding.ASCII.GetString(bytes,0,n);
                    if(!Regex.IsMatch(text,@"\A478(?:5[1-9]|60):[a-f0-9]{32}\z"))continue;
                    var job=Encoding.UTF8.GetBytes(Quote(text));
                    output.Write(job.Length);output.Write(job);output.Flush();
                }catch(IOException){}
            }
        }
    }
    public static int Main(string[] args){
        try{
            string id=Id();
            if(args.Length==1 && (args[0]=="--register"||args[0]=="--unregister")){
                Register(id,args[0]=="--unregister"); return 0;
            }
            if(args.Length==1&&args[0]=="--id"){Console.WriteLine(id);return 0;}
            if(args.Length<1)return 2;
            string store=StoreId();
            if(store!=null&&args[0]=="chrome-extension://"+store+"/")id=store;
            if(args[0]!="chrome-extension://"+id+"/")return 2;
            var input=new BinaryReader(Console.OpenStandardInput());
            int size=input.ReadInt32();
            if(size<6||size>8)return 3;
            string msg=Encoding.UTF8.GetString(input.ReadBytes(size));
            if(msg!="\"edge\""&&msg!="\"chrome\"")return 4;
            var thread=new Thread(delegate(){try{Serve("ljstudio-"+id+"-"+msg.Trim('"'));}catch(Exception){Environment.Exit(5);}});
            thread.IsBackground=true;
            thread.Start();
            // Chrome closes stdin when the extension disconnects.
            input.BaseStream.ReadByte();
            return 0;
        }catch(EndOfStreamException){return 0;}
        catch(Exception){return 1;}
    }
}
