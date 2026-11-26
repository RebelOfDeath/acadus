import java.nio.file.*;
import java.util.*;
import java.io.*;
public class GenGlob {
    public static void main(String[] a) throws Exception {
        String[] globs = {"*.csv","data/*.csv","data/**/*.csv","data/**","**/*.csv","**","src/*.py","*/*.py","a?c","a?","?","[abc]*","[!abc]*","[a-c]x","[^a]x","[-a]x","[a-]x","[]a]x","x[[]y","{a,b}","{a,b}.txt","x/{a,b}*.txt","{a,{b,c}}","{a,b","a}","a\\*b","a\\?","a\\{b","a*b*c","*","*/","/*","a/**/b","a/**b","**/a/**","a.b","a+b","a(b)","a|b","a$","^a","[a-z]*.[ch]","data/[0-9][0-9]/*","x[","x[a","[z-a]","[/]","a[b-]","\\","a\\","#","é*","*é","日本/*.txt","a b/*.csv","data/**/",".*","*.*","**.csv","a,b","{}","{,}","{a,}","data/{a,b}/{c,d}.csv","[a-c-e]","[a&&b]","[a\\]b]","a[!]b]"};
        String[] paths = {"a.csv","data/a.csv","data/x/a.csv","data/x/y/a.csv","data/","data","x/a.csv","src/m.py","src/sub/m.py","m.py","abc","abd","ac","a","b","ab","x","xy","ax","bx","cx","dx","-x","]x","x[y","a.txt","b.txt","x/a1.txt","x/b.txt","x/c.txt","{a,b}","a*b","a?","a{b","aXbYc","abc","a/b","a/x/b","a/x/y/b","a/xb","a.b","a+b","a(b)","a|b","a$","^a","m.c","m.h","m.o","data/12/x","data/1a/x",".hidden","a.b.c","é","éx","xé","日本/a.txt","a b/c.csv","a,b","a]b","a&b","a\\b","a}","a-b","z","","/","/a","a/","./a"};
        PrintWriter w = new PrintWriter(new FileWriter("glob-oracle.json"));
        w.println("["); boolean first = true;
        for (String g : globs) for (String p : paths) {
            boolean m; boolean err = false;
            try { PathMatcher pm = FileSystems.getDefault().getPathMatcher("glob:" + g); m = pm.matches(Paths.get(p)); } catch (Exception e) { m = false; err = true; }
            if (!first) w.println(","); first = false;
            w.print("[" + q(g) + "," + q(p) + "," + m + "]");
        }
        w.println("\n]"); w.close();
    }
    static String q(String s) { StringBuilder b = new StringBuilder("\""); for (char c : s.toCharArray()) { if (c=='"') b.append("\\\""); else if (c=='\\') b.append("\\\\"); else if (c<0x20||c>0x7e) b.append(String.format("\\u%04x",(int)c)); else b.append(c);} return b.append('"').toString(); }
}
