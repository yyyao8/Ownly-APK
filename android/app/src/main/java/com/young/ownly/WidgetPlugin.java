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


    static String today() {
        java.text.SimpleDateFormat format = new java.text.SimpleDateFormat("yyyy-MM-dd", java.util.Locale.CHINA);
        format.setTimeZone(java.util.TimeZone.getTimeZone("Asia/Shanghai"));
        return format.format(new java.util.Date());
    }

    // Single process. A snapshot replaces exactly the rows committed by this
    // reader. New writes during the IndexedDB transaction remain in the queue.
    @PluginMethod
    public void publish(PluginCall call) {
        try {
            synchronized (WidgetPlugin.class) {
                SharedPreferences prefs = getContext().getSharedPreferences(PREFS, 0);
                JSONArray queue = new JSONArray(prefs.getString(QUEUE, "[]"));
                JSONArray acknowledged = call.getArray("acknowledged");
                java.util.Set<String> done = new java.util.HashSet<>();
                for (int i=0; i<acknowledged.length(); i++) done.add(acknowledged.getString(i));
                JSONArray keep = new JSONArray();
                for (int i=0; i<queue.length(); i++) {
                    JSONObject row = queue.getJSONObject(i);
                    if (!done.contains(row.getString("id"))) keep.put(row);
                }
                if (!prefs.edit().putString(DATA, call.getObject("summary").toString())
                        .putString(QUEUE, keep.toString()).commit()) throw new java.io.IOException();
            }
            refresh(getContext());
            call.resolve();
        } catch (Exception e) { call.reject("刷新小组件失败"); }
    }

    @PluginMethod
    public void pending(PluginCall call) {
        try {
            JSObject result = new JSObject();
            result.put("rows", new JSArray(getContext().getSharedPreferences(PREFS,0).getString(QUEUE,"[]")));
            call.resolve(result);
        } catch (Exception e) { call.reject("待处理流水读取失败，已保留原始数据"); }
    }

    static synchronized void enqueue(Context c, JSONObject row) throws Exception {
        SharedPreferences prefs = c.getSharedPreferences(PREFS,0);
        JSONArray accounts = summary(c).getJSONArray("accounts");
        boolean active = false;
        for (int i=0;i<accounts.length();i++) {
            if (accounts.getJSONObject(i).getString("id").equals(row.getString("accountId"))) active=true;
        }
        if (!active) throw new IllegalArgumentException();
        JSONArray queue = new JSONArray(prefs.getString(QUEUE,"[]"));
        JSONArray next = new JSONArray();
        for (int i=0; i<queue.length(); i++) {
            JSONObject old = queue.getJSONObject(i);
            if (!old.getString("id").equals(row.getString("id"))) next.put(old);
        }
        next.put(row);
        if (!prefs.edit().putString(QUEUE,next.toString()).commit()) throw new java.io.IOException();
    }

    @PluginMethod
    public void preview(PluginCall call) {
        JSArray images = new JSArray();
        JSONObject data = summary(getContext());
        for (int size=0; size<3; size++) {
            android.graphics.Bitmap bitmap = Card.draw(data, account(getContext(), -1, data), size, false, call.getBoolean("transparent", false),
                    size==0 ? 160 : 320, size==2 ? 336 : 152, 3);
            java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream();
            bitmap.compress(android.graphics.Bitmap.CompressFormat.PNG,100,out);
            images.put("data:image/png;base64," + android.util.Base64.encodeToString(out.toByteArray(), android.util.Base64.NO_WRAP));
        }
        JSObject result = new JSObject();
        result.put("images", images);
        call.resolve(result);
    }

    static synchronized void refresh(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        Class<?>[] providers = new Class<?>[]{OwnlyWidgetProvider.class, OwnlyMediumWidgetProvider.class, OwnlyLargeWidgetProvider.class};
        for (Class<?> cls : providers) {
            int[] ids = manager.getAppWidgetIds(new ComponentName(context, cls));
            for (int id : ids) OwnlyWidgetProvider.update(context, manager, id);
        }
    }


    static synchronized JSONObject summary(Context context) {
        SharedPreferences prefs = context.getSharedPreferences(PREFS,0);
        try {
            JSONObject data = new JSONObject(prefs.getString(DATA, "{}"));
            // Legacy summaries already include pending amounts.
            if (!data.has("month")) return data;
            String month = today().substring(0,7);
            if (!month.equals(data.optString("month"))) {
                data.put("income",0).put("expense",0).put("categories",new JSONArray());
            }
            JSONArray queue = new JSONArray(prefs.getString(QUEUE,"[]"));
            JSONArray accounts = data.getJSONArray("accounts");
            JSONArray categories = data.getJSONArray("categories");
            for (int i=0; i<queue.length(); i++) {
                JSONObject r = queue.getJSONObject(i);
                double amount = r.getDouble("amount");
                boolean income = "收入".equals(r.getString("type"));
                double delta = income ? amount : -amount;
                for (int j=0; j<accounts.length(); j++) {
                    JSONObject a = accounts.getJSONObject(j);
                    if (a.getString("id").equals(r.optString("accountId"))) {
                        a.put("balance",a.getDouble("balance")+delta);
                        data.put("balance",data.getDouble("balance")+delta);
                        break;
                    }
                }
                if (!r.getString("date").startsWith(month)) continue;
                String key = income ? "income" : "expense";
                data.put(key,data.getDouble(key)+amount);
                if (income) continue;
                String name = r.getString("category");
                int j=0;
                while (j<categories.length() && !categories.getJSONObject(j).getString("name").equals(name)) j++;
                if (j==categories.length()) categories.put(new JSONObject().put("name",name));
                JSONObject category = categories.getJSONObject(j);
                category.put("amount",category.optDouble("amount",0)+amount);
            }
            return data;
        } catch (Exception e) { return new JSONObject(); }
    }

    static JSONObject account(Context context, int widgetId, JSONObject data) {
        String selected = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(CONFIG + widgetId, "all");
        JSONArray accounts = data.optJSONArray("accounts");
        if (accounts != null && !"all".equals(selected)) for (int i = 0; i < accounts.length(); i++) {
            JSONObject a = accounts.optJSONObject(i);
            if (a != null && selected.equals(a.optString("id"))) return a;
        }
        JSONObject all = new JSONObject();
        try { all.put("name","当前余额 · 总计").put("balance", data.optDouble("balance", 0)); } catch (Exception ignored) { }
        return all;
    }

    static PendingIntent action(Context c, int id, String action, Class<?> cls) {
        Intent intent = new Intent(c, cls); intent.setAction(action); if (cls == RecordPopupActivity.class) intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_MULTIPLE_TASK); intent.putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id);
        return PendingIntent.getActivity(c, id + action.hashCode(), intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }
}
