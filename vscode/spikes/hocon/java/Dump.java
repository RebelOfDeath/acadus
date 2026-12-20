import com.typesafe.config.*;
import java.io.File;
import java.util.*;

/**
 * Builds the config the way AcadusConfig.buildConfig does, for one case directory, and prints JSON.
 * Case directory: reference.conf, user.conf, project.conf (each optional). Other files are there for includes.
 * Output: one JSON object {"full": ..., "override": ..., "errors": [...], "typed": {...}}.
 * Typed paths come from an optional typed.txt: lines "<kind> <path>" with kind in string,int,double,bool,duration-ms,bytes.
 */
public class Dump {
    static String json(Config c) {
        return c.root().render(ConfigRenderOptions.concise().setJson(true));
    }
    static String q(String s) {
        StringBuilder b = new StringBuilder("\"");
        for (char ch : s.toCharArray()) {
            if (ch == '"' || ch == '\\') b.append('\\').append(ch);
            else if (ch == '\n') b.append("\\n");
            else if (ch == '\r') b.append("\\r");
            else if (ch < 0x20) b.append(String.format("\\u%04x", (int) ch));
            else b.append(ch);
        }
        return b.append('"').toString();
    }

    public static void main(String[] args) throws Exception {
        // One directory: print its JSON. Several (batch, used by the fuzzer): one line per directory.
        for (String a : args) System.out.println(run(new File(a)));
    }

    static String run(File dir) throws Exception {
        List<String> errors = new ArrayList<>();
        File refFile = new File(dir, "reference.conf");
        File userFile = new File(dir, "user.conf");
        File projectFile = new File(dir, "project.conf");

        Config reference = refFile.exists() ? ConfigFactory.parseFile(refFile) : ConfigFactory.empty();
        Config user = ConfigFactory.empty();
        if (userFile.exists()) {
            try { user = ConfigFactory.parseFile(userFile); } catch (Exception e) { errors.add("user: " + e.getClass().getSimpleName() + ": " + e.getMessage()); }
        }
        Config project = ConfigFactory.empty();
        boolean keyRemoved = false;
        if (projectFile.exists()) {
            try {
                Config parsed = ConfigFactory.parseFile(projectFile);
                if (parsed.hasPath("acadus.ai.http.api-key")) { parsed = parsed.withoutPath("acadus.ai.http.api-key"); keyRemoved = true; }
                project = parsed;
            } catch (Exception e) { errors.add("project: " + e.getClass().getSimpleName() + ": " + e.getMessage()); }
        }
        Config overrideOnly = project.withFallback(user);
        Config full = null;
        try {
            full = overrideOnly.withFallback(reference).resolve();
        } catch (Exception e) {
            errors.add("resolve: " + e.getClass().getSimpleName() + ": " + e.getMessage());
        }
        StringBuilder out = new StringBuilder("{");
        out.append("\"full\":").append(full == null ? "null" : json(full));
        String over = "null";
        try { Config o = overrideOnly.resolve(ConfigResolveOptions.defaults().setAllowUnresolved(true)); over = o.isResolved() ? json(o) : "\"<unresolved>\""; } catch (Exception e) { errors.add("override: " + e.getMessage()); }
        out.append(",\"override\":").append(over);
        out.append(",\"keyRemoved\":").append(keyRemoved);
        out.append(",\"errors\":[");
        for (int i = 0; i < errors.size(); i++) { if (i > 0) out.append(','); out.append(q(errors.get(i))); }
        out.append("],\"typed\":{");
        File typed = new File(dir, "typed.txt");
        if (typed.exists() && full != null) {
            boolean first = true;
            for (String line : java.nio.file.Files.readAllLines(typed.toPath())) {
                if (line.isBlank() || line.startsWith("#")) continue;
                String[] p = line.trim().split("\\s+", 2);
                String v;
                try {
                    switch (p[0]) {
                        case "string": v = q(full.getString(p[1])); break;
                        case "int": v = String.valueOf(full.getInt(p[1])); break;
                        case "double": v = String.valueOf(full.getDouble(p[1])); break;
                        case "bool": v = String.valueOf(full.getBoolean(p[1])); break;
                        case "duration-ms": v = String.valueOf(full.getDuration(p[1], java.util.concurrent.TimeUnit.MILLISECONDS)); break;
                        case "bytes": v = String.valueOf(full.getBytes(p[1])); break;
                        case "has": v = String.valueOf(full.hasPath(p[1])); break;
                        default: v = "\"?\"";
                    }
                } catch (Exception e) { v = "{\"error\":" + q(e.getClass().getSimpleName()) + "}"; }
                if (!first) out.append(',');
                first = false;
                out.append(q(p[0] + " " + p[1])).append(':').append(v);
            }
        }
        out.append("}}");
        return out.toString();
    }
}
