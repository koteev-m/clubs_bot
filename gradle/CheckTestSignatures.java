import java.io.File;
import java.lang.reflect.Method;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.ServiceLoader;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestFactory;
import org.junit.jupiter.api.TestTemplate;
import org.junit.platform.commons.support.AnnotationSupport;
import org.junit.platform.engine.TestEngine;

// Run with each module's own test classpath. Discovery alone cannot report a method it ignored.
class CheckTestSignatures {
    public static void main(String[] roots) throws Exception {
        boolean vintage = ServiceLoader.load(TestEngine.class).stream()
                .anyMatch(engine -> engine.type().getName().equals("org.junit.vintage.engine.VintageTestEngine"));
        var errors = new ArrayList<String>();
        int checked = 0;
        for (String root : roots) {
            Path dir = Path.of(root);
            if (!Files.isDirectory(dir)) continue;
            try (var files = Files.walk(dir)) {
                for (Path file : files.filter(p -> p.toString().endsWith(".class")).toList()) {
                    String name = dir.relativize(file).toString().replace(File.separatorChar, '.');
                    if (name.equals("module-info.class") || name.endsWith("$DefaultImpls.class")) continue;
                    Class<?> type = Class.forName(name.substring(0, name.length() - ".class".length()), false,
                            CheckTestSignatures.class.getClassLoader());
                    // Include declarations in base classes and interfaces inherited by concrete tests.
                    for (Method method : type.getDeclaredMethods()) {
                        if (method.isBridge() || method.isSynthetic()) continue;
                        if (check(method, vintage, errors)) checked++;
                    }
                }
            }
        }
        if (!errors.isEmpty()) throw new IllegalStateException(String.join("\n", errors));
        System.out.println("Checked " + checked + " JUnit method signatures");
    }

    private static boolean check(Method method, boolean vintage, List<String> errors) {
        boolean legacy = Arrays.stream(method.getDeclaredAnnotations())
                .anyMatch(a -> a.annotationType().getName().equals("org.junit.Test"));
        // AnnotationSupport also resolves composed annotations such as @ParameterizedTest.
        boolean ordinary = legacy || AnnotationSupport.isAnnotated(method, Test.class)
                || AnnotationSupport.isAnnotated(method, TestTemplate.class);
        boolean factory = AnnotationSupport.isAnnotated(method, TestFactory.class);
        if (legacy && !vintage) errors.add(method + " requires JUnit Vintage or Jupiter @Test");
        if (ordinary && method.getReturnType() != void.class) errors.add(method + " must return void");
        if (factory && method.getReturnType() == void.class) errors.add(method + " must return dynamic tests");
        return ordinary || factory;
    }
}
