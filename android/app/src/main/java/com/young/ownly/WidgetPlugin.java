package com.young.ownly;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.widget.RemoteViews;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import org.json.JSONArray;
import org.json.JSONObject;

@CapacitorPlugin(name = "OwnlyWidget")
public class WidgetPlugin extends Plugin {
    static final String PREFS = "ownly_widget";
    static final String QUEUE = "pending_records";
    static final String DATA = "summary";
    static final String CONFIG = "config_";

    @PluginMethod
    public void publish(PluginCall call) {
        JSObject summary = call.getObject("summary");
        if (summary == null) { call.reject("缺少小组件汇总"); return; }
        getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(DATA, summary.toString()).apply();
        refresh(getContext()); call.resolve();
    }

    @PluginMethod
    public void pending(PluginCall call) {
        SharedPreferences prefs = getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        JSArray rows = new JSArray();
        try {
            JSONArray queue = new JSONArray(prefs.getString(QUEUE, "[]"));
            for (int i = 0; i < queue.length(); i++) rows.put(queue.getJSONObject(i));
        } catch (Exception ignored) { }
        JSObject result = new JSObject(); result.put("rows", rows); call.resolve(result);
    }

    @PluginMethod
    public void acknowledge(PluginCall call) {
        String id = call.getString("id");
        if (id == null || id.isEmpty()) { call.reject("缺少流水编号"); return; }
        SharedPreferences prefs = getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        JSONArray old;
        try { old = new JSONArray(prefs.getString(QUEUE, "[]")); } catch (Exception e) { old = new JSONArray(); }
        JSONArray next = new JSONArray();
        for (int i = 0; i < old.length(); i++) {
            JSONObject row = old.optJSONObject(i);
            if (row != null && !id.equals(row.optString("id"))) next.put(row);
        }
        prefs.edit().putString(QUEUE, next.toString()).apply();
        refresh(getContext()); call.resolve();
    }

    static void refresh(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        Class<?>[] providers = new Class<?>[]{OwnlyWidgetProvider.class, OwnlyMediumWidgetProvider.class, OwnlyLargeWidgetProvider.class};
        for (Class<?> cls : providers) {
            int[] ids = manager.getAppWidgetIds(new ComponentName(context, cls));
            for (int id : ids) OwnlyWidgetProvider.update(context, manager, id);
        }
    }

    static JSONObject summary(Context context) {
        try { return new JSONObject(context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(DATA, "{}")); }
        catch (Exception e) { return new JSONObject(); }
    }

    static JSONObject account(Context context, int widgetId, JSONObject data) {
        String selected = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(CONFIG + widgetId, "all");
        JSONArray accounts = data.optJSONArray("accounts");
        if (accounts != null && !"all".equals(selected)) for (int i = 0; i < accounts.length(); i++) {
            JSONObject a = accounts.optJSONObject(i);
            if (a != null && selected.equals(a.optString("id"))) return a;
        }
        JSONObject all = new JSONObject();
        try { all.put("balance", data.optDouble("balance", 0)); } catch (Exception ignored) { }
        return all;
    }

    static boolean glass(Context c, int id) { return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean("glass_" + id, true); }

    static PendingIntent action(Context c, int id, String action, Class<?> cls) {
        Intent intent = new Intent(c, cls); intent.setAction(action); intent.putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id);
        return PendingIntent.getActivity(c, id + action.hashCode(), intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }
}
