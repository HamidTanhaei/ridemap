package com.hamidtanhaei.ridemap;

import android.content.Context;
import android.content.Intent;
import android.hardware.Sensor;
import android.hardware.SensorManager;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.Arrays;

/** JS bridge for the cadence-lab recorder (see SensorRecorderService). */
@CapacitorPlugin(name = "SensorRecorder")
public class SensorRecorderPlugin extends Plugin {

    @PluginMethod
    public void available(PluginCall call) {
        SensorManager sm = (SensorManager) getContext().getSystemService(Context.SENSOR_SERVICE);
        JSObject r = new JSObject();
        r.put("gyro", sm.getDefaultSensor(Sensor.TYPE_GYROSCOPE) != null);
        r.put("accel", sm.getDefaultSensor(Sensor.TYPE_ACCELEROMETER) != null);
        call.resolve(r);
    }

    @PluginMethod
    public void start(PluginCall call) {
        String id = call.getString("sessionId");
        if (id == null || !id.matches("[A-Za-z0-9-]{8,64}")) { call.reject("bad sessionId"); return; }
        if (SensorRecorderService.current != null) { call.reject("already recording"); return; }
        Context ctx = getContext();
        Intent i = new Intent(ctx, SensorRecorderService.class).putExtra("sessionId", id);
        try { ContextCompat.startForegroundService(ctx, i); } catch (Exception e) { call.reject("could not start: " + e.getMessage()); return; }
        call.resolve(new JSObject().put("ok", true));
    }

    @PluginMethod
    public void stop(PluginCall call) {
        SensorRecorderService s = SensorRecorderService.current;
        if (s == null) { call.resolve(new JSObject().put("ok", true).put("wasRunning", false)); return; }
        s.finish(() -> call.resolve(new JSObject().put("ok", true).put("wasRunning", true)));
    }

    @PluginMethod
    public void status(PluginCall call) {
        SensorRecorderService s = SensorRecorderService.current;
        JSObject r = new JSObject();
        r.put("running", s != null);
        if (s != null) {
            r.put("sessionId", s.sessionId);
            r.put("gyro", s.gyroCount);
            r.put("accel", s.accelCount);
            r.put("batches", s.batchesWritten);
            r.put("elapsedMs", (android.os.SystemClock.elapsedRealtimeNanos() - s.startNs) / 1_000_000);
            r.put("foreground", s.foreground);
            r.put("foregroundType", s.fgType);
        }
        call.resolve(r);
    }

    /** Sessions that still have files on the phone: [{sessionId, batches:[n…], meta}] */
    @PluginMethod
    public void listSessions(PluginCall call) {
        JSArray out = new JSArray();
        File[] dirs = SensorRecorderService.root(getContext()).listFiles();
        if (dirs != null) for (File d : dirs) {
            if (!d.isDirectory()) continue;
            JSObject o = new JSObject();
            o.put("sessionId", d.getName());
            JSArray b = new JSArray();
            File[] files = d.listFiles((dd, n) -> n.startsWith("batch-") && n.endsWith(".csv"));
            if (files != null) {
                int[] idx = new int[files.length];
                for (int k = 0; k < files.length; k++) idx[k] = Integer.parseInt(files[k].getName().replace("batch-", "").replace(".csv", ""));
                Arrays.sort(idx);
                for (int v : idx) b.put(v);
            }
            o.put("batches", b);
            File meta = new File(d, "meta.json");
            try { if (meta.exists()) o.put("meta", new String(Files.readAllBytes(meta.toPath()), StandardCharsets.UTF_8)); } catch (Exception ignored) { }
            out.put(o);
        }
        call.resolve(new JSObject().put("sessions", out));
    }

    File batchFile(PluginCall call) {
        String id = call.getString("sessionId");
        Integer index = call.getInt("index");
        if (id == null || index == null || !id.matches("[A-Za-z0-9-]{8,64}")) return null;
        return new File(new File(SensorRecorderService.root(getContext()), id), "batch-" + index + ".csv");
    }

    @PluginMethod
    public void readBatch(PluginCall call) {
        File f = batchFile(call);
        if (f == null || !f.exists()) { call.reject("no such batch"); return; }
        try { call.resolve(new JSObject().put("csv", new String(Files.readAllBytes(f.toPath()), StandardCharsets.UTF_8))); }
        catch (Exception e) { call.reject(e.getMessage()); }
    }

    /** The server has it: delete the local copy. */
    @PluginMethod
    public void ackBatch(PluginCall call) {
        File f = batchFile(call);
        if (f != null) f.delete();
        call.resolve(new JSObject().put("ok", true));
    }

    @PluginMethod
    public void deleteSession(PluginCall call) {
        String id = call.getString("sessionId");
        SensorRecorderService s = SensorRecorderService.current;
        if (id == null || !id.matches("[A-Za-z0-9-]{8,64}") || (s != null && id.equals(s.sessionId))) { call.reject("cannot delete"); return; }
        File d = new File(SensorRecorderService.root(getContext()), id);
        File[] files = d.listFiles();
        if (files != null) for (File f : files) f.delete();
        d.delete();
        call.resolve(new JSObject().put("ok", true));
    }
}
