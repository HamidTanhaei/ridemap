package com.hamidtanhaei.ridemap;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.os.Build;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;
import androidx.core.app.NotificationCompat;
import org.json.JSONObject;
import java.io.File;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;

/**
 * Cadence lab, phase 1: records raw gyroscope (rad/s) and accelerometer (m/s², incl. gravity) at a 50 Hz target
 * while the phone is in a pocket (foreground service + partial wake lock, screen may be off).
 * Every sample keeps its own monotonic timestamp; samples go to 10-second CSV batch files
 * (files/sensorlab/<session>/batch-<n>.csv, lines "g|a,tMs,x,y,z") that stay until the app uploads + acks them.
 */
public class SensorRecorderService extends Service implements SensorEventListener {
    static volatile SensorRecorderService current;
    static final int NOTIF_ID = 4711;
    static final String CHANNEL = "sensorlab";
    static final int PERIOD_US = 20000;          // 50 Hz target
    static final double BATCH_MS = 10000;

    String sessionId;
    File dir;
    long startNs, wallStart;
    final long[] tsOffset = {Long.MIN_VALUE, Long.MIN_VALUE}; // per sensor: event clock → elapsedRealtime
    HandlerThread thread;
    Handler handler;
    SensorManager sm;
    Sensor gyro, accel;
    PowerManager.WakeLock wakeLock;
    final StringBuilder buf = new StringBuilder(96 * 1024);
    int batchIndex = 0;
    double batchStartMs = -1;
    volatile long gyroCount = 0, accelCount = 0;
    volatile int batchesWritten = 0;
    volatile boolean foreground = false;
    volatile String fgType = "none";
    boolean finished = false;

    static File root(android.content.Context c) { return new File(c.getFilesDir(), "sensorlab"); }

