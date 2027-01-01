package com.young.ownly;

import android.app.Activity;
import android.appwidget.AppWidgetManager;
import android.content.Context;
import android.os.Bundle;
import android.view.View;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.RadioButton;
import android.widget.RadioGroup;
import android.widget.ScrollView;
import android.widget.TextView;
import org.json.JSONArray;
import org.json.JSONObject;

public class WidgetConfigActivity extends Activity {
    private int id;
    @Override protected void onCreate(Bundle state) {
        super.onCreate(state); id = getIntent().getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, -1);
        if (id < 0) { setResult(RESULT_CANCELED); finish(); return; }
        showConfig();
    }
    private void showConfig() {
        LinearLayout root = new LinearLayout(this); root.setOrientation(LinearLayout.VERTICAL); root.setPadding(28, 24, 28, 24); root.setBackgroundColor(0xFFFFFFFF);
        TextView title = new TextView(this); title.setText("小组件设置"); title.setTextSize(24); title.setTextColor(0xFF1C3A70); root.addView(title);
        String source=getSharedPreferences(WidgetPlugin.PREFS,0).getString(WidgetPlugin.SOURCE,"local");
        RadioGroup accounts = new RadioGroup(this); JSONObject data = WidgetPlugin.summary(this); JSONArray list = data.optJSONArray("accounts");
        addChoice(accounts, "总余额", "all"); if (list != null) for (int i=0;i<list.length();i++) { JSONObject a=list.optJSONObject(i); if(a!=null) addChoice(accounts,a.optString("name"),a.optString("id")); }
        String selected = getSharedPreferences(WidgetPlugin.PREFS, Context.MODE_PRIVATE).getString(WidgetPlugin.CONFIG + id,"all");
        for(int i=0;i<accounts.getChildCount();i++){ RadioButton b=(RadioButton)accounts.getChildAt(i); if(selected.equals(b.getTag())) b.setChecked(true); }
        root.addView(accounts);
        RadioGroup background = new RadioGroup(this);
        background.setOrientation(RadioGroup.HORIZONTAL);
        addChoice(background,"纯白背景","white");
        addChoice(background,"透明玻璃","transparent");
        RadioButton transparent=(RadioButton)background.getChildAt(1);
        boolean clear=getSharedPreferences(WidgetPlugin.PREFS,0).getBoolean("clear_"+id,false);
        background.check(background.getChildAt(clear?1:0).getId());
        root.addView(background);
        Button save=new Button(this); save.setText("保存"); save.setOnClickListener(v->{
            synchronized(WidgetPlugin.class){
            if(!source.equals(getSharedPreferences(WidgetPlugin.PREFS,0).getString(WidgetPlugin.SOURCE,"local"))){
                finish();return;
            }
            RadioButton checked=null; for(int i=0;i<accounts.getChildCount();i++){RadioButton candidate=(RadioButton)accounts.getChildAt(i);if(candidate.isChecked())checked=candidate;} String account=checked==null?"all":String.valueOf(checked.getTag()); getSharedPreferences(WidgetPlugin.PREFS,0).edit().putString(WidgetPlugin.CONFIG+id,account).putBoolean("clear_"+id,transparent.isChecked()).apply(); WidgetPlugin.refresh(this); setResult(RESULT_OK,new android.content.Intent().putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID,id)); finish(); }}); root.addView(save);
        ScrollView scroll = new ScrollView(this); scroll.addView(root); setContentView(scroll);
    }
    private void addChoice(RadioGroup group,String title,String value){ RadioButton b=new RadioButton(this);b.setText(title);b.setTag(value);b.setId(View.generateViewId());group.addView(b); }
}
