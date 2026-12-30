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


    @Override public void onDeleted(Context c,int[] ids) {
        android.content.SharedPreferences.Editor editor=c.getSharedPreferences(WidgetPlugin.PREFS,0).edit();
        for(int id:ids) editor.remove(WidgetPlugin.CONFIG+id).remove("hidden_"+id).remove("clear_"+id);
        editor.apply();
    }

    @Override public void onAppWidgetOptionsChanged(Context c,AppWidgetManager manager,int id,android.os.Bundle options) {
        update(c,manager,id);
    }

    static void update(Context c, AppWidgetManager manager, int id) {
        synchronized (WidgetPlugin.class) {
            android.appwidget.AppWidgetProviderInfo info=manager.getAppWidgetInfo(id);
            if(info==null) return;
            String name=info.provider.getClassName();
            int size=name.contains("Large")?2:name.contains("Medium")?1:0;
            int layout=size==2?R.layout.widget_large:size==1?R.layout.widget_medium:R.layout.widget_small;
            android.os.Bundle opts=manager.getAppWidgetOptions(id);
            boolean portrait=c.getResources().getConfiguration().orientation!=2;
            int width=opts.getInt(portrait?AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH:AppWidgetManager.OPTION_APPWIDGET_MAX_WIDTH);
            int height=opts.getInt(portrait?AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT:AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT);
            if(width<=0) width=size==0?160:320;
            if(height<=0) height=size==2?336:152;
            RemoteViews v=new RemoteViews(c.getPackageName(),layout);
            JSONObject data=WidgetPlugin.summary(c), account=WidgetPlugin.account(c,id,data);
            boolean hidden=c.getSharedPreferences(WidgetPlugin.PREFS,0).getBoolean("hidden_"+id,false);
            v.setImageViewBitmap(R.id.widget_card,Card.draw(data,account,size,hidden,c.getSharedPreferences(WidgetPlugin.PREFS,0).getBoolean("clear_"+id,false),width,height,c.getResources().getDisplayMetrics().density));
            v.setContentDescription(R.id.widget_card,account.optString("name")+"，点击选择账户");
            v.setContentDescription(R.id.widget_eye,hidden?"显示金额":"隐藏金额");
            v.setOnClickPendingIntent(R.id.widget_add,WidgetPlugin.action(c,id,"add",RecordPopupActivity.class));
            v.setOnClickPendingIntent(R.id.widget_eye,action(c,id));
            v.setOnClickPendingIntent(R.id.widget_root,WidgetPlugin.action(c,id,"config",WidgetConfigActivity.class));
            manager.updateAppWidget(id,v);
        }
    }
    private static PendingIntent action(Context c, int id) { Intent i = new Intent(c, OwnlyWidgetProvider.class); i.setAction("toggle_" + id); i.putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id); return PendingIntent.getBroadcast(c, id, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE); }
}
