// Prints what is on the screen of the emulator. `uiautomator dump` first waits for the screen to be still and
// gives up on a spinner or a countdown, so the end to end run reads the accessibility tree with this instead.
import android.app.UiAutomation;
import android.graphics.Rect;
import android.view.accessibility.AccessibilityNodeInfo;

public final class E2eScreen {
    public static void main(String[] args) throws Exception {
        // The wrapper is how the uiautomator command of Android itself connects from a shell.
        Class<?> wrapper = Class.forName("com.android.uiautomator.core.UiAutomationShellWrapper");
        Object shell = wrapper.getConstructor().newInstance();
        wrapper.getMethod("connect").invoke(shell);
        try {
            UiAutomation automation = (UiAutomation) wrapper.getMethod("getUiAutomation").invoke(shell);
            StringBuilder out = new StringBuilder();
            // A new connection may not have the window yet.
            for (int attempt = 0; attempt < 30 && out.length() == 0; attempt++) {
                if (attempt > 0) Thread.sleep(100);
                AccessibilityNodeInfo root = automation.getRootInActiveWindow();
                if (root != null) print(root, out);
            }
            System.out.println("<hierarchy>" + out + "</hierarchy>");
        } finally {
            wrapper.getMethod("disconnect").invoke(shell);
        }
        System.exit(0);
    }

    private static void print(AccessibilityNodeInfo node, StringBuilder out) {
        if (node.isVisibleToUser()) {
            Rect bounds = new Rect();
            node.getBoundsInScreen(bounds);
            out.append("<node text=\"").append(escape(node.getText()))
                .append("\" content-desc=\"").append(escape(node.getContentDescription()))
                .append("\" class=\"").append(escape(node.getClassName()))
                .append("\" enabled=\"").append(node.isEnabled())
                .append("\" bounds=\"[").append(bounds.left).append(',').append(bounds.top)
                .append("][").append(bounds.right).append(',').append(bounds.bottom).append("]\" />");
        }
        for (int i = 0; i < node.getChildCount(); i++) {
            AccessibilityNodeInfo child = node.getChild(i);
            if (child != null) print(child, out);
        }
    }

    private static String escape(CharSequence value) {
        if (value == null) return "";
        return value.toString().replace("&", "&amp;").replace("\"", "&quot;").replace("<", "&lt;").replace(">", "&gt;").replace("\n", "&#10;");
    }
}
