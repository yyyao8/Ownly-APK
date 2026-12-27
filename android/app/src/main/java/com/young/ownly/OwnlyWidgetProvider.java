package com.young.ownly;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.RectF;
import android.graphics.drawable.GradientDrawable;
import android.widget.RemoteViews;
import org.json.JSONArray;
import org.json.JSONObject;
import java.text.NumberFormat;
import java.util.Locale;

public class OwnlyWidgetProvider extends AppWidgetProvider {
    @Override public void onUpdate(Context c, AppWidgetManager m, int[] ids) { for (int id : ids) update(c, m, id); }
    @Override public void onReceive(Context c, Intent i) {
        if (i.getAction() != null && i.getAction().startsWith("toggle_")) {
            int id = i.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, -1);
            boolean hidden = c.getSharedPreferences(WidgetPlugin.PREFS, 0).getBoolean("hidden_" + id, false);
            c.getSharedPreferences(WidgetPlugin.PREFS, 0).edit().putBoolean("hidden_" + id, !hidden).apply();
            update(c, AppWidgetManager.getInstance(c), id); return;
        }
        super.onReceive(c, i);
    }

    static void update(Context c, AppWidgetManager manager, int id) {
        int layout = R.layout.widget_small;
        try { android.appwidget.AppWidgetProviderInfo info = manager.getAppWidgetInfo(id); if (info != null && info.provider.getClassName().contains("Large")) layout = R.layout.widget_large; else if (info != null && info.provider.getClassName().contains("Medium")) layout = R.layout.widget_medium; } catch (Exception ignored) { }
        RemoteViews v = new RemoteViews(c.getPackageName(), layout);
        JSONObject data = WidgetPlugin.summary(c), account = WidgetPlugin.account(c, id, data);
        boolean glass = WidgetPlugin.glass(c, id); int fg = glass ? Color.WHITE : Color.rgb(28, 58, 112);
        v.setTextColor(R.id.widget_balance, fg);
        v.setTextColor(R.id.widget_title, fg);
        boolean hidden = c.getSharedPreferences(WidgetPlugin.PREFS, 0).getBoolean("hidden_" + id, false);
        v.setTextViewText(R.id.widget_balance, hidden ? "¥ ****" : "¥" + money(account.optDouble("balance", 0)));
        v.setTextColor(R.id.widget_income, fg); v.setTextColor(R.id.widget_expense, fg);
        v.setTextViewText(R.id.widget_income, "本月收入 ¥" + money(data.optDouble("income", 0)));
        v.setTextViewText(R.id.widget_expense, "支出 ¥" + money(data.optDouble("expense", 0)));
        v.setTextColor(R.id.widget_month, fg); v.setTextViewText(R.id.widget_month, "本月支出\n¥" + money(data.optDouble("expense", 0)));
        v.setTextColor(R.id.widget_legend, fg); v.setTextViewText(R.id.widget_legend, legend(data, layout == R.layout.widget_large));
        v.setProgressBar(R.id.widget_progress, 100, (int)Math.min(100, data.optDouble("income", 0) > 0 ? data.optDouble("expense", 0) * 100 / data.optDouble("income", 1) : 0), false);
        int donutId = R.id.widget_donut;
        if (layout == R.layout.widget_small || layout == R.layout.widget_large) v.setImageViewBitmap(donutId, donut(data));
        int bg = glass ? Color.argb(155, 170, 185, 236) : Color.WHITE;
        GradientDrawable shape = new GradientDrawable(GradientDrawable.Orientation.TL_BR, new int[]{glass ? Color.argb(165, 119, 185, 232) : Color.WHITE, glass ? Color.argb(175, 188, 127, 230) : Color.WHITE});
        shape.setCornerRadius(32); shape.setStroke(2, glass ? Color.WHITE : Color.rgb(219, 231, 247));
        v.setInt(R.id.widget_root, "setBackgroundColor", bg); v.setInt(R.id.widget_root, "setBackgroundResource", glass ? R.drawable.widget_glass : R.drawable.widget_white);
        PendingIntent add = WidgetPlugin.action(c, id, "add", RecordPopupActivity.class);
        PendingIntent config = WidgetPlugin.action(c, id, "config", WidgetConfigActivity.class);
        v.setOnClickPendingIntent(R.id.widget_add, add); v.setOnClickPendingIntent(R.id.widget_eye, action(c, id));
        v.setOnClickPendingIntent(R.id.widget_root, config);
        manager.updateAppWidget(id, v);
    }
    private static PendingIntent action(Context c, int id) { Intent i = new Intent(c, OwnlyWidgetProvider.class); i.setAction("toggle_" + id); i.putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id); return PendingIntent.getBroadcast(c, id, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE); }
    private static String money(double n) { return NumberFormat.getNumberInstance(Locale.CHINA).format(n); }
    private static Bitmap donut(JSONObject data) {
        int size=240; Bitmap bitmap=Bitmap.createBitmap(size,size,Bitmap.Config.ARGB_8888); Canvas canvas=new Canvas(bitmap); Paint p=new Paint(Paint.ANTI_ALIAS_FLAG); RectF bounds=new RectF(12,12,size-12,size-12);
        int[] colors={0xFFFFAE42,0xFF53CDB1,0xFF88B7F7,0xFFDADFF0}; JSONArray rows=data.optJSONArray("categories"); double total=0; if(rows!=null)for(int i=0;i<rows.length();i++)total+=rows.optJSONObject(i)==null?0:rows.optJSONObject(i).optDouble("amount",0);
        p.setStyle(Paint.Style.STROKE);p.setStrokeWidth(28);float start=-90;if(total<=0){p.setColor(colors[2]);canvas.drawArc(bounds,0,359,false,p);}else if(rows!=null){for(int i=0;i<rows.length();i++){JSONObject row=rows.optJSONObject(i);if(row==null)continue;float sweep=(float)(row.optDouble("amount",0)*360/total);p.setColor(colors[i%colors.length]);canvas.drawArc(bounds,start,sweep,false,p);start+=sweep;}}
        return bitmap;
    }
    private static String legend(JSONObject d, boolean amounts) { JSONArray a = d.optJSONArray("categories"); if (a == null) return "餐饮   0%\n交通   0%\n购物   0%"; StringBuilder b = new StringBuilder(); for (int i = 0; i < Math.min(a.length(), 3); i++) { JSONObject x = a.optJSONObject(i); if (x == null) continue; if (i > 0) b.append('\n'); b.append(x.optString("name", "其他")).append("   ").append(amounts ? "¥" + money(x.optDouble("amount", 0)) : x.optInt("percent", 0) + "%"); } return b.toString(); }
}
