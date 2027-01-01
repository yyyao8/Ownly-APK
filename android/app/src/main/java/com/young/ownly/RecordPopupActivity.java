package com.young.ownly;

import android.app.Activity;
import android.appwidget.AppWidgetManager;
import android.os.Bundle;
import android.text.InputType;
import android.view.*;
import android.widget.*;
import org.json.*;
import java.util.*;

public class RecordPopupActivity extends Activity {
    private JSONObject data;
    private JSONArray accounts;
    private Spinner account;
    private LinearLayout grid;
    private String category;
    private EditText amount,note;
    private RadioButton income;
    private Button save;
    private String selected;
    private String rowId;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        if(!WidgetPlugin.local(this)){
            Toast.makeText(this,"请在应用当前账本内记账",Toast.LENGTH_SHORT).show();
            startActivity(new android.content.Intent(this,MainActivity.class)
                .addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK|android.content.Intent.FLAG_ACTIVITY_SINGLE_TOP));
            finish();return;
        }
        requestWindowFeature(Window.FEATURE_NO_TITLE);
        rowId=state==null?"WIDGET-"+UUID.randomUUID():state.getString("rowId");
        int id=getIntent().getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID,-1);
        selected=getSharedPreferences(WidgetPlugin.PREFS,0).getString(WidgetPlugin.CONFIG+id,"all");
        data=WidgetPlugin.summary(this);
        accounts=data.optJSONArray("accounts");
        if(accounts==null || accounts.length()==0 || !data.has("month")) {
            Toast.makeText(this,"请先打开 Ownly 同步记账账户",Toast.LENGTH_LONG).show();
            finish();
            return;
        }
        int pad=(int)(20*getResources().getDisplayMetrics().density);
        LinearLayout root=new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setPadding(pad,pad,pad,pad);
        getWindow().setBackgroundDrawableResource(android.R.color.transparent);
        root.setBackground(round(0xffffffff,24));
        FrameLayout header=new FrameLayout(this);
        TextView title=new TextView(this);
        title.setText("记一笔");
        title.setTextColor(0xff193447);
        title.setTextSize(23);
        title.setGravity(Gravity.CENTER);
        title.setTypeface(null,1);
        header.addView(title,-1,dp(44));
        TextView close=new TextView(this);
        close.setText("×");
        close.setTextSize(26);
        close.setGravity(Gravity.CENTER);
        close.setContentDescription("关闭");
        close.setOnClickListener(v->finish());
        header.addView(close,new FrameLayout.LayoutParams(dp(44),dp(44),Gravity.END));
        root.addView(header);
        RadioGroup types=new RadioGroup(this);
        types.setOrientation(RadioGroup.HORIZONTAL);
        RadioButton expense=new RadioButton(this);
        expense.setId(View.generateViewId());
        expense.setText("支出");
        income=new RadioButton(this);
        income.setId(View.generateViewId());
        income.setText("收入");
        types.setBackground(round(0xfff3f6f8,22));
        for(RadioButton option:new RadioButton[]{expense,income}) {
            option.setButtonDrawable((android.graphics.drawable.Drawable)null);
            option.setGravity(Gravity.CENTER);
            types.addView(option,new RadioGroup.LayoutParams(0,dp(40),1));
        }
        root.addView(types);
        amount=new EditText(this);
        amount.setHint("¥  金额");
        amount.setInputType(InputType.TYPE_CLASS_NUMBER|InputType.TYPE_NUMBER_FLAG_DECIMAL);
        amount.setTextSize(28);
        root.addView(amount);

        account=spinner(root,"账户");
        List<String> names=new ArrayList<>();
        for(int i=0;i<accounts.length();i++) names.add(accounts.optJSONObject(i).optString("name"));
        account.setAdapter(adapter(names));
        TextView caption=new TextView(this);
        caption.setText("分类");
        root.addView(caption);
        grid=new LinearLayout(this);
        grid.setOrientation(LinearLayout.VERTICAL);
        root.addView(grid);
        types.setOnCheckedChangeListener((group,checked)->{
            for(RadioButton option:new RadioButton[]{expense,income}) {
                boolean active=checked==option.getId();
                option.setBackground(round(active?0xff169e96:0,22));
                option.setTextColor(active?0xffffffff:0xff193447);
            }
            selectDefaults();
        });
        types.check(state!=null && state.getBoolean("income")?income.getId():expense.getId());
        note=new EditText(this);
        note.setHint("备注（可选）");
        note.setSingleLine(true);
        root.addView(note);
        if(state!=null) {
            amount.setText(state.getString("amount"));
            note.setText(state.getString("note"));
            restoreChoice(account,state.getString("account"));
            renderGrid(state.getString("category"));
        }
        save=new Button(this);
        save.setText("保存");
        save.setTextColor(0xffffffff);
        save.setBackground(round(0xff169e96,24));
        save.setOnClickListener(v->saveRecord());
        root.addView(save);
        ScrollView scroll=new ScrollView(this);
        scroll.addView(root);
        setContentView(scroll);
        getWindow().setLayout((int)(getResources().getDisplayMetrics().widthPixels*.88),-2);
    }

    private Spinner spinner(LinearLayout parent,String title) {
        TextView label=new TextView(this);
        label.setText(title);
        parent.addView(label);
        Spinner field=new Spinner(this,Spinner.MODE_DIALOG);
        field.setPrompt(title);
        parent.addView(field,-1,(int)(48*getResources().getDisplayMetrics().density));
        return field;
    }

    private ArrayAdapter<String> adapter(List<String> items) {
        ArrayAdapter<String> a=new ArrayAdapter<>(this,android.R.layout.simple_spinner_item,items);
        a.setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item);
        return a;
    }

    private int dp(int n) {
        return Math.round(n*getResources().getDisplayMetrics().density);
    }

    private android.graphics.drawable.GradientDrawable round(int color,int radius) {
        android.graphics.drawable.GradientDrawable d=new android.graphics.drawable.GradientDrawable();
        d.setColor(color);
        d.setCornerRadius(dp(radius));
        return d;
    }

    private void renderGrid(String choice) {
        grid.removeAllViews();
        JSONArray items=data.optJSONArray(income.isChecked()?"incomeChoices":"expenseChoices");
        category=items.optString(0);
        for(int i=0;i<items.length();i++) if(choice.equals(items.optString(i))) category=choice;
        for(int i=0;i<items.length();i+=3) {
            LinearLayout row=new LinearLayout(this);
            for(int j=i;j<i+3;j++) {
                TextView cell=new TextView(this);
                String name=items.optString(j);
                if(j<items.length()) {
                    boolean active=name.equals(category);
                    cell.setText(name);
                    cell.setGravity(Gravity.CENTER);
                    cell.setTextColor(active?0xff086762:0xff193447);
                    cell.setBackground(round(active?0xffbdefe9:0xfff3f6f8,10));
                    cell.setOnClickListener(v->renderGrid(name));
                    cell.setMinHeight(dp(42));
                }
                LinearLayout.LayoutParams params=new LinearLayout.LayoutParams(0,-2,1);
                params.setMargins(dp(3),dp(3),dp(3),dp(3));
                row.addView(cell,params);
            }
            grid.addView(row);
        }
    }

    private void selectDefaults() {
        boolean plus=income.isChecked();
        JSONArray choices=data.optJSONArray(plus?"incomeChoices":"expenseChoices");
        List<String> items=new ArrayList<>();
        for(int i=0;i<choices.length();i++) items.add(choices.optString(i));
        renderGrid(items.get(0));
        for(int i=0;i<accounts.length();i++) {
            JSONObject row=accounts.optJSONObject(i);
            if(selected.equals(row.optString("id")) || ("all".equals(selected) &&
                    row.optBoolean(plus?"defaultIncome":"defaultExpense"))) {
                account.setSelection(i);
                break;
            }
        }
    }

    private void restoreChoice(Spinner field,String value) {
        for(int i=0;i<field.getCount();i++) {
            String key=field==account?accounts.optJSONObject(i).optString("id"):field.getItemAtPosition(i).toString();
            if(key.equals(value)) field.setSelection(i);
        }
    }

    @Override protected void onSaveInstanceState(Bundle state) {
        super.onSaveInstanceState(state);
        state.putString("rowId",rowId);
        state.putString("amount",amount.getText().toString());
        state.putString("note",note.getText().toString());
        state.putBoolean("income",income.isChecked());
        state.putString("account",accounts.optJSONObject(account.getSelectedItemPosition()).optString("id"));
        state.putString("category",category);
    }

    private void saveRecord() {
        String raw=amount.getText().toString().trim().replace(',','.');
        if(!raw.matches("[0-9]{1,12}([.][0-9]{1,2})?") || Double.parseDouble(raw)<=0) {
            amount.setError("请输入正金额，最多两位小数");
            return;
        }
        save.setEnabled(false);
        try {
            String accountId=accounts.getJSONObject(account.getSelectedItemPosition()).getString("id");
            JSONObject row=new JSONObject().put("id",rowId).put("date",WidgetPlugin.today())
                .put("amount",Double.parseDouble(raw)).put("type",income.isChecked()?"收入":"支出")
                .put("category",category).put("accountId",accountId)
                .put("note",note.getText().toString().trim())
                .put("createdAt",new java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSSXXX",Locale.US).format(new Date()));
            WidgetPlugin.enqueue(this,row);
        } catch(Exception e) {
            amount.setError("保存失败，请检查账户和可用空间后重试");
            save.setEnabled(true);
            return;
        }
        finish();
        try { WidgetPlugin.refresh(this); }
        catch(RuntimeException e) { Toast.makeText(this,"已保存，桌面稍后刷新",Toast.LENGTH_LONG).show(); }
    }
}
