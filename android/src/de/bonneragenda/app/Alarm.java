package de.bonneragenda.app;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.RandomAccessFile;

/**
 * Erinnerungen an Favoriten: plant Android-Alarme und zeigt bei Fälligkeit die Benachrichtigung.
 * Nach einem Neustart des Geräts werden die gespeicherten Alarme neu geplant.
 * Inhalte stammen immer aus der eigenen Datei alarms.json, nie aus dem Intent.
 */
public class Alarm extends BroadcastReceiver {
    static final String CHANNEL = "remind";
    private static final String ACTION = "de.bonneragenda.app.REMIND";

    @Override
    public void onReceive(Context ctx, Intent in) {
        String json = read(new File(ctx.getFilesDir(), "alarms.json"));
        if (!ACTION.equals(in.getAction())) { schedule(ctx, null, json); return; } // Gerät neu gestartet / App aktualisiert
        JSONObject r = find(json, in.getData() == null ? null : in.getData().getSchemeSpecificPart());
        if (r == null) return;
        Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(ctx, CHANNEL) : new Notification.Builder(ctx);
        b.setSmallIcon(android.R.drawable.ic_popup_reminder)
            .setContentTitle(r.optString("title"))
            .setContentText(r.optString("text"))
            .setAutoCancel(true)
            .setPriority(Notification.PRIORITY_HIGH)
            .setContentIntent(PendingIntent.getActivity(ctx, 0,
                new Intent(Intent.ACTION_VIEW, Uri.parse(r.optString("url", "https://www.bonn.de"))), PendingIntent.FLAG_IMMUTABLE));
        ctx.getSystemService(NotificationManager.class).notify(r.optString("tag").hashCode(), b.build());
    }

    /** Alte Alarme (oldJson) abbestellen, neue (json) planen. */
    static void schedule(Context ctx, String oldJson, String json) {
        AlarmManager am = ctx.getSystemService(AlarmManager.class);
        try {
            JSONArray old = new JSONArray(oldJson == null ? "[]" : oldJson);
            for (int i = 0; i < old.length(); i++) am.cancel(pending(ctx, old.getJSONObject(i).optString("tag")));
            JSONArray list = new JSONArray(json == null ? "[]" : json);
            long now = System.currentTimeMillis();
            for (int i = 0; i < list.length(); i++) {
                JSONObject r = list.getJSONObject(i);
                long at = r.optLong("at");
                if (at < now - 3600000L) continue; // längst vorbei (z. B. Gerät war aus)
                am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, Math.max(at, now + 1000), pending(ctx, r.optString("tag")));
            }
        } catch (Exception ignored) { }
    }

    private static PendingIntent pending(Context ctx, String tag) {
        Intent i = new Intent(ACTION, Uri.fromParts("agenda", tag, null), ctx, Alarm.class);
        return PendingIntent.getBroadcast(ctx, 0, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static JSONObject find(String json, String tag) {
        try {
            JSONArray list = new JSONArray(json);
            for (int i = 0; i < list.length(); i++) if (list.getJSONObject(i).optString("tag").equals(tag)) return list.getJSONObject(i);
        } catch (Exception ignored) { }
        return null;
    }

    static String read(File f) {
        try {
            RandomAccessFile r = new RandomAccessFile(f, "r");
            byte[] b = new byte[(int) r.length()];
            r.readFully(b);
            r.close();
            return new String(b, "UTF-8");
        } catch (Exception e) {
            return null;
        }
    }
}
