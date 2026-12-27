package com.young.ownly;

import android.app.Activity;
import android.appwidget.AppWidgetManager;
import android.content.Context;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.view.Gravity;
import android.view.Window;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.RadioGroup;
import android.widget.TextView;
import org.json.JSONArray;
import org.json.JSONObject;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.UUID;

public class RecordPopupActivity extends Activity {
    private String type="支出", category="餐饮"; private LinearLayout cats; private EditText amount;
    @Override protected void onCreate(Bundle state){super.onCreate(state);getWindow().requestFeature(Window.FEATURE_NO_TITLE);getWindow().setBackgroundDrawableResource(android.R.color.transparent);build();}
    private void build(){ LinearLayout root=new LinearLayout(this);root.setOrientation(LinearLayout.VERTICAL);root.setPadding(26,24,26,22);root.setBackground(round(0xFFFFFFFF,28,0));TextView title=new TextView(this);title.setText("记一笔");title.setTextSize(25);title.setTextColor(0xFF1C3A70);title.setTypeface(null,1);root.addView(title);
        RadioGroup toggle=new RadioGroup(this);toggle.setOrientation(RadioGroup.HORIZONTAL);Button expense=new Button(this);expense.setText("支出");Button income=new Button(this);income.setText("收入");toggle.addView(expense);toggle.addView(income);expense.setOnClickListener(v->{type="支出";category="餐饮";renderCats();});income.setOnClickListener(v->{type="收入";category="工资";renderCats();});root.addView(toggle);
        amount=new EditText(this);amount.setSingleLine(true);amount.setTextSize(30);amount.setTextColor(0xFF1C3A70);amount.setHint("¥  金额");amount.setInputType(8194);root.addView(amount);
        cats=new LinearLayout(this);cats.setOrientation(LinearLayout.VERTICAL);root.addView(cats);renderCats();Button save=new Button(this);save.setText("保存");save.setTextColor(Color.WHITE);save.setBackground(round(0xFF397BD1,64,0));save.setOnClickListener(v->save());root.addView(save);setContentView(root);getWindow().setLayout((int)(getResources().getDisplayMetrics().widthPixels*.88),-2); }
    private void renderCats(){if(cats==null)return;cats.removeAllViews();String[] names=type.equals("支出")?new String[]{"餐饮","交通","购物","娱乐","日用","医疗","其他"}:new String[]{"工资","奖金","其他"};for(int start=0;start<names.length;start+=3){LinearLayout row=new LinearLayout(this);for(int j=start;j<Math.min(start+3,names.length);j++){final String n=names[j];Button b=new Button(this);b.setText(n);b.setTextColor(0xFF1C3A70);b.setBackground(round(n.equals(category)?0xFFFFF0DB:0xFFF2F6FB,36,n.equals(category)?0xFFFFA02A:0xFFDCE7F5));row.addView(b,new LinearLayout.LayoutParams(0,-2,1));b.setOnClickListener(v->{category=n;renderCats();});}cats.addView(row);}}
    private void save(){double value;try{value=Double.parseDouble(amount.getText().toString().replace(",",""));}catch(Exception e){amount.setError("请输入金额");return;}if(value<=0){amount.setError("金额要大于 0");return;}try{JSONObject r=new JSONObject();String id="WIDGET-"+UUID.randomUUID();String date=new SimpleDateFormat("yyyy-MM-dd",Locale.CHINA).format(new Date());r.put("id",id);r.put("date",date);r.put("type",type);r.put("category",category);r.put("amount",value);r.put("note","");r.put("createdAt",new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSSXXX",Locale.CHINA).format(new Date()));JSONObject summary=WidgetPlugin.summary(this);String account=getSharedPreferences(WidgetPlugin.PREFS,Context.MODE_PRIVATE).getString(WidgetPlugin.CONFIG+getIntent().getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID,-1),"all");JSONArray ac=summary.optJSONArray("accounts");if("all".equals(account)&&ac!=null){String key=type.equals("收入")?"defaultIncome":"defaultExpense";for(int i=0;i<ac.length();i++){JSONObject a=ac.optJSONObject(i);if(a!=null&&a.optBoolean(key)){account=a.optString("id");break;}}if("all".equals(account)&&ac.length()>0)account=ac.getJSONObject(0).optString("id");}r.put("accountId",account);r.put("toAccountId","");android.content.SharedPreferences p=getSharedPreferences(WidgetPlugin.PREFS,0);JSONArray q=new JSONArray(p.getString(WidgetPlugin.QUEUE,"[]"));q.put(r);if(!p.edit().putString(WidgetPlugin.QUEUE,q.toString()).commit())throw new Exception("待处理记账保存失败");if(ac!=null)for(int i=0;i<ac.length();i++){JSONObject a=ac.optJSONObject(i);if(a!=null&&account.equals(a.optString("id")))a.put("balance",a.optDouble("balance",0)+(type.equals("收入")?value:-value));}double delta=type.equals("收入")?value:-value;summary.put("balance",summary.optDouble("balance",0)+delta);if(date.startsWith(new SimpleDateFormat("yyyy-MM",Locale.CHINA).format(new Date()))){String key=type.equals("收入")?"income":"expense";summary.put(key,summary.optDouble(key,0)+value);if(type.equals("支出")){JSONArray old=summary.optJSONArray("categories");JSONArray next=new JSONArray();boolean found=false;if(old!=null)for(int i=0;i<old.length();i++){JSONObject x=old.optJSONObject(i);if(x==null)continue;if(category.equals(x.optString("name"))){x.put("amount",x.optDouble("amount",0)+value);found=true;}next.put(x);}if(!found){JSONObject x=new JSONObject();x.put("name",category);x.put("amount",value);next.put(x);}for(int i=0;i<next.length();i++){JSONObject x=next.optJSONObject(i);if(x!=null)x.put("percent",Math.round(x.optDouble("amount",0)*100/summary.optDouble("expense",1)));}summary.put("categories",next);}}p.edit().putString(WidgetPlugin.DATA,summary.toString()).apply();WidgetPlugin.refresh(this);finish();}catch(Exception ignored){amount.setError("保存失败，请重试");}}
    private GradientDrawable round(int color,int radius,int stroke){GradientDrawable d=new GradientDrawable();d.setColor(color);d.setCornerRadius(radius);if(stroke!=0)d.setStroke(2,stroke);return d;}
}
