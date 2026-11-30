package de.bonneragenda.app;

import android.app.Activity;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.CalendarContract;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import java.io.File;
import java.io.FileOutputStream;

/**
 * Bonner Agenda als eigenständige App: Die Web-Oberfläche liegt in den Assets, core.js ruft die Quellen
 * direkt aus dem WebView ab (Seite von file:// mit Universalzugriff → keine CORS-Sperre).
 * Diese Klasse ist zugleich die JavaScript-Brücke „AgendaBridge“ (Speichern, Kalender, Teilen, Erinnerungen).
 * Bewusst ohne Bibliotheken und mit möglichst wenigen Klassen (kleine APK).
 */
public class MainActivity extends Activity {
    private WebView web;

    /** Links zu fremden Seiten im Browser öffnen, die App selbst bleibt im WebView. */
    private final class Client extends WebViewClient {
        @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
            if ("file".equals(r.getUrl().getScheme())) return false;
            open(new Intent(Intent.ACTION_VIEW, r.getUrl()));
            return true;
        }
    }

    @Override
    @SuppressWarnings("SetJavaScriptEnabled")
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        // Kanal anlegen – Android 13+ fragt dabei nach der Benachrichtigungs-Erlaubnis
        if (Build.VERSION.SDK_INT >= 26) {
            getSystemService(NotificationManager.class).createNotificationChannel(
                new NotificationChannel(Alarm.CHANNEL, "Erinnerungen an Favoriten", NotificationManager.IMPORTANCE_HIGH));
        }
        web = new WebView(this);
        web.setBackgroundColor(0xfff6f4ef);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(true);
        s.setAllowFileAccessFromFileURLs(true);
        s.setAllowUniversalAccessFromFileURLs(true);
        web.setWebViewClient(new Client());
        web.addJavascriptInterface(this, "AgendaBridge");
        setContentView(web);
        web.loadUrl("file:///android_asset/index.html");
    }

    private boolean open(Intent i) {
        try { startActivity(i); return true; } catch (Exception e) { return false; }
    }

    // ---------- JavaScript-Brücke ----------

    private File file(String name) {
        return new File(getFilesDir(), name.replaceAll("[^a-z-]", "") + ".json");
    }

    @JavascriptInterface public String load(String name) { return Alarm.read(file(name)); }

    @JavascriptInterface public void save(String name, String text) {
        File f = file(name), tmp = new File(f.getPath() + ".tmp");
        try {
            FileOutputStream o = new FileOutputStream(tmp);
            o.write(text.getBytes("UTF-8"));
            o.close();
            tmp.renameTo(f); // atomar: kein halb geschriebener Datenstand bei Abbruch
        } catch (Exception ignored) { }
    }

    @JavascriptInterface public boolean calendar(String title, String location, String desc, double begin, double end, boolean allDay) {
        return open(new Intent(Intent.ACTION_INSERT, CalendarContract.Events.CONTENT_URI)
            .putExtra(CalendarContract.Events.TITLE, title)
            .putExtra(CalendarContract.Events.EVENT_LOCATION, location)
            .putExtra(CalendarContract.Events.DESCRIPTION, desc)
            .putExtra(CalendarContract.EXTRA_EVENT_BEGIN_TIME, (long) begin)
            .putExtra(CalendarContract.EXTRA_EVENT_END_TIME, (long) end)
            .putExtra(CalendarContract.EXTRA_EVENT_ALL_DAY, allDay));
    }

    @JavascriptInterface public boolean share(String title, String text) {
        Intent i = new Intent(Intent.ACTION_SEND).setType("text/plain")
            .putExtra(Intent.EXTRA_SUBJECT, title).putExtra(Intent.EXTRA_TEXT, text);
        return open(Intent.createChooser(i, null));
    }

    /** Ersetzt alle Erinnerungs-Alarme: JSON-Liste [{tag, at, title, text, url}]. */
    @JavascriptInterface public void setReminders(String json) {
        String old = Alarm.read(file("alarms"));
        save("alarms", json);
        Alarm.schedule(this, old, json);
    }

    @Override
    public void onBackPressed() {
        if (web.canGoBack()) web.goBack();
        else super.onBackPressed();
    }
}