    @Override public IBinder onBind(Intent intent) { return null; }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null || current != null) { if (intent == null) stopSelf(); return START_NOT_STICKY; }
        sessionId = intent.getStringExtra("sessionId");
        startForegroundCompat();
        dir = new File(root(this), sessionId);
        dir.mkdirs();
        sm = (SensorManager) getSystemService(SENSOR_SERVICE);
        gyro = sm.getDefaultSensor(Sensor.TYPE_GYROSCOPE);
        accel = sm.getDefaultSensor(Sensor.TYPE_ACCELEROMETER);
        PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
        wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "ridemap:sensorlab");
        wakeLock.acquire(6L * 3600 * 1000);
        thread = new HandlerThread("sensorlab");
        thread.start();
        handler = new Handler(thread.getLooper());
        startNs = SystemClock.elapsedRealtimeNanos();
        wallStart = System.currentTimeMillis();
        writeMeta(null);
        if (gyro != null) sm.registerListener(this, gyro, PERIOD_US, handler);
        if (accel != null) sm.registerListener(this, accel, PERIOD_US, handler);
        current = this;
        return START_NOT_STICKY;
    }

    void startForegroundCompat() {
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationChannel ch = new NotificationChannel(CHANNEL, "Cadence lab recording", NotificationManager.IMPORTANCE_LOW);
            nm.createNotificationChannel(ch);
        }
        Intent open = new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent pi = PendingIntent.getActivity(this, 0, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        Notification n = new NotificationCompat.Builder(this, CHANNEL)
            .setContentTitle("Cadence lab is recording")
            .setContentText("Gyroscope + accelerometer · tap to open RideMap")
            .setSmallIcon(getApplicationInfo().icon)
            .setOngoing(true)
            .setContentIntent(pi)
            .build();
        try {
            if (Build.VERSION.SDK_INT >= 34) {
                try { startForeground(NOTIF_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_HEALTH); fgType = "health"; }
                catch (Exception e) { startForeground(NOTIF_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION); fgType = "location"; }
            } else { startForeground(NOTIF_ID, n); fgType = "default"; }
            foreground = true;
        } catch (Exception e) {
            foreground = false; // keeps recording while the app is open; may stop with the screen off
        }
    }

    @Override
    public void onSensorChanged(SensorEvent e) {
        if (finished) return;
        boolean isGyro = e.sensor.getType() == Sensor.TYPE_GYROSCOPE;
        int k = isGyro ? 0 : 1;
        if (tsOffset[k] == Long.MIN_VALUE) {
            // a few devices stamp sensor events on a different clock: align once to elapsedRealtime
            long now = SystemClock.elapsedRealtimeNanos();
            tsOffset[k] = Math.abs(e.timestamp - now) > 5_000_000_000L ? now - e.timestamp : 0;
        }
        double tMs = (e.timestamp + tsOffset[k] - startNs) / 1e6;
        if (batchStartMs < 0) batchStartMs = tMs;
        buf.append(isGyro ? 'g' : 'a').append(',').append(Math.round(tMs * 1000) / 1000.0).append(',')
           .append(e.values[0]).append(',').append(e.values[1]).append(',').append(e.values[2]).append('\n');
        if (isGyro) gyroCount++; else accelCount++;
        if (tMs - batchStartMs >= BATCH_MS) flush();
    }

    @Override public void onAccuracyChanged(Sensor sensor, int accuracy) { }

    void flush() {
        if (buf.length() == 0) return;
        try {
            File tmp = new File(dir, "batch-" + batchIndex + ".tmp");
            try (FileOutputStream out = new FileOutputStream(tmp)) { out.write(buf.toString().getBytes(StandardCharsets.UTF_8)); }
            tmp.renameTo(new File(dir, "batch-" + batchIndex + ".csv"));
            batchIndex++;
            batchesWritten++;
        } catch (Exception ignored) { }
        buf.setLength(0);
        batchStartMs = -1;
    }

    JSONObject sensorInfo(Sensor s) throws Exception {
        JSONObject o = new JSONObject();
        if (s == null) { o.put("available", false); return o; }
        o.put("available", true).put("name", s.getName()).put("vendor", s.getVendor()).put("version", s.getVersion())
         .put("resolution", s.getResolution()).put("maxRange", s.getMaximumRange()).put("minDelayUs", s.getMinDelay())
         .put("maxDelayUs", s.getMaxDelay()).put("fifoMax", s.getFifoMaxEventCount());
        return o;
    }

    void writeMeta(Long endedAt) {
        try {
            JSONObject m = new JSONObject();
            m.put("sessionId", sessionId).put("startedAt", wallStart).put("monotonicStartNs", startNs)
             .put("manufacturer", Build.MANUFACTURER).put("model", Build.MODEL).put("device", Build.DEVICE)
             .put("android", Build.VERSION.RELEASE).put("sdk", Build.VERSION.SDK_INT)
             .put("targetPeriodUs", PERIOD_US).put("foreground", foreground).put("foregroundType", fgType)
             .put("units", new JSONObject().put("gyro", "rad/s").put("accel", "m/s^2 (incl. gravity)").put("tMs", "ms since start, monotonic"))
             .put("gyro", sensorInfo(gyro)).put("accel", sensorInfo(accel))
             .put("gyroCount", gyroCount).put("accelCount", accelCount).put("batches", batchesWritten);
            if (endedAt != null) m.put("endedAt", endedAt.longValue()).put("durationMs", (SystemClock.elapsedRealtimeNanos() - startNs) / 1_000_000);
            File tmp = new File(dir, "meta.tmp");
            try (FileOutputStream out = new FileOutputStream(tmp)) { out.write(m.toString().getBytes(StandardCharsets.UTF_8)); }
            tmp.renameTo(new File(dir, "meta.json"));
        } catch (Exception ignored) { }
    }

    /** Stop sensors, write the last batch + final meta, then call done on the main thread. */
    void finish(Runnable done) {
        if (finished) { if (done != null) new Handler(Looper.getMainLooper()).post(done); return; }
        sm.unregisterListener(this);
        handler.post(() -> {
            flush();
            finished = true;
            writeMeta(System.currentTimeMillis());
            new Handler(Looper.getMainLooper()).post(() -> {
                current = null;
                stopForeground(true);
                stopSelf();
                if (done != null) done.run();
            });
        });
    }

    @Override
    public void onDestroy() {
        if (!finished && sm != null) {
            sm.unregisterListener(this);
            if (handler != null) handler.post(() -> { flush(); finished = true; writeMeta(System.currentTimeMillis()); });
        }
        if (thread != null) thread.quitSafely();
        if (wakeLock != null && wakeLock.isHeld()) wakeLock.release();
        current = null;
        super.onDestroy();
    }
}
