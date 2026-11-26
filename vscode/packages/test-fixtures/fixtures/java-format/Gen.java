import java.util.*;
import java.io.*;
public class Gen {
    public static void main(String[] a) throws Exception {
        Random r = new Random(42);
        String[] formats = {"%f","%.0f","%.1f","%.2f","%.3f","%.8f","%10.2f","%-10.2f|","%010.3f","%+.2f","% .2f","%,.2f","%(.2f","%(10.2f","%,010.2f","%e","%.0e","%.3e","%E","%.2E","%g","%.0g","%.2g","%.10g","%G","%s","%S","%10s","%-10s|","%.2s","%b","%h","%n","%%","%5%","%-5%|","x%.2fy","%08.3f","%+,.1f","%+010.2f","%(08.1f","%.1f%%","%#.0f","%#.0e","%,g","%+e","%0e","%-e","%10e","%.f","%d","%x","%c","%a","%tY","%1$f","%<f","%.1f %.1f","%","abc","%q","%-f","%0f","%+ f","%-0f","%--f","%,e","%#g","%(e","%(g","%+g"};
        double[] specials = {0.0, -0.0, 1.0, -1.0, 0.5, 1.5, 2.5, 0.125, 1.005, 2.675, 0.045, 1e-7, 1e7, 1e-3, 9.9999995, 99999.95, 999999.5, 0.1, 0.30000000000000004, 123456789.123456789, 1e20, 1e21, 1.7976931348623157E308, 4.9E-324, Double.NaN, Double.POSITIVE_INFINITY, Double.NEGATIVE_INFINITY, 12345.678, 0.000123456, 1234567, 5e-5, 0.00009999, 100, 1000, 0.0001, 99.5, 0.95, 9.5, 5, 0.05, 0.005};
        List<double[]> vals = new ArrayList<>();
        PrintWriter w = new PrintWriter(new FileWriter("oracle.json"));
        w.println("[");
        boolean first = true;
        List<Double> nums = new ArrayList<>();
        for (double d : specials) nums.add(d);
        for (int i = 0; i < 60; i++) {
            double base = r.nextDouble();
            int ex = r.nextInt(30) - 12;
            nums.add(base * Math.pow(10, ex) * (r.nextBoolean() ? 1 : -1));
            nums.add(Math.round(base * 1000) / 1000.0 * Math.pow(10, r.nextInt(6) - 3));
        }
        for (String f : formats) for (double d : nums) {
            String out;
            try { out = String.format(Locale.ROOT, f, d); } catch (Exception e) { out = null; }
            if (!first) w.println(",");
            first = false;
            w.print("{\"f\":" + q(f) + ",\"v\":" + q(Double.toString(d)) + ",\"o\":" + (out == null ? "null" : q(out)) + "}");
        }
        w.println("\n]");
        w.close();
    }
    static String q(String s) {
        StringBuilder b = new StringBuilder("\"");
        for (char c : s.toCharArray()) {
            if (c == '"') b.append("\\\""); else if (c == '\\') b.append("\\\\"); else if (c < 0x20 || c > 0x7e) b.append(String.format("\\u%04x", (int) c)); else b.append(c);
        }
        return b.append('"').toString();
    }
}
